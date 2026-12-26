// Tor: ilk kullanımda Tor Expert Bundle'ı torproject.org'dan indirir, Tor ekibinin imzasıyla
// doğrular, kendi tor sürecini başlatır ve control port üzerinden yönetir.
// Tor pencereleri bu sürecin SOCKS portunu kullanır; son Tor penceresi kapanınca süreç durur.

import { app, net } from 'electron'
import { ChildProcess, execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import nodeNet from 'node:net'
import path from 'node:path'

// Tor Browser Developers imza anahtarı (torproject.org'da yayımlanan parmak izi)
const SIGNING_KEY = 'ef6e286dda85ea2a4ba7de684e2c6e8793298290'
const KEY_URL = `https://keys.openpgp.org/vks/v1/by-fingerprint/${SIGNING_KEY.toUpperCase()}`
const VERSION_URL = 'https://aus1.torproject.org/torbrowser/update_3/release/downloads.json'
const FALLBACK_VERSION = '16.0.4'

let info: TorInfo = { status: 'off', progress: 0, step: '', exitCountry: '', circuit: [], exitIp: '', error: '' }
let listener: () => void = () => {}
let proc: ChildProcess | null = null
let control: Control | null = null
let socksPort = 0
let starting: Promise<number> | null = null
let startingRun = 0
let run = 0 // stopTor her çağrıldığında artar; eski başlatma işi kendini iptal eder
let pollTimer: NodeJS.Timeout | null = null

const root = () => path.join(app.getPath('userData'), 'tor')
const dataDir = () => path.join(app.getPath('userData'), 'tor-veri')

function set(patch: Partial<TorInfo>) {
  info = { ...info, ...patch }
  listener()
}

export const torState = () => info
export const torSocks = () => socksPort
export function onTorChange(fn: () => void) {
  listener = fn
}

// ---------- İndirme ve doğrulama ----------

function platformName() {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  if (process.platform === 'win32') return 'windows-x86_64'
  if (process.platform === 'darwin') return `macos-${arch}`
  return `linux-${arch}`
}

// Bir klasörde (alt klasörler dahil) adı verilen dosyayı bulur.
function findFile(dir: string, name: string): string | null {
  if (!fs.existsSync(dir)) return null
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isFile() && entry.name === name) return p
    if (entry.isDirectory()) {
      const found = findFile(p, name)
      if (found) return found
    }
  }
  return null
}

function installed() {
  const bin = process.env.LIGHT_TOR_BIN || findFile(path.join(root(), 'paket'), process.platform === 'win32' ? 'tor.exe' : 'tor')
  if (!bin || !fs.existsSync(bin)) return null
  const geo = findFile(path.join(root(), 'paket'), 'geoip')
  const geo6 = findFile(path.join(root(), 'paket'), 'geoip6')
  return { bin, geo, geo6 }
}

async function download(url: string, onProgress?: (got: number, total: number) => void): Promise<Buffer> {
  const res = await net.fetch(url)
  if (!res.ok || !res.body) throw new Error(`${url} indirilemedi (${res.status})`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onProgress?.(got, total)
  }
  return Buffer.concat(parts)
}

// İmzanın, parmak izi sabitlenmiş Tor Browser Developers anahtarıyla atıldığını kontrol eder.
export async function verifySignature(file: Uint8Array, signatureText: string, armoredKey: string, fingerprint = SIGNING_KEY) {
  const openpgp = await import('openpgp')
  const key = await openpgp.readKey({ armoredKey })
  if (key.getFingerprint().toLowerCase() !== fingerprint) throw new Error('İmza anahtarı Tor ekibine ait değil')
  const signature = await openpgp.readSignature({ armoredSignature: signatureText })
  const message = await openpgp.createMessage({ binary: file })
  const { signatures } = await openpgp.verify({ message, signature, verificationKeys: key })
  await signatures[0].verified // geçersizse hata fırlatır
}

