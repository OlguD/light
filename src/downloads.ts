// İndirme yöneticisi: büyük dosyalar parçalara bölünüp aynı anda indirilir.
// Erken biten bağlantı, kalan en büyük parçanın yarısını devralır; böylece sona kadar
// bütün bağlantılar çalışır. Durdurulan ya da yarım kalan indirme kaldığı yerden sürer.
// Dış paket yok: Electron'un oturum fetch'i (çerez, VPN, Tor ayarları aynen geçerli) ve Node'un dosya API'si.

import { app, DownloadItem, Session, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

const CONNECTIONS = 8
const MIN_SPLIT = 1024 * 1024 // 1 MB'tan küçük parça bölünmez
const MIN_SEGMENTED = 2 * 1024 * 1024 // bundan küçük dosyalar Electron'un kendi indirmesiyle iner

interface Segment {
  start: number
  end: number // dahil; boyut bilinmiyorsa Infinity
  pos: number
}

type State = 'progress' | 'paused' | 'done' | 'failed' | 'canceled'

interface Item {
  id: number
  url: string
  name: string
  file: string
  total: number // 0: bilinmiyor
  received: number
  state: State
  error: string
  started: number
  finished: number
  ranges: boolean // sunucu parça parça vermeyi destekliyor mu
  segments: Segment[]
  persist: boolean // gizli pencere indirmeleri diske yazılmaz
  // çalışma anı
  ses?: Session
  native?: DownloadItem
  ctrl?: AbortController
  fh?: fsp.FileHandle
  active: number // çalışan bağlantı sayısı
  samples: [number, number][] // [zaman, alınan] hız için
}

let items: Item[] = []
let nextId = 1
let changed: () => void = () => {}
let notify: (text: string, file?: string) => void = () => {}

const listFile = () => path.join(app.getPath('userData'), 'indirilenler.json')
const partOf = (it: Item) => it.file + '.light-part'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------- Kayıt ----------

function save() {
  const keep = items
    .filter((i) => i.persist && i.state !== 'canceled')
    .slice(-200)
    .map(({ id, url, name, file, total, received, state, error, started, finished, ranges, segments }) => ({
      id, url, name, file, total, received, state, error, started, finished, ranges,
      segments: segments.map((s) => ({ ...s, end: Number.isFinite(s.end) ? s.end : -1 })),
    }))
  try {
    fs.writeFileSync(listFile() + '.tmp', JSON.stringify(keep))
    fs.renameSync(listFile() + '.tmp', listFile())
  } catch {}
}

let saveTimer: NodeJS.Timeout | null = null
function saveSoon() {
  saveTimer ??= setTimeout(() => {
    saveTimer = null
    save()
  }, 3000)
}

let pushTimer: NodeJS.Timeout | null = null
function push() {
  // Arayüze saniyede en fazla dört güncelleme
  pushTimer ??= setTimeout(() => {
    pushTimer = null
    changed()
  }, 250)
}

export function startDownloads(onChange: () => void, onNotify: (text: string, file?: string) => void) {
  changed = onChange
  notify = onNotify
  try {
    const saved = JSON.parse(fs.readFileSync(listFile(), 'utf8')) as Item[]
    items = saved.map((i) => ({
      ...i,
      // Kapanırken inmekte olan dosya durdurulmuş sayılır; açılınca kaldığı yerden devam eder
      state: i.state === 'progress' ? 'paused' : i.state,
      segments: i.segments.map((s) => ({ ...s, end: s.end < 0 ? Infinity : s.end })),
      persist: true,
      active: 0,
      samples: [],
    }))
    nextId = Math.max(0, ...items.map((i) => i.id)) + 1
  } catch {}
  app.on('before-quit', () => {
    for (const i of items) if (i.state === 'progress' && !i.native) i.ctrl?.abort()
    save()
  })
}

// ---------- Dosya adı ----------

function uniqueFile(name: string): string {
  const dir = app.getPath('downloads')
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'indirilen'
  const ext = path.extname(clean)
  const base = clean.slice(0, clean.length - ext.length)
  const taken = (f: string) => fs.existsSync(f) || fs.existsSync(f + '.light-part') || items.some((i) => i.file === f && i.state !== 'canceled')
  let file = path.join(dir, clean)
  for (let n = 1; taken(file); n++) file = path.join(dir, `${base} (${n})${ext}`)
  return file
}

// ---------- Electron'dan gelen indirme ----------

export function handleWillDownload(ses: Session, e: Electron.Event, native: DownloadItem, persist: boolean) {
  const url = native.getURL()
  const total = native.getTotalBytes()
  const file = uniqueFile(native.getFilename())
  const it: Item = {
    id: nextId++, url, name: path.basename(file), file, total, received: 0, state: 'progress', error: '',
    started: Date.now(), finished: 0, ranges: false, segments: [], persist, active: 0, samples: [], ses,
  }
  items.push(it)

  // Büyük, adresiyle yeniden istenebilen dosyalar bizim motorla iner
  if (/^https?:/.test(url) && total >= MIN_SEGMENTED) {
    e.preventDefault()
    run(it)
  } else {
    it.native = native
    native.setSavePath(file)
    native.on('updated', () => {
      it.received = native.getReceivedBytes()
      it.total = native.getTotalBytes()
      it.state = native.isPaused() ? 'paused' : 'progress'
      sample(it)
      push()
    })
    native.once('done', (_ev, result) => {
      it.received = native.getReceivedBytes()
      it.native = undefined
      finish(it, result === 'completed' ? 'done' : result === 'cancelled' ? 'canceled' : 'failed', result === 'interrupted' ? 'Bağlantı kesildi' : '')
    })
  }
  push()
  saveSoon()
}

// Light'ın kendi isteğiyle başlayan indirme (görsel indir, sağ tık "bağlantıyı indir" vb.)
export function downloadURL(ses: Session, url: string) {
  ses.downloadURL(url)
}

// ---------- Parçalı motor ----------

function sample(it: Item) {
  const now = Date.now()
  it.samples.push([now, it.received])
  while (it.samples.length > 2 && now - it.samples[0][0] > 3000) it.samples.shift()
}

function speedOf(it: Item) {
  if (it.state !== 'progress' || it.samples.length < 2) return 0
  const [t0, r0] = it.samples[0]
  const [t1, r1] = it.samples[it.samples.length - 1]
  return t1 > t0 ? ((r1 - r0) * 1000) / (t1 - t0) : 0
}

async function probe(it: Item) {
  // Tek baytlık istek: sunucu parça veriyor mu, dosya ne kadar büyük?
  const res = await it.ses!.fetch(it.url, { headers: { Range: 'bytes=0-0' }, signal: it.ctrl!.signal, cache: 'no-store' } as RequestInit)
  const range = res.headers.get('content-range')?.match(/\/(\d+)$/)
  res.body?.cancel().catch(() => {})
  if (res.status === 206 && range) {
    it.ranges = true
    it.total = Number(range[1])
  } else {
    it.ranges = false
    it.total = Number(res.headers.get('content-length')) || it.total
  }
}

function plan(it: Item) {
  if (!it.ranges || !it.total) {
    it.segments = [{ start: 0, end: it.total ? it.total - 1 : Infinity, pos: 0 }]
    return
  }
  const n = Math.max(1, Math.min(CONNECTIONS, Math.floor(it.total / MIN_SPLIT)))
  const size = Math.ceil(it.total / n)
  it.segments = Array.from({ length: n }, (_, k) => ({ start: k * size, end: Math.min(it.total, (k + 1) * size) - 1, pos: k * size }))
}

async function run(it: Item) {
  it.state = 'progress'
  it.error = ''
  it.ctrl = new AbortController()
  it.samples = []
  push()
  try {
    if (!it.segments.length) {
      await probe(it)
      plan(it)
    }
    // Parça desteği yoksa yarım dosyaya devam edilemez; baştan başla
    if (!it.ranges && it.received > 0) {
      it.received = 0
      it.segments.forEach((s) => (s.pos = s.start))
    }
    await fsp.mkdir(path.dirname(it.file), { recursive: true })
    it.fh = await fsp.open(partOf(it), fs.existsSync(partOf(it)) && it.ranges ? 'r+' : 'w')
    it.received = it.segments.reduce((s, g) => s + (g.pos - g.start), 0)

    const workers: Promise<void>[] = []
    const startWorker = (seg: Segment) => workers.push(worker(it, seg))
    for (const seg of it.segments) if (seg.pos <= seg.end) startWorker(seg)
    if (!workers.length && it.ranges) startWorker(it.segments[0]) // boş dosya
    // Biten bağlantı başka işi devralır; hepsi bitene kadar bekle
    for (let i = 0; i < workers.length; i++) await workers[i]
    if (it.ctrl.signal.aborted) return

    await it.fh.close()
    it.fh = undefined
    await fsp.rename(partOf(it), it.file)
    finish(it, 'done')
  } catch (err) {
    await it.fh?.close().catch(() => {})
    it.fh = undefined
    if (it.ctrl?.signal.aborted) return
    finish(it, 'failed', (err as Error).message || 'İndirme yarıda kaldı')
  }

  async function worker(it: Item, seg: Segment): Promise<void> {
    it.active++
    try {
      await fetchSegment(it, seg)
    } finally {
      it.active--
    }
    if (it.ctrl!.signal.aborted || !it.ranges) return
    // İş çalma: kalan en büyük parçayı ikiye böl, ikinci yarısını bu bağlantı alsın
    const big = it.segments.filter((s) => s.end - s.pos > 2 * MIN_SPLIT).sort((a, b) => b.end - b.pos - (a.end - a.pos))[0]
    if (!big) return
    const mid = big.pos + Math.floor((big.end - big.pos) / 2)
    const next: Segment = { start: mid + 1, end: big.end, pos: mid + 1 }
    big.end = mid
    it.segments.push(next)
    return worker(it, next)
  }
}

async function fetchSegment(it: Item, seg: Segment) {
  let tries = 0
  while (seg.pos <= seg.end && !it.ctrl!.signal.aborted) {
    try {
      const headers: Record<string, string> = it.ranges ? { Range: `bytes=${seg.pos}-${Number.isFinite(seg.end) ? seg.end : ''}` } : {}
      const res = await it.ses!.fetch(it.url, { headers, signal: it.ctrl!.signal, cache: 'no-store' } as RequestInit)
      if (it.ranges ? res.status !== 206 : !res.ok) throw new Error(`Sunucu ${res.status} döndü`)
      const reader = res.body!.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        // Parça bu arada bölündüyse fazlasını yazma
        const room = Number.isFinite(seg.end) ? seg.end - seg.pos + 1 : value.length
        const chunk = room < value.length ? value.subarray(0, room) : value
        await it.fh!.write(chunk, 0, chunk.length, seg.pos)
        seg.pos += chunk.length
        it.received += chunk.length
        tries = 0
        sample(it)
        push()
        saveSoon()
        if (seg.pos > seg.end) {
          reader.cancel().catch(() => {})
          break
        }
      }
      if (!Number.isFinite(seg.end)) {
        // Boyut bilinmiyordu: akış bitti, dosya tamam
        seg.end = seg.pos - 1
        it.total = it.received
      }
    } catch (err) {
      if (it.ctrl!.signal.aborted) return
      if (!it.ranges || ++tries > 5) throw err
      await sleep(800 * tries) // kısa kopmalarda aynı yerden tekrar dene
    }
  }
}

