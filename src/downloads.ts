// İndirme yöneticisi: büyük dosyalar parçalara bölünüp aynı anda indirilir.
// Erken biten bağlantı, kalan en büyük parçanın yarısını devralır; böylece sona kadar
// bütün bağlantılar çalışır. Durdurulan ya da yarım kalan indirme kaldığı yerden sürer.
// Aynı anda inen dosya sayısı, bağlantı sayısı, hız sınırı ve türe göre klasör ayarlardan gelir.
// Dış paket yok: Electron'un oturum fetch'i (çerez, VPN, Tor ayarları aynen geçerli) ve Node'un dosya API'si.

import { app, DownloadItem, Session, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { allowDownload } from './adblock'
import { mergeMp4 } from './mp4'
import { getSettings } from './settings'
import { fetchParts, Part } from './stream'
import { fetchClipFormats, fetchFormats, stopVideoProcesses } from './ytdlp'

// Chromium aynı sunucuya (HTTP/1.1) en fazla 6 bağlantı açar; ayardaki üst sınır da bu yüzden 6
const MIN_SPLIT = 1024 * 1024 // 1 MB'tan küçük parça bölünmez
const SLICE = 128 * 1024
const MIN_SEGMENTED = 2 * 1024 * 1024 // bundan küçük dosyalar Electron'un kendi indirmesiyle iner

interface Segment {
  start: number
  end: number // dahil; boyut bilinmiyorsa Infinity
  pos: number
  busy?: boolean // bir bağlantı bu parçada çalışıyor
}

type State = 'progress' | 'queued' | 'paused' | 'done' | 'failed' | 'canceled'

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
  referrer: string // sayfanın adresi; bazı sunucular bunsuz dosya vermez

  added: boolean // adresle eklendi: adı ve türü sunucudan öğrenilir
  persist: boolean // gizli pencere indirmeleri diske yazılmaz
  video?: { formats: string[]; audio: boolean; clip?: { start: number; end: number } } // YouTube: görüntü ve ses ayrı iner, sonra birleştirilir
  media?: { parts: Part[]; clip?: { start: number; end: number } } // sayfadaki video: parçaları iner, tek MP4'te birleşir
  // çalışma anı
  ses?: Session
  native?: DownloadItem
  ctrl?: AbortController
  job?: Promise<void> // süren iş; yenisi eskisinin dosyayı kapatmasını bekler
  active: number // çalışan bağlantı sayısı
  samples: [number, number][] // [zaman, alınan] hız için
}

let items: Item[] = []
let nextId = 1
let changed: () => void = () => {}
let notify: (text: string, file?: string) => void = () => {}

const listFile = () => path.join(app.getPath('userData'), 'indirilenler.json')
const partOf = (it: Item) => it.file + '.light-part'
const videoDir = (it: Item) => it.file + '.light-video'

// Yarım dosyaları sil (dosyayı yazan iş bittikten sonra)
function dropParts(it: Item) {
  if (!it.file || it.state === 'done') return
  ;(it.job ?? Promise.resolve())
    .then(() => Promise.all([fsp.rm(partOf(it), { force: true }), (it.video || it.media) && fsp.rm(videoDir(it), { recursive: true, force: true })]))
    .catch(() => {})
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------- Kayıt ----------

function save() {
  const keep = items
    .filter((i) => i.persist && i.state !== 'canceled')
    .slice(-200)
    .map(({ id, url, name, file, total, received, state, error, started, finished, ranges, referrer, added, video, media, segments }) => ({
      id, url, name, file, total, received, state, error, started, finished, ranges, referrer, added, video, media,
      segments: segments.map((s) => ({ start: s.start, pos: s.pos, end: Number.isFinite(s.end) ? s.end : -1 })),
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
      referrer: i.referrer ?? '', // 0.8.1 ve öncesinde yoktu
      added: i.added ?? false,
      // Kapanırken inmekte olan dosya durdurulmuş sayılır; açılınca kaldığı yerden devam eder
      state: i.state === 'progress' || i.state === 'queued' ? 'paused' : i.state,
      segments: i.segments.map((s) => ({ ...s, end: s.end < 0 ? Infinity : s.end })),
      persist: true,
      active: 0,
      samples: [],
    }))
    nextId = Math.max(0, ...items.map((i) => i.id)) + 1
  } catch {}
  app.on('before-quit', () => {
    for (const i of items) if (i.state === 'progress' && !i.native) i.ctrl?.abort()
    stopVideoProcesses()
    // Gizli pencerenin yarım dosyaları geride kalmasın
    for (const i of items) {
      if (i.persist || i.native || !i.file || i.state === 'done') continue
      fs.rmSync(partOf(i), { force: true })
      if (i.video || i.media) fs.rmSync(videoDir(i), { recursive: true, force: true })
    }
    save()
  })
}