async function installTor() {
  set({ status: 'downloading', progress: 0, step: 'Tor sürümü kontrol ediliyor', error: '' })
  let version = FALLBACK_VERSION
  try {
    const res = await net.fetch(VERSION_URL)
    const v = (await res.json()).version
    if (typeof v === 'string' && /^\d+(\.\d+)+$/.test(v)) version = v
  } catch {}

  const name = `tor-expert-bundle-${platformName()}-${version}.tar.gz`
  const url = `https://dist.torproject.org/torbrowser/${version}/${name}`
  const mb = (n: number) => (n / 1048576).toFixed(1).replace('.', ',')
  const file = await download(url, (got, total) =>
    set({
      progress: total ? Math.round((got / total) * 100) : 0,
      step: total ? `Tor indiriliyor · ${mb(got)} / ${mb(total)} MB` : `Tor indiriliyor · ${mb(got)} MB`,
    }),
  )

  set({ step: 'İmza doğrulanıyor', progress: 100 })
  const [sig, key] = await Promise.all([download(url + '.asc'), download(KEY_URL)])
  await verifySignature(file, sig.toString('utf8'), key.toString('utf8'))

  set({ step: 'Kuruluyor' })
  const dir = path.join(root(), 'paket')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const archive = path.join(root(), name)
  fs.writeFileSync(archive, file)
  // tar macOS, Linux ve Windows 10+ ile birlikte gelir
  await new Promise<void>((resolve, reject) =>
    execFile('tar', ['-xzf', archive, '-C', dir], (err) => (err ? reject(new Error('Tor paketi açılamadı')) : resolve())),
  )
  fs.rmSync(archive, { force: true })
}

// Apple Silicon, kod imzası bozuk programları çalıştırmadan öldürür. Tor'un macOS paketindeki "tor"
// dosyası böyle geliyor. Paketin kendisi yukarıda Tor ekibinin imzasıyla doğrulandı; burada sadece
// bu bilgisayar için yerel (ad-hoc) kod imzası yenilenir.
async function repairSignature(bin: string) {
  if (process.platform !== 'darwin') return
  const codesign = (...args: string[]) =>
    new Promise<boolean>((resolve) => execFile('/usr/bin/codesign', [...args, bin], (err) => resolve(!err)))
  if (await codesign('--verify')) return
  if (!(await codesign('--force', '--sign', '-'))) throw new Error('Tor bu Mac için imzalanamadı')
}

// ---------- Control port ----------

class Control {
  private buffer = ''
  private queue: { lines: string[]; resolve: (l: string[]) => void; reject: (e: Error) => void }[] = []

  constructor(private socket: nodeNet.Socket) {
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.read(chunk))
    socket.on('error', () => {})
  }

  private inData = false // "250+anahtar=" ile başlayan çok satırlı blok, "." satırında biter

  private read(chunk: string) {
    this.buffer += chunk
    let i: number
    while ((i = this.buffer.indexOf('\r\n')) >= 0) {
      const line = this.buffer.slice(0, i)
      this.buffer = this.buffer.slice(i + 2)
      const head = this.queue[0]
      if (!head) continue
      head.lines.push(line)
      if (this.inData) {
        if (line === '.') this.inData = false
        continue
      }
      if (/^\d{3}\+/.test(line)) {
        this.inData = true
        continue
      }
      // Son satır "250 OK" gibi kod + boşluk ile başlar ("250-" devam eder)
      if (/^\d{3} /.test(line)) {
        this.queue.shift()
        if (line.startsWith('2')) head.resolve(head.lines)
        else head.reject(new Error(line))
      }
    }
  }

  send(command: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      this.queue.push({ lines: [], resolve, reject })
      this.socket.write(command + '\r\n')
    })
  }

  async get(key: string) {
    const lines = await this.send(`GETINFO ${key}`)
    for (let k = 0; k < lines.length; k++) {
      const line = lines[k]
      if (line.startsWith(`250-${key}=`)) return line.slice(key.length + 5).trim()
      if (line.startsWith(`250+${key}=`)) {
        const body: string[] = []
        const first = line.slice(key.length + 5)
        if (first) body.push(first)
        for (k++; k < lines.length && lines[k] !== '.'; k++) body.push(lines[k])
        return body.join('\n').trim()
      }
    }
    return ''
  }

  close() {
    this.socket.destroy()
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = nodeNet.createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as nodeNet.AddressInfo).port
      s.close(() => resolve(port))
    })
    s.on('error', reject)
  })
}

