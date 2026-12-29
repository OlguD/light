// YouTube ve Light'ın kendi tanıyamadığı siteler: açık kaynak yt-dlp aracıyla. Araç Light'la gelmez; kullanıcı açınca GitHub'daki resmi
// sürümü iner, geliştiricilerin imzasıyla doğrulanır ve günde en çok bir kez yenisi var mı diye bakılır.
// Görüntü ve ses ayrı iner, src/mp4.ts tek dosyada birleştirir. Tor penceresinde kullanılmaz.

import { app, Session } from 'electron'
import { ChildProcess, execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ClipRange, Expired, fetchClip } from './clip'
import { verifyDetached } from './pgp'
import { getSettings } from './settings'
import { MediaOption, Part, pick } from './stream'
import { parseProxy } from './vpn'

const RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
const FINGERPRINT = 'ac0cbbe6848d6a873464af4e57cf65933b5a7581'
const KEY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

mQINBGP78C4BEAD0rF9zjGPAt0thlt5C1ebzccAVX7Nb1v+eqQjk+WEZdTETVCg3
WAM5ngArlHdm/fZqzUgO+pAYrB60GKeg7ffUDf+S0XFKEZdeRLYeAaqqKhSibVal
DjvOBOztu3W607HLETQAqA7wTPuIt2WqmpL60NIcyr27LxqmgdN3mNvZ2iLO+bP0
nKR/C+PgE9H4ytywDa12zMx6PmZCnVOOOu6XZEFmdUxxdQ9fFDqd9LcBKY2LDOcS
Yo1saY0YWiZWHtzVoZu1kOzjnS5Fjq/yBHJLImDH7pNxHm7s/PnaurpmQFtDFruk
t+2lhDnpKUmGr/I/3IHqH/X+9nPoS4uiqQ5HpblB8BK+4WfpaiEg75LnvuOPfZIP
KYyXa/0A7QojMwgOrD88ozT+VCkKkkJ+ijXZ7gHNjmcBaUdKK7fDIEOYI63Lyc6Q
WkGQTigFffSUXWHDCO9aXNhP3ejqFWgGMtCUsrbkcJkWuWY7q5ARy/05HbSM3K4D
U9eqtnxmiV1WQ8nXuI9JgJQRvh5PTkny5LtxqzcmqvWO9TjHBbrs14BPEO9fcXxK
L/CFBbzXDSvvAgArdqqlMoncQ/yicTlfL6qzJ8EKFiqW14QMTdAn6SuuZTodXCTi
InwoT7WjjuFPKKdvfH1GP4bnqdzTnzLxCSDIEtfyfPsIX+9GI7Jkk/zZjQARAQAB
tDdTaW1vbiBTYXdpY2tpICh5dC1kbHAgc2lnbmluZyBrZXkpIDxjb250YWN0QGdy
dWI0ay54eXo+iQJOBBMBCgA4FiEErAy75oSNaoc0ZK9OV89lkztadYEFAmP78C4C
GwMFCwkIBwIGFQoJCAsCBBYCAwECHgECF4AACgkQV89lkztadYEVqQ//cW7TxhXg
7Xbh2EZQzXml0egn6j8QaV9KzGragMiShrlvTO2zXfLXqyizrFP4AspgjSn/4NrI
8mluom+Yi+qr7DXT4BjQqIM9y3AjwZPdywe912Lxcw52NNoPZCm24I9T7ySc8lmR
FQvZC0w4H/VTNj/2lgJ1dwMflpwvNRiWa5YzcFGlCUeDIPskLx9++AJE+xwU3LYm
jQQsPBqpHHiTBEJzMLl+rfd9Fg4N+QNzpFkTDW3EPerLuvJniSBBwZthqxeAtw4M
UiAXh6JvCc2hJkKCoygRfM281MeolvmsGNyQm+axlB0vyldiPP6BnaRgZlx+l6MU
cPqgHblb7RW5j9lfr6OYL7SceBIHNv0CFrt1OnkGo/tVMwcs8LH3Ae4a7UJlIceL
V54aRxSsZU7w4iX+PB79BWkEsQzwKrUuJVOeL4UDwWajp75OFaUqbS/slDDVXvK5
OIeuth3mA/adjdvgjPxhRQjA3l69rRWIJDrqBSHldmRsnX6cvXTDy8wSXZgy51lP
m4IVLHnCy9m4SaGGoAsfTZS0cC9FgjUIyTyrq9M67wOMpUxnuB0aRZgJE1DsI23E
qdvcSNVlO+39xM/KPWUEh6b83wMn88QeW+DCVGWACQq5N3YdPnAJa50617fGbY6I
gXIoRHXkDqe23PZ/jURYCv0sjVtjPoVC+bg=
=bJkn
-----END PGP PUBLIC KEY BLOCK-----
`

const ASSET = process.platform === 'darwin' ? 'yt-dlp_macos.zip' : process.platform === 'win32' ? 'yt-dlp_win.zip' : process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'
const BIN = ASSET.replace('_win.zip', '.exe').replace('.zip', '')

const root = () => path.join(app.getPath('userData'), 'video-arac')
const binary = () => path.join(root(), 'paket', BIN)
const stateFile = () => path.join(root(), 'arac.json')

let info: Omit<VideoToolInfo, 'enabled'> = { status: 'off', progress: 0, step: '', error: '' }
let changed: () => void = () => {}
export function onVideoToolChange(fn: () => void) {
  changed = fn
}
export const videoToolState = (): VideoToolInfo => ({
  ...info,
  enabled: getSettings().downloads.video,
  status: info.status === 'off' && fs.existsSync(binary()) ? 'ready' : info.status,
})
function set(patch: Partial<typeof info>) {
  info = { ...info, ...patch }
  changed()
}

// ---------- Adres ----------

// YouTube video sayfasıysa sade adresi, değilse boş
export function youtubeVideo(url: string): string {
  if (!URL.canParse(url)) return ''
  const u = new URL(url)
  if (u.protocol !== 'https:' || !/^((www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(u.hostname)) return ''
  const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1]
  return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : ''
}

// ---------- Kurulum ----------

async function download(ses: Session, name: string, onProgress?: (got: number, total: number) => void): Promise<Buffer> {
  const res = await ses.fetch(RELEASE + name, { cache: 'no-store', credentials: 'omit' } as RequestInit)
  if (!res.ok || !res.body) throw new Error(`Araç indirilemedi (${res.status})`)
  const total = Number(res.headers.get('content-length')) || 0
  const parts: Uint8Array[] = []
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    onProgress?.((got += value.length), total)
  }
  return Buffer.concat(parts)
}

// Son sürümün imzalı özet listesinden bu bilgisayarın paketinin özeti
async function latestHash(ses: Session) {
  const [sums, sig] = await Promise.all([download(ses, 'SHA2-512SUMS'), download(ses, 'SHA2-512SUMS.sig')])
  verifyDetached(sums, sig.toString('latin1'), KEY, FINGERPRINT)
  const hash = sums.toString('utf8').split('\n').map((l) => l.trim().split(/\s+/)).find(([, name]) => name === ASSET)?.[0]
  if (!hash) throw new Error('Bu bilgisayar için araç paketi yok')
  return hash
}

const exec = (cmd: string, args: string[], timeout = 120_000) =>
  new Promise<string>((resolve, reject) => execFile(cmd, args, { timeout, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out))))

const readState = (): { hash: string; checked: number } => {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
  } catch {
    return { hash: '', checked: 0 }
  }
}
const writeState = (hash: string) => fs.writeFileSync(stateFile(), JSON.stringify({ hash, checked: Date.now() }))

async function install(ses: Session, hash: string) {
  const mb = (n: number) => (n / 1048576).toFixed(0)
  const file = await download(ses, ASSET, (got, total) => {
    const progress = total ? Math.round((got / total) * 100) : 0
    if (progress !== info.progress || !total) set({ progress, step: `İndiriliyor · ${mb(got)}${total ? ` / ${mb(total)}` : ''} MB` })
  })
  if (crypto.createHash('sha512').update(file).digest('hex') !== hash) throw new Error('İnen araç doğrulanamadı')
  set({ step: 'Kuruluyor, bir dakika sürebilir', progress: 100 })
  const next = path.join(root(), 'yeni')
  fs.rmSync(next, { recursive: true, force: true })
  fs.mkdirSync(next, { recursive: true })
  if (ASSET.endsWith('.zip')) {
    const zip = path.join(root(), ASSET)
    fs.writeFileSync(zip, file)
    if (process.platform === 'darwin') await exec('/usr/bin/ditto', ['-xk', zip, next])
    else await exec('tar', ['-xf', zip, '-C', next])
    fs.rmSync(zip, { force: true })
  } else fs.writeFileSync(path.join(next, BIN), file, { mode: 0o755 })
  await exec(path.join(next, BIN), ['--ignore-config', '--version']) // çalışmayan sürüm eskisinin yerine geçmesin
  if (!getSettings().downloads.video) return fs.rmSync(next, { recursive: true, force: true })
  const dir = path.dirname(binary())
  fs.rmSync(dir, { recursive: true, force: true })
  fs.renameSync(next, dir)
  writeState(hash)
}

let preparing: Promise<void> | null = null
// Araç yoksa kurar; varsa `maxAge` süresinden eski denetimi yeniler. Güncelleme olmazsa eldeki sürümle devam eder.
export function prepareVideoTool(ses: Session, maxAge = 24 * 3600_000): Promise<void> {
  return (preparing ??= prepare(ses, maxAge).finally(() => (preparing = null)))
}
async function prepare(ses: Session, maxAge: number) {
  const have = fs.existsSync(binary())
  if (have && Date.now() - readState().checked < maxAge) return
  try {
    if (!have) set({ status: 'downloading', progress: 0, step: 'Hazırlanıyor', error: '' })
    fs.mkdirSync(root(), { recursive: true })
    const hash = await latestHash(ses)
    if (have && readState().hash === hash) writeState(hash)
    else if (!have || !children.size) await install(ses, hash)
    set({ status: 'off', error: '' })
  } catch (err) {
    if (have) return set({ status: 'off' })
    set({ status: 'error', error: (err as Error).message })
    throw err
  }
}

export function removeVideoTool() {
  stopVideoProcesses()
  fs.rmSync(root(), { recursive: true, force: true })
  set({ status: 'off', progress: 0, step: '', error: '' })
}

// ---------- Çalıştırma ----------

const children = new Set<ChildProcess>()
export function stopVideoProcesses() {
  for (const c of children) c.kill()
}

// VPN açıksa araç da aynı tünelden çıkar; adres (şifre içerebilir) komut satırında değil, stdin'de verilir
function proxyConfig(): string {
  const v = getSettings().vpn
  if (!v.enabled) return ''
  const p = parseProxy(v.provider === 'warp' ? 'socks5://127.0.0.1:40000' : v.custom)
  if (!p) throw new Error('VPN adresi geçersiz')
  const auth = p.user ? `${encodeURIComponent(p.user)}:${encodeURIComponent(p.pass ?? '')}@` : ''
  return `--proxy "${p.rules.replace('socks5://', 'socks5h://').replace('://', `://${auth}`)}"\n`
}

function start(args: string[], url: string, signal: AbortSignal | undefined, onLine: (line: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Durduruldu'))
    const config = proxyConfig()
    const keep = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']
    const env = Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])))
    // YouTube'un imza bilmecesini Light'ın kendi motoru çözer; ayrı bir Node ya da Deno gerekmez
    const child = spawn(
      binary(),
      ['--ignore-config', '--config-locations', '-', '--no-playlist', '--no-warnings', '--color', 'never', '--encoding', 'utf-8', '--socket-timeout', '20',
        '--cache-dir', path.join(root(), 'onbellek'), '--no-js-runtimes', '--js-runtimes', `node:${process.execPath}`, ...args, ...(url ? ['--', url] : [])],
      { env: { ...env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8' }, windowsHide: true, stdio: 'pipe' },
    )
    children.add(child)
    const stop = () => child.kill()
    signal?.addEventListener('abort', stop, { once: true })
    let rest = ''
    let errors = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n')
      rest = lines.pop()!
      lines.forEach(onLine)
    })
    child.stderr.setEncoding('utf8').on('data', (d: string) => (errors = (errors + d).slice(-4000)))
    child.stdin.on('error', () => {})
    child.stdin.end(config)
    child.on('error', reject)
    child.on('close', (code) => {
      children.delete(child)
      signal?.removeEventListener('abort', stop)
      if (rest) onLine(rest)
      if (code === 0) resolve()
      else reject(new Error(explain(errors, !url || !!youtubeVideo(url))))
    })
  })
}

function explain(text: string, youtube: boolean) {
  if (!youtube) {
    if (/drm/i.test(text)) return 'Bu video kopya korumalı'
    if (/unsupported url|no video|no media/i.test(text)) return 'Bu sitedeki videoyu Light tanımıyor'
    if (/log ?in|sign in|cookies|account|private/i.test(text)) return 'Bu video giriş istiyor, indirilemiyor'
    if (/timed out|resolve|connection|proxy|network/i.test(text)) return 'Siteye ulaşılamadı'
    return 'Site bu videoyu vermedi'
  }
  if (/not a bot|too many requests|429/i.test(text)) return 'YouTube kısa sürede çok istek aldığı için geçici olarak durdurdu, biraz sonra tekrar dene'
  if (/confirm your age|sign in/i.test(text)) return 'YouTube bu video için giriş istiyor, indirilemiyor'
  if (/private video/i.test(text)) return 'Bu video gizli'
  if (/drm/i.test(text)) return 'Bu video kopya korumalı'
  if (/live event|premieres in/i.test(text)) return 'Bu yayın henüz başlamadı'
  if (/unavailable|not available|removed/i.test(text)) return 'Bu video kullanılamıyor'
  if (/timed out|resolve|connection|proxy|network/i.test(text)) return 'YouTube’a ulaşılamadı'
  return 'YouTube bu videoyu vermedi, biraz sonra tekrar dene'
}

// ---------- Kaliteler ----------

export interface VideoOption extends VideoChoice {
  formats: string[]
}
interface Format {
  format_id: string
  ext: string
  protocol: string
  width?: number
  height?: number
  fps?: number
  vcodec?: string
  acodec?: string
  filesize?: number
  filesize_approx?: number
  dynamic_range?: string
  language_preference?: number
  abr?: number
  tbr?: number
  audio_channels?: number
  url: string
  http_headers?: Record<string, string>
}

interface Known {
  at: number
  title: string
  duration: number
  thumb: string
  options: VideoOption[]
  media: MediaOption[] // YouTube dışındaki siteler
  json: string
}
const cache = new Map<string, Known>()

export async function videoDetails(ses: Session, url: string) {
  const old = cache.get(url)
  if (old && Date.now() - old.at < 10 * 60_000) return old
  await prepareVideoTool(ses)
  let json = ''
  const read = () => {
    json = ''
    return start(['-J'], url, AbortSignal.timeout(60_000), (l) => (json += l))
  }
  try {
    await read()
  } catch (err) {
    // YouTube değişmiş olabilir: araç güncellendiyse bir kez daha dene
    const before = readState().hash
    await prepareVideoTool(ses, 3600_000)
    if (readState().hash === before) throw err
    await read()
  }
  type Info = { title?: string; duration?: number; is_live?: boolean; formats?: Format[]; thumbnail?: string; entries?: Info[] }
  let d = JSON.parse(json) as Info
  if (d.entries) d = d.entries.find((x) => x?.formats?.length) ?? d
  const youtube = !!youtubeVideo(url)
  if (d.is_live) throw new Error('Canlı yayın bitmeden indirilemez')
  const options = youtube ? choices(d.formats ?? []) : []
  const media = youtube ? [] : pageChoices(d.formats ?? [], d.duration ?? 0)
  if (!options.length && !media.length) throw new Error('Bu videonun indirilebilir bir kalitesi yok')
  const out = { at: Date.now(), title: d.title || 'Video', duration: d.duration ?? 0, thumb: d.thumbnail ?? '', options, media, json }
  if (cache.size > 20) cache.clear()
  cache.set(url, out)
  return out
}

// Diğer siteler: adresleri araç bulur, dosyaları src/stream.ts indirir
function pageChoices(formats: Format[], duration: number): MediaOption[] {
  const list = formats.flatMap((f) => {
    const hls = /^m3u8/.test(f.protocol)
    if (!/^https?:/.test(f.url ?? '') || !(hls || (/^https?$/.test(f.protocol) && /^(mp4|m4a|mov)$/.test(f.ext)))) return []
    const kind: Part['kind'] = f.vcodec === 'none' ? 'soun' : f.acodec === 'none' ? 'vide' : 'both'
    const rate = (f.tbr ?? f.abr ?? 0) * 1000 || ((f.filesize || f.filesize_approx || 0) * 8) / (duration || 1)
    const part: Part = { type: hls ? 'hls' : 'mp4', url: f.url, kind }
    return [{ part, kind, rate, p: Math.min(f.width || f.height || 0, f.height || 0), codecs: f.vcodec ?? '', size: f.filesize || f.filesize_approx || Math.round((rate * duration) / 8) }]
  })
  const audio = list.filter((f) => f.kind === 'soun').sort((a, b) => b.rate - a.rate)[0]
  const videos = pick(list.filter((f) => f.kind === 'both' || (f.kind === 'vide' && (audio || !list.some((x) => x.kind === 'both')))))
  const options = videos.map((v): MediaOption => ({
    id: v.part.url, label: v.p >= 2160 ? '4K' : v.p ? `${v.p}p` : 'Video', size: v.size + (v.kind === 'vide' ? (audio?.size ?? 0) : 0), audio: false,
    note: /^vp0?9/i.test(v.codecs) ? 'VP9' : /^av01/i.test(v.codecs) ? 'AV1' : '', parts: v.kind === 'vide' && audio ? [v.part, audio.part] : [v.part],
  }))
  const from = audio ?? videos.at(-1)
  if (from && from.kind !== 'vide') options.push({ id: 'ses', label: 'Ses', size: from.size, audio: true, note: '', parts: [{ ...from.part, kind: 'soun' }] })
  return options
}

function choices(formats: Format[]): VideoOption[] {
  const size = (f: Format) => f.filesize || f.filesize_approx || 0
  const mp4 = formats.filter((f) => f.protocol === 'https' && (f.ext === 'mp4' || f.ext === 'm4a') && size(f))
  // Çok dilli videolarda özgün ses, stereo (5.1 kanallı kopya büyük ve her yerde açılmaz); "drc" ses düzeyi bastırılmış kopyadır
  const audio = mp4
    .filter((f) => f.vcodec === 'none' && f.acodec?.startsWith('mp4a') && !f.format_id.includes('drc') && (f.audio_channels ?? 2) <= 2)
    .sort((a, b) => (b.language_preference ?? -1) - (a.language_preference ?? -1) || (b.abr ?? 0) - (a.abr ?? 0))[0]
  if (!audio) return []
  const best = new Map<number, Format>()
  // H.264 her yerde açılır; 1080p üstünde YouTube onu vermez, AV1 kalır
  const rank = (f: Format) => (f.dynamic_range && f.dynamic_range !== 'SDR' ? 0 : 10) + (f.vcodec!.startsWith('avc1') ? 2 : f.vcodec!.startsWith('av01') ? 1 : 0)
  for (const f of mp4) {
    if (!f.vcodec || f.vcodec === 'none' || f.acodec !== 'none' || !f.height) continue
    const p = Math.min(f.height, f.width || f.height)
    const old = best.get(p)
    if (!old || rank(f) > rank(old) || (rank(f) === rank(old) && size(f) > size(old))) best.set(p, f)
  }
  // Seçim kısa kalsın: 360p'nin altı sadece daha iyisi yoksa listelenir
  const good = [...best].filter(([p]) => p >= 360)
  const video = (good.length ? good : [...best]).sort((a, b) => b[0] - a[0]).slice(0, 6).map(([p, f]) => ({
    id: f.format_id,
    label: p >= 2160 ? '4K' : `${p}p`,
    size: size(f) + size(audio),
    audio: false,
    note: f.vcodec!.startsWith('avc1') ? '' : f.vcodec!.startsWith('av01') ? 'AV1' : 'VP9',
    formats: [f.format_id, audio.format_id],
  }))
  return [...video, { id: audio.format_id, label: 'Sadece ses', size: size(audio), audio: true, note: '', formats: [audio.format_id] }]
}

// ---------- İndirme ----------

// Biçimleri klasöre indirir (yarım kalan sürer), dosya yollarını aynı sırayla döndürür
export async function fetchFormats(url: string, formats: string[], dir: string, signal: AbortSignal, onProgress: (received: number) => void): Promise<string[]> {
  if (!fs.existsSync(binary())) throw new Error('Video aracı kapalı, Ayarlar › İndirme’den aç')
  fs.mkdirSync(dir, { recursive: true })
  const got = new Map<string, number>()
  const limit = getSettings().downloads.limit
  const run = (source: string[], from: string) => start(
    [...source, '-f', formats.join(','), '-P', dir, '-o', '%(format_id)s.%(ext)s', '--fixup', 'never', '--continue', '--no-mtime', '--quiet', '--progress', '--newline',
      '--progress-template', 'download:LIGHT %(info.format_id)s %(progress.downloaded_bytes)s', ...(limit ? ['--limit-rate', `${limit}K`] : [])],
    from, signal,
    (line) => {
      const m = line.match(/LIGHT (\S+) (\d+)/)
      if (!m) return
      got.set(m[1], Number(m[2]))
      onProgress([...got.values()].reduce((a, b) => a + b, 0))
    },
  )
  // Kaliteler öğrenilirken alınan bilgi (adresleri birkaç saat geçerli) yeniden kullanılır: YouTube'a her
  // indirmede ve her devam etmede baştan sorulmaz. Adresler eskimişse ya da IP değiştiyse yeniden sorulur.
  const known = cache.get(url)
  if (known && Date.now() - known.at < 4 * 3600_000) {
    const file = path.join(dir, 'bilgi.json')
    fs.writeFileSync(file, known.json)
    await run(['--load-info-json', file], '').catch((err) => {
      if (signal.aborted) throw err
      got.clear()
      return run([], url)
    })
  } else await run([], url)
  const files = fs.readdirSync(dir)
  return formats.map((id) => {
    const f = files.find((x) => path.parse(x).name === id)
    if (!f) throw new Error('Video yarım indi')
    return path.join(dir, f)
  })
}

// Sadece seçilen aralığı indirir. Adresler eskimişse bir kez yeniden sorulur.
export async function fetchClipFormats(
  ses: Session, url: string, formats: string[], clip: ClipRange, dir: string, signal: AbortSignal,
  onProgress: (received: number, total: number) => void, throttle: (bytes: number, signal: AbortSignal) => Promise<void>,
): Promise<string[]> {
  if (!getSettings().downloads.video) throw new Error('Video aracı kapalı, Ayarlar › İndirme’den aç')
  const attempt = async () => {
    const list = (JSON.parse((await videoDetails(ses, url)).json) as { formats: Format[] }).formats
    const sources = formats.map((id) => {
      const f = list.find((x) => x.format_id === id)
      if (!f?.url) throw new Error('Bu kalite artık yok, videoyu yeniden seç')
      return { id, url: f.url, agent: f.http_headers?.['User-Agent'] ?? '' }
    })
    return fetchClip(ses, sources, clip, dir, signal, onProgress, throttle)
  }
  try {
    return await attempt()
  } catch (err) {
    if (!(err instanceof Expired) || signal.aborted) throw err
    cache.delete(url)
    return attempt()
  }
}