// ---------- Dosya adı ----------

const FOLDERS: [string, RegExp][] = [
  ['Videolar', /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|mpe?g|ogv)$/i],
  ['Müzik', /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma)$/i],
  ['Resimler', /\.(jpe?g|png|gif|webp|avif|svg|heic|bmp|tiff?|psd)$/i],
  ['Belgeler', /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|txt|csv|epub|rtf|pages|numbers|key)$/i],
  ['Arşivler', /\.(zip|rar|7z|tar|t?gz|bz2|xz|zst)$/i],
  ['Programlar', /\.(dmg|pkg|exe|msi|deb|rpm|appimage|apk|iso)$/i],
]

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
}

function folderFor(name: string) {
  const sub = getSettings().downloads.sort && FOLDERS.find(([, re]) => re.test(name))?.[0]
  return sub ? path.join(app.getPath('downloads'), sub) : app.getPath('downloads')
}

function uniqueFile(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'indirilen'
  const dir = folderFor(clean)
  const ext = path.extname(clean)
  const base = clean.slice(0, clean.length - ext.length)
  const taken = (f: string) => fs.existsSync(f) || fs.existsSync(f + '.light-part') || items.some((i) => i.file === f && i.state !== 'canceled')
  let file = path.join(dir, clean)
  for (let n = 1; taken(file); n++) file = path.join(dir, `${base} (${n})${ext}`)
  return file
}

// ---------- Electron'dan gelen indirme ----------

export function handleWillDownload(ses: Session, e: Electron.Event, native: DownloadItem, persist: boolean, page = '') {
  const url = native.getURL()
  const total = native.getTotalBytes()
  const file = uniqueFile(native.getFilename())
  const it = newItem(ses, url, file, persist, page)
  it.total = total

  // Büyük, adresiyle yeniden istenebilen dosyalar bizim motorla iner
  if (/^https?:/.test(url) && total >= MIN_SEGMENTED) {
    e.preventDefault()
    enqueue(it)
  } else {
    it.state = 'progress'
    it.native = native
    fs.mkdirSync(path.dirname(file), { recursive: true })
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

function newItem(ses: Session, url: string, file: string, persist: boolean, page: string): Item {
  const it: Item = {
    id: nextId++, url, name: path.basename(file), file, total: 0, received: 0, state: 'queued', error: '',
    started: Date.now(), finished: 0, ranges: false, segments: [], referrer: referrerFor(page, url), added: false, persist, active: 0, samples: [], ses,
  }
  items.push(it)
  return it
}

// Tarayıcıların varsayılan kuralı: aynı siteye tam adres, başka siteye sadece kök adres
export function referrerFor(page: string, url: string) {
  if (!/^https?:/.test(page)) return ''
  const p = new URL(page)
  const u = new URL(url)
  if (p.protocol === 'https:' && u.protocol === 'http:') return ''
  return p.origin === u.origin ? p.href.split('#')[0] : p.origin + '/'
}

// Adresle eklenen indirme (panele yapıştırılan bağlantı, yakalanan video)
export function addDownload(ses: Session, url: string, persist: boolean, page = '', name = '') {
  const it = newItem(ses, url, '', persist, page)
  it.added = true
  it.name = name || nameFromUrl(url)
  enqueue(it)
  saveSoon()
}

function clipLabel(clip?: { start: number; end: number }) {
  const at = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s % 60)].map((n) => String(n).padStart(2, '0')).join('.').replace(/^00\./, '')
  return clip ? ` (${at(clip.start)}-${at(clip.end)})` : ''
}