function finish(it: Item, state: State, error = '') {
  it.state = state
  it.error = error
  it.finished = Date.now()
  it.samples = []
  if (state === 'done') notify(`${it.name} indirildi`, it.file)
  if (state === 'failed') notify(`${it.name} indirilemedi${error ? ': ' + error : ''}`)
  push()
  save()
}

// ---------- Komutlar ----------

export function downloadAction(id: number, action: 'pause' | 'resume' | 'cancel' | 'open' | 'show' | 'remove' | 'retry') {
  const it = items.find((i) => i.id === id)
  if (!it) return
  if (action === 'pause' && it.state === 'progress') {
    if (it.native) it.native.pause()
    else {
      it.ctrl?.abort()
      it.state = 'paused'
      it.samples = []
    }
  }
  if ((action === 'resume' || action === 'retry') && (it.state === 'paused' || it.state === 'failed')) {
    if (it.native?.canResume()) it.native.resume()
    else if (!it.native) {
      it.ses ??= sessionFor()
      if (action === 'retry' && !it.ranges) it.segments = []
      run(it)
    }
  }
  if (action === 'cancel' && (it.state === 'progress' || it.state === 'paused' || it.state === 'failed')) {
    if (it.native) it.native.cancel()
    else {
      it.ctrl?.abort()
      it.fh?.close().catch(() => {})
      fsp.rm(partOf(it), { force: true }).catch(() => {})
      finish(it, 'canceled')
    }
  }
  if (action === 'open' && it.state === 'done') shell.openPath(it.file)
  if (action === 'show') fs.existsSync(it.file) ? shell.showItemInFolder(it.file) : shell.openPath(app.getPath('downloads'))
  if (action === 'remove' && it.state !== 'progress') items = items.filter((i) => i !== it)
  push()
  save()
}

export function clearFinished() {
  items = items.filter((i) => i.state === 'progress' || i.state === 'paused')
  push()
  save()
}

export function openDownloadsFolder() {
  shell.openPath(app.getPath('downloads'))
}

// Uygulama yeniden açıldıktan sonra devam eden indirme normal oturumu kullanır
let sessionFor: () => Session = () => {
  throw new Error('oturum yok')
}
export function setDefaultSession(get: () => Session) {
  sessionFor = get
}

export function downloadList(): DownloadInfo[] {
  return items
    .slice()
    .reverse()
    .map((i) => ({
      id: i.id,
      name: i.name,
      url: i.url,
      total: i.total,
      received: i.received,
      state: i.state,
      error: i.error,
      speed: Math.round(speedOf(i)),
      connections: i.native ? 1 : i.active,
      exists: i.state !== 'done' || fs.existsSync(i.file),
    }))
}