// Tor'un ilerleme etiketlerini Türkçe adımlara çevirir.
function stepFor(tag: string) {
  if (/^conn|handshake/.test(tag)) return 'Tor ağına bağlanılıyor'
  if (/status/.test(tag)) return 'Ağ haritası alınıyor'
  if (/keys/.test(tag)) return 'Anahtarlar yükleniyor'
  if (/descriptors/.test(tag)) return 'Sunucu bilgileri alınıyor'
  if (/done/.test(tag)) return 'Hazır'
  return 'Devre kuruluyor'
}

async function connectControl(port: number): Promise<Control> {
  for (let i = 0; i < 50; i++) {
    try {
      const socket = await new Promise<nodeNet.Socket>((resolve, reject) => {
        const s = nodeNet.connect(port, '127.0.0.1', () => resolve(s))
        s.once('error', reject)
      })
      const c = new Control(socket)
      const cookie = fs.readFileSync(path.join(dataDir(), 'control_auth_cookie'))
      await c.send(`AUTHENTICATE ${cookie.toString('hex')}`)
      return c
    } catch {
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  throw new Error('Tor denetim bağlantısı kurulamadı')
}

async function launch(id: number): Promise<number> {
  const cancelled = () => {
    if (id !== run) throw new Error('İptal edildi')
  }
  cancelled()
  if (!installed() && !process.env.LIGHT_TOR_BIN) await installTor()
  cancelled() // indirme sürerken Tor penceresi kapatıldıysa başlatma
  const files = installed()
  if (!files) throw new Error('Tor bulunamadı')
  if (!process.env.LIGHT_TOR_BIN) await repairSignature(files.bin)

  set({ status: 'starting', progress: 0, step: 'Tor başlatılıyor', error: '', circuit: [], exitIp: '' })
  fs.mkdirSync(dataDir(), { recursive: true })
  const sp = await freePort()
  const cp = await freePort()
  cancelled()
  const args = [
    '--SocksPort', `127.0.0.1:${sp}`,
    '--ControlPort', `127.0.0.1:${cp}`,
    '--CookieAuthentication', '1',
    '--DataDirectory', dataDir(),
    '--ClientOnly', '1',
    '--Log', 'notice stdout',
    '--__OwningControllerProcess', String(process.pid), // Light kapanırsa tor da kapanır
  ]
  if (files.geo) args.push('--GeoIPFile', files.geo)
  if (files.geo6) args.push('--GeoIPv6File', files.geo6)
  if (info.exitCountry) args.push('--ExitNodes', `{${info.exitCountry.toLowerCase()}}`, '--StrictNodes', '1')

  const libDir = path.dirname(files.bin)
  const child = spawn(files.bin, args, {
    env: { ...process.env, LD_LIBRARY_PATH: libDir, DYLD_LIBRARY_PATH: libDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  proc = child

  return new Promise<number>((resolve, reject) => {
    let done = false
    child.on('error', (e) => {
      if (proc === child) proc = null
      reject(new Error(`Tor başlatılamadı (${e.message})`))
    })
    child.stderr!.resume()
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', async (chunk: string) => {
      if (proc !== child) return
      for (const m of chunk.matchAll(/Bootstrapped (\d+)%(?: \(([\w-]+)\))?/g)) {
        const progress = Number(m[1])
        set({ progress, step: stepFor(m[2] ?? '') })
        if (progress === 100 && !done) {
          done = true
          try {
            const c = await connectControl(cp)
            if (proc !== child) {
              c.close()
              throw new Error('İptal edildi')
            }
            control = c
            socksPort = sp
            set({ status: 'on', step: 'Hazır' })
            refreshCircuit()
            pollTimer = setInterval(refreshCircuit, 10_000)
            resolve(sp)
          } catch (e) {
            reject(e)
          }
        }
      }
    })
    child.on('exit', (code) => {
      if (!done) reject(new Error(`Tor başlatılamadı (çıkış kodu ${code})`))
      if (proc !== child) return // durdurulmuş eski süreç; yenisine dokunma
      proc = null
      control?.close()
      control = null
      socksPort = 0
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
      if (done && info.status !== 'off') set({ status: 'error', error: 'Tor beklenmedik şekilde kapandı', circuit: [] })
    })
  })
}

// Tor hazır olduğunda SOCKS portunu döner; gerekirse indirir ve başlatır.
export function startTor(): Promise<number> {
  if (socksPort && proc) return Promise.resolve(socksPort)
  if (starting && startingRun === run) return starting
  const id = run
  const previous = starting // iptal edilmiş ama hâlâ süren iş (ör. indirme) önce bitsin
  startingRun = id
  const job: Promise<number> = (previous ? previous.then(() => {}, () => {}) : Promise.resolve())
    .then(() => launch(id))
    .catch((e: Error) => {
      if (id === run) {
        set({ status: 'error', error: e.message, progress: 0 })
        proc?.kill()
      }
      throw e
    })
    .finally(() => {
      if (starting === job) starting = null
    })
  starting = job
  return job
}

export function stopTor() {
  run++
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
  control?.close()
  control = null
  proc?.kill()
  proc = null
  socksPort = 0
  set({ status: 'off', progress: 0, step: '', circuit: [], exitIp: '', error: '' })
}

// ---------- Devre, kimlik, çıkış ülkesi ----------

// En son kullanılan devrenin üç sunucusunu (giriş, orta, çıkış) ülkeleriyle bulur.
export async function refreshCircuit() {
  const c = control
  if (!c) return
  try {
    const circuits = (await c.get('circuit-status')).split('\n').filter((l) => / BUILT /.test(l) && /PURPOSE=GENERAL/.test(l))
    const streams = (await c.get('stream-status')).split('\n').filter(Boolean)
    const usedId = streams.length ? streams[streams.length - 1].split(' ')[2] : null
    const line = circuits.find((l) => l.split(' ')[0] === usedId) ?? circuits[circuits.length - 1]
    if (!line) return
    const hops = line.split(' ')[2].split(',').slice(-3)
    const circuit: TorHop[] = []
    for (const hop of hops) {
      const fp = hop.split(/[~=]/)[0].replace('$', '')
      const ns = await c.get(`ns/id/${fp}`).catch(() => '')
      const ip = ns.match(/^r \S+ \S+ \S+ \S+ \S+ (\S+)/m)?.[1] ?? ''
      const country = ip ? (await c.get(`ip-to-country/${ip}`).catch(() => '')).toUpperCase() : ''
      circuit.push({ ip, country: country === '??' ? '' : country })
    }
    set({ circuit, exitIp: circuit[circuit.length - 1]?.ip ?? '' })
  } catch {}
}

export async function newIdentity() {
  if (!control) return
  await control.send('SIGNAL NEWNYM').catch(() => {})
  set({ circuit: [], exitIp: '' })
  setTimeout(refreshCircuit, 1500)
  setTimeout(refreshCircuit, 4000)
}

export async function setExitCountry(code: string) {
  set({ exitCountry: code })
  if (!control) return
  if (code) await control.send(`SETCONF ExitNodes={${code.toLowerCase()}} StrictNodes=1`).catch(() => {})
  else await control.send('RESETCONF ExitNodes StrictNodes').catch(() => {})
  await newIdentity()
}

app.on('will-quit', () => proc?.kill())