// YouTube videosu: adı ve boyutu baştan bilinir
export function addVideo(ses: Session, url: string, persist: boolean, title: string, total: number, video: NonNullable<Item['video']>) {
  const part = clipLabel(video.clip)
  const it = newItem(ses, url, uniqueFile(`${title.slice(0, 120)}${part}.${video.audio ? 'm4a' : 'mp4'}`), persist, '')
  Object.assign(it, { video, total })
  enqueue(it)
  saveSoon()
}

// Başka sitelerin videosu ya da ondan bir bölüm
export function addMedia(ses: Session, url: string, persist: boolean, page: string, title: string, total: number, audio: boolean, media: NonNullable<Item['media']>) {
  const it = newItem(ses, url, uniqueFile(`${title.slice(0, 120)}${clipLabel(media.clip)}.${audio ? 'm4a' : 'mp4'}`), persist, page)
  Object.assign(it, { media, total })
  enqueue(it)
  saveSoon()
}

// VPN değişti: araç eski yoldan devam etmesin, aynı yerden yeni ayarla sürsün
export function restartVideos() {
  for (const it of items) {
    if (!it.video || it.state !== 'progress') continue
    it.ctrl?.abort()
    enqueue(it)
  }
  stopVideoProcesses()
}

function nameFromUrl(url: string) {
  const u = new URL(url)
  try {
    return decodeURIComponent(u.pathname.split('/').pop() ?? '') || u.hostname
  } catch {
    return u.pathname.split('/').pop() || u.hostname
  }
}

function nameFromHeader(h: string | null): string {
  const star = h?.match(/filename\*\s*=\s*(?:utf-8)?'[^']*'([^;]+)/i)?.[1]
  try {
    if (star) return decodeURIComponent(star.trim())
  } catch {}
  const plain = h?.match(/filename\s*=\s*(?:"([^"]*)"|([^;]+))/i)
  return (plain?.[1] ?? plain?.[2] ?? '').trim()
}

// ---------- Sıra ----------

const running = () => items.filter((i) => i.state === 'progress' && !i.native).length

function enqueue(it: Item) {
  it.state = 'queued'
  it.error = ''
  pump()
  push()
}

// Boş yer oldukça sıradaki en eski dosyayı başlat
export function pump() {
  for (const it of items) {
    if (running() >= getSettings().downloads.parallel) return
    if (it.state === 'queued') run(it)
  }
}

// ---------- Hız sınırı ----------

// Bütün bağlantılar aynı sayaçtan geçer; toplam hız sınırı aşmaz
let nextSlot = 0
async function throttle(bytes: number, signal: AbortSignal) {
  const limit = getSettings().downloads.limit * 1024
  if (!limit) return
  const now = Date.now()
  nextSlot = Math.max(now, Math.min(nextSlot, now + 5000)) + (bytes / limit) * 1000
  const until = nextSlot
  while (!signal.aborted && getSettings().downloads.limit && Date.now() < until) await sleep(Math.min(250, until - Date.now()))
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

const request = (it: Item, range: string, signal: AbortSignal) => {
  allowDownload(new URL(it.url).href)
  return it.ses!.fetch(it.url, {
    headers: { ...(range && { Range: range }), ...(it.referrer && { Referer: it.referrer }) },
    credentials: 'include',
    signal,
    cache: 'no-store',
  } as RequestInit)
}

async function probe(it: Item, signal: AbortSignal) {
  // Tek baytlık istek: sunucu parça veriyor mu, dosya ne kadar büyük?
  const res = await request(it, 'bytes=0-0', signal)
  res.body?.cancel().catch(() => {})
  if (!res.ok && res.status !== 416) throw new Error(`Sunucu ${res.status} döndü`)
  const disposition = res.headers.get('content-disposition')
  if (it.added && !disposition && /^text\/html/i.test(res.headers.get('content-type') ?? '')) throw new Error('Bu adres bir dosya değil, web sayfası')
  const range = res.headers.get('content-range')?.match(/\/(\d+)$/)
  it.ranges = res.status === 206 && !!range
  const type = res.headers.get('content-type') ?? ''
  it.total = it.ranges ? Number(range![1]) : Number(res.headers.get('content-length')) || it.total
  if (!it.file) {
    const name = nameFromHeader(disposition) || it.name
    const ext = TYPES[type.split(';')[0].trim().toLowerCase()]
    // Uzantısız adresler (ör. /resim?id=5): türü sunucudan öğren
    it.file = uniqueFile(ext && !FOLDERS.some(([, re]) => re.test(name)) ? `${name}.${ext}` : name)
    it.name = path.basename(it.file)
  }
}

function plan(it: Item) {
  if (!it.ranges || !it.total) {
    it.segments = [{ start: 0, end: it.total ? it.total - 1 : Infinity, pos: 0 }]
    return
  }
  const n = Math.max(1, Math.min(getSettings().downloads.connections, Math.floor(it.total / MIN_SPLIT)))
  const size = Math.ceil(it.total / n)
  it.segments = Array.from({ length: n }, (_, k) => ({ start: k * size, end: Math.min(it.total, (k + 1) * size) - 1, pos: k * size }))
}

function run(it: Item) {
  it.state = 'progress'
  it.error = ''
  it.samples = []
  const ctrl = (it.ctrl = new AbortController())
  // Hızlıca durdur-devam yapılırsa eski iş dosyayı kapatmadan yenisi başlamaz
  it.job = (it.job ?? Promise.resolve()).then(() => (ctrl.signal.aborted ? undefined : work(it, ctrl)))
  push()
}

async function workVideo(it: Item, signal: AbortSignal) {
  try {
    it.active = 1
    const { formats, audio, clip } = it.video!
    const progress = (received: number, total = it.total) => {
      it.total = total
      it.received = Math.min(total, received)
      sample(it)
      push()
      saveSoon()
    }
    const files = clip
      ? await fetchClipFormats((it.ses ??= sessionFor()), it.url, formats, clip, videoDir(it), signal, progress, throttle)
      : await fetchFormats(it.url, formats, videoDir(it), signal, progress)
    await mergeMp4(audio ? [{ file: files[0], kind: 'soun' }] : [{ file: files[0], kind: 'vide' }, { file: files[1], kind: 'soun' }], partOf(it), signal, clip)
    if (signal.aborted) return
    await fsp.rename(partOf(it), it.file)
    await fsp.rm(videoDir(it), { recursive: true, force: true })
    it.total = it.received = (await fsp.stat(it.file)).size
    finish(it, 'done')
  } catch (err) {
    if (!signal.aborted) finish(it, 'failed', (err as Error).message)
  } finally {
    it.active = 0
  }
}

async function workMedia(it: Item, signal: AbortSignal) {
  try {
    it.active = 1
    const dir = videoDir(it)
    const { parts, clip } = it.media!
    await fsp.mkdir(path.dirname(it.file), { recursive: true })
    const net = { ses: (it.ses ??= sessionFor()), referrer: it.referrer, signal }
    const files = await fetchParts(net, parts, clip, dir, getSettings().downloads.connections, (received, total) => {
      it.received = received
      it.total = Math.max(total, received)
      sample(it)
      push()
      saveSoon()
    }, throttle)
    await mergeMp4(files, partOf(it), signal, clip)
    if (signal.aborted) return
    await fsp.rename(partOf(it), it.file)
    await fsp.rm(dir, { recursive: true, force: true })
    it.total = it.received = (await fsp.stat(it.file)).size
    finish(it, 'done')
  } catch (err) {
    if (!signal.aborted) finish(it, 'failed', (err as Error).message)
  } finally {
    it.active = 0
  }
}

async function work(it: Item, ctrl: AbortController) {
  if (it.video) return workVideo(it, ctrl.signal)
  if (it.media) return workMedia(it, ctrl.signal)
  const { signal } = ctrl
  let fh: fsp.FileHandle | undefined
  let stopped = false // kullanıcı durdurdu mu (hata yüzünden kesmekten ayrı)
  signal.addEventListener('abort', () => (stopped = true), { once: true })
  const inner = new AbortController()
  signal.addEventListener('abort', () => inner.abort(), { once: true })
  const workers: Promise<void>[] = []
  try {
    if (!it.segments.length || !it.file) {
      await probe(it, signal)
      plan(it)
    }
    const have = fs.existsSync(partOf(it))
    // Parça desteği yoksa ya da yarım dosya silinmişse baştan başla
    if (!it.ranges || !have) it.segments.forEach((s) => (s.pos = s.start))
    it.segments.forEach((s) => (s.busy = false))
    it.received = it.segments.reduce((s, g) => s + (g.pos - g.start), 0)
    await fsp.mkdir(path.dirname(it.file), { recursive: true })
    fh = await fsp.open(partOf(it), have && it.ranges ? 'r+' : 'w')

    const left = it.segments.filter((s) => s.pos <= s.end).length
    for (let i = 0; i < Math.min(left, getSettings().downloads.connections); i++) workers.push(worker(it, fh, inner.signal))
    await Promise.all(workers)
    if (stopped) return
    if (it.segments.some((s) => s.pos <= s.end)) throw new Error('İndirme yarıda kaldı')
    await fh.close()
    fh = undefined
    await fsp.rename(partOf(it), it.file)
    finish(it, 'done')
  } catch (err) {
    inner.abort()
    await Promise.allSettled(workers)
    if (!stopped) finish(it, 'failed', (err as Error).message || 'İndirme yarıda kaldı')
  } finally {
    await fh?.close().catch(() => {})
  }
}

// Sahipsiz bir parça, yoksa kalan en büyük parçanın ikinci yarısı
function nextSegment(it: Item): Segment | null {
  const free = it.segments.find((s) => !s.busy && s.pos <= s.end)
  if (free) return free
  if (!it.ranges) return null
  const big = it.segments.filter((s) => s.end - s.pos > 2 * MIN_SPLIT).sort((a, b) => b.end - b.pos - (a.end - a.pos))[0]
  if (!big) return null
  const mid = big.pos + Math.floor((big.end - big.pos) / 2)
  const next: Segment = { start: mid + 1, end: big.end, pos: mid + 1 }
  big.end = mid
  it.segments.push(next)
  return next
}

async function worker(it: Item, fh: fsp.FileHandle, signal: AbortSignal): Promise<void> {
  it.active++
  let counted = true
  try {
    for (let seg = nextSegment(it); seg && !signal.aborted; seg = nextSegment(it)) {
      seg.busy = true
      try {
        await fetchSegment(it, seg, fh, signal)
      } catch (err) {
        // Sunucu bu kadar bağlantıya izin vermiyor: bu bağlantı çekilir, parçayı kalanlar bitirir
        if (!(err instanceof Busy) || it.active <= 1) throw err
        it.active--
        counted = false
        return
      } finally {
        seg.busy = false
      }
    }
  } finally {
    if (counted) it.active--
  }
}

class Busy extends Error {}
class Changed extends Error {}

async function fetchSegment(it: Item, seg: Segment, fh: fsp.FileHandle, signal: AbortSignal) {
  let tries = 0
  while (seg.pos <= seg.end && !signal.aborted) {
    try {
      const res = await request(it, it.ranges ? `bytes=${seg.pos}-${Number.isFinite(seg.end) ? seg.end : ''}` : '', signal)
      if ([403, 429, 503].includes(res.status)) throw new Busy(`Sunucu ${res.status} döndü`)
      if (it.ranges ? res.status !== 206 : !res.ok) throw new Error(`Sunucu ${res.status} döndü`)
      const total = Number(res.headers.get('content-range')?.split('/')[1])
      if (it.ranges && total && total !== it.total) {
        it.segments = [] // tekrar denenince baştan iner
        throw new Changed('Dosya sunucuda değişmiş; tekrar denersen baştan iner')
      }
      const reader = res.body!.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || signal.aborted) break
        // Küçük dilimlerle yaz: hız sınırı varken de ilerleme akıcı kalır
        for (let at = 0; at < value.length && seg.pos <= seg.end && !signal.aborted; ) {
          let size = Math.min(SLICE, value.length - at)
          await throttle(size, signal)
          if (signal.aborted) break
          // Parça bu arada bölündüyse fazlasını yazma
          if (Number.isFinite(seg.end)) size = Math.min(size, seg.end - seg.pos + 1)
          if (size <= 0) break
          await fh.write(value, at, size, seg.pos)
          at += size
          seg.pos += size
          it.received += size
          tries = 0
          sample(it)
          push()
          saveSoon()
        }
        if (seg.pos > seg.end) break
      }
      reader.cancel().catch(() => {})
      if (!Number.isFinite(seg.end) && !signal.aborted) {
        // Boyut bilinmiyordu: akış bitti, dosya tamam
        seg.end = seg.pos - 1
        it.total = it.received
      }
    } catch (err) {
      if (signal.aborted) return
      if (err instanceof Changed || (err instanceof Busy && it.active > 1)) throw err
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
  // Dock'taki İndirilenler klasörü zıplar
  if (state === 'done' && process.platform === 'darwin') app.dock?.downloadFinished(it.file)
  if (state === 'done') notify(`${it.name} indirildi`, it.file)
  if (state === 'failed') notify(`${it.name} indirilemedi${error ? ': ' + error : ''}`)
  push()
  save()
  pump()
}

// ---------- Komutlar ----------

export function downloadAction(id: number, action: 'pause' | 'resume' | 'start' | 'cancel' | 'open' | 'show' | 'remove' | 'retry') {
  const it = items.find((i) => i.id === id)
  if (!it) return
  if (action === 'pause' && it.state === 'queued') it.state = 'paused'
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
      enqueue(it)
    }
  }
  // Sırayı beklemeden başlat
  if (action === 'start' && it.state === 'queued') run(it)
  if (action === 'cancel' && (it.state === 'progress' || it.state === 'queued' || it.state === 'paused' || it.state === 'failed')) {
    if (it.native) it.native.cancel()
    else {
      it.ctrl?.abort()
      dropParts(it)
      finish(it, 'canceled')
    }
  }
  if (action === 'open' && it.state === 'done') shell.openPath(it.file)
  if (action === 'show') fs.existsSync(it.file) ? shell.showItemInFolder(it.file) : shell.openPath(app.getPath('downloads'))
  if (action === 'remove' && it.state !== 'progress') {
    dropParts(it)
    items = items.filter((i) => i !== it)
  }
  pump() // boşalan yeri sıradaki alsın
  push()
  save()
}

export function clearFinished() {
  const keep = (i: Item) => ['progress', 'queued', 'paused'].includes(i.state)
  items.filter((i) => !keep(i)).forEach(dropParts)
  items = items.filter(keep)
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

// Arayüzdeki parça haritası: her parçanın dosyadaki yeri ve ne kadarı indi (0-1 arası)
function partsOf(it: Item): DownloadInfo['parts'] {
  if (!it.total || !it.ranges || (it.state !== 'progress' && it.state !== 'paused')) return []
  const out: DownloadInfo['parts'] = []
  for (const s of it.segments.slice().sort((a, b) => a.start - b.start)) {
    const full = s.pos > s.end
    const last = out[out.length - 1]
    // Yan yana biten parçalar tek parça görünür
    if (full && last?.done === 1) last.to = (s.end + 1) / it.total
    else out.push({ from: s.start / it.total, to: (s.end + 1) / it.total, done: full ? 1 : (s.pos - s.start) / (s.end + 1 - s.start), live: !!s.busy && it.state === 'progress' })
  }
  return out
}

// Bütün indirmelerin toplam ilerlemesi (Dock ve görev çubuğu için); inen yoksa -1
export function overallProgress(): number {
  const live = items.filter((i) => i.state === 'progress')
  if (!live.length) return -1
  const total = live.reduce((s, i) => s + i.total, 0)
  return total ? Math.min(1, live.reduce((s, i) => s + (i.total ? i.received : 0), 0) / total) : 2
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
      finished: i.finished,
      parts: partsOf(i),
    }))
}
