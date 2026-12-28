// Güncellemeler: sürümler GitHub Releases'tan gelir. Dış paket yok.
// Electron aynı kaldıysa sadece Light'ın kendi kodu (light-app.asar, 1 MB'tan küçük) iner ve boot.ts onu açar;
// Electron değiştiyse sistemin tam paketi iner. İndirilen her şey sürümle yayınlanan SHA-512 özetiyle
// doğrulanır; özeti olmayan dosya kurulmaz.
// Windows: kurucu sessizce çalışır ve Light'ı yeniden açar.
// Linux (AppImage): yeni dosya eskisinin yerine geçer. Linux (.deb): paket sistemin kurucusuyla açılır.
// macOS: .zip indirilir, açılır; Light kapanınca küçük bir betik eski Light.app'in yerine yenisini koyup açar.

import { app, net, shell } from 'electron'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bootFile, bootOk, newer, readBoot, writeBoot } from './bootstate'

export const REPO = 'OlguD/light'

const raw = require('original-fs') as typeof fs // .asar'ı klasör gibi değil, dosya olarak yazar

type Notify = (text: string, action?: { label: string; run: () => void }) => void

let info: UpdateInfo = { version: app.getVersion(), status: 'idle', latest: '' }
let listener: () => void = () => {}
let notify: Notify = () => {}
let ready: (() => void) | null = null // indirildi, yeniden başlatınca kurulacak

export const updateState = () => info
export function onUpdateChange(fn: () => void) {
  listener = fn
}

function set(patch: Partial<UpdateInfo>) {
  info = { ...info, ...patch }
  listener()
}

interface Asset {
  name: string
  browser_download_url: string
}

// Bu sistem için doğru kurulum dosyası
function pickAsset(assets: Asset[]): Asset | undefined {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  if (process.platform === 'darwin') return assets.find((a) => a.name.endsWith(`mac-${arch}.zip`))
  if (process.platform === 'win32') return assets.find((a) => /Setup.*\.exe$/.test(a.name))
  if (process.env.APPIMAGE) return assets.find((a) => a.name.endsWith('.AppImage'))
  return assets.find((a) => a.name.endsWith('.deb'))
}

// latest.yml / latest-linux.yml / latest-mac.yml içinden dosyanın SHA-512 özeti
async function expectedHash(assets: Asset[], name: string): Promise<string | null> {
  for (const yml of assets.filter((a) => /^latest.*\.yml$/.test(a.name))) {
    try {
      const text = await (await net.fetch(yml.browser_download_url)).text()
      // "- url: Light-Setup-x64.exe\n    sha512: ...." biçimi
      const block = text.split(/\n\s*-\s+url:\s*/).find((b) => b.trim().startsWith(name))
      const hash = block?.match(/sha512:\s*([A-Za-z0-9+/=]+)/)?.[1]
      if (hash) return hash
    } catch {}
  }
  return null
}

async function download(url: string, file: string, hash: string | null) {
  if (!hash) throw new Error('Doğrulama özeti yok')
  const res = await net.fetch(url)
  if (!res.ok || !res.body) throw new Error(String(res.status))
  const sha = crypto.createHash('sha512')
  const out = raw.createWriteStream(file)
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    sha.update(value)
    if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
  }
  await new Promise<void>((r, j) => out.end((err?: Error | null) => (err ? j(err) : r())))
  if (sha.digest('base64') !== hash) {
    raw.rmSync(file, { force: true })
    throw new Error('Dosya bozuk indi')
  }
}

// Küçük güncelleme: sadece app.asar. Uygun değilse ya da inmezse false döner, tam paket denenir.
async function smallUpdate(assets: Asset[], latest: string): Promise<boolean> {
  const asset = assets.find((a) => a.name === 'light-app.asar')
  const json = assets.find((a) => a.name === 'light-app.json')
  if (!asset || !json || readBoot()?.bad === latest) return false
  try {
    const meta = await (await net.fetch(json.browser_download_url)).json()
    if (meta.version !== latest || meta.electron !== process.versions.electron || typeof meta.sha512 !== 'string') return false
    set({ status: 'downloading' })
    const name = `light-${latest.replace(/[^\w.-]/g, '')}.asar`
    fs.mkdirSync(path.dirname(bootFile(name)), { recursive: true })
    await download(asset.browser_download_url, bootFile(name) + '.yeni', meta.sha512)
    raw.renameSync(bootFile(name) + '.yeni', bootFile(name))
    writeBoot({ version: latest, electron: meta.electron, file: name, sha512: meta.sha512, tries: 0 })
    return true
  } catch {
    return false
  }
}

function restart() {
  app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined)
  app.quit()
}

async function check(manual: boolean) {
  if (info.status === 'downloading' || ready) {
    if (manual && ready) ready() // ikinci basış: kur ve yeniden aç
    return
  }
  set({ status: 'checking' })
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(String(res.status))
    const release = await res.json()
    const latest = String(release.tag_name ?? '').replace(/^v/, '')
    const asset = pickAsset(release.assets ?? [])
    if (!latest || !newer(latest, app.getVersion())) {
      set({ status: 'current', latest })
      if (manual) notify(`Light güncel (${app.getVersion()})`)
      return
    }
    set({ status: 'available', latest })
    if (await smallUpdate(release.assets ?? [], latest)) {
      ready = restart
      set({ status: 'downloaded' })
      notify(`Light ${latest} hazır`, { label: 'Yeniden başlat', run: ready })
      return
    }
    // Sürüm yeni çıktı, bu sistemin paketi daha yüklenmedi: sonraki denetimde bakılır
    if (!asset) {
      set({ status: 'current' })
      if (manual) notify(`Light ${latest} hazırlanıyor, biraz sonra tekrar dene`)
      return
    }
    const hash = await expectedHash(release.assets, asset.name)

    // .deb: kullanıcı kurar; diğerleri: arka planda indir, yeniden başlatınca kur
    if (process.platform === 'darwin' && !macBundle()) {
      notify(`Light ${latest} çıktı. Kendini güncelleyebilmesi için Light'ı Uygulamalar klasörüne taşı`)
      set({ status: 'error' })
      return
    }
    if (process.platform === 'linux' && !process.env.APPIMAGE) {
      notify(`Light ${latest} çıktı`, { label: 'İndir ve aç', run: () => manualInstall(asset, hash) })
      return
    }
    set({ status: 'downloading' })
    const file = process.env.APPIMAGE ? process.env.APPIMAGE + '.yeni' : path.join(os.tmpdir(), asset.name)
    await download(asset.browser_download_url, file, hash)
    const ready_ = process.platform === 'darwin' ? await unpackMac(file) : file
    ready = () => installAndRestart(ready_)
    set({ status: 'downloaded' })
    notify(`Light ${latest} hazır`, { label: 'Yeniden başlat', run: ready })
  } catch {
    set({ status: 'error' })
    if (manual) notify('Güncellemeler denetlenemedi')
  }
}

async function manualInstall(asset: Asset, hash: string | null) {
  set({ status: 'downloading' })
  try {
    const file = path.join(app.getPath('downloads'), asset.name)
    await download(asset.browser_download_url, file, hash)
    set({ status: 'downloaded' })
    notify('Paket kurucuda açılıyor')
    shell.openPath(file)
  } catch {
    set({ status: 'error' })
    notify('Güncelleme indirilemedi')
  }
}

// Çalışan Light.app; DMG'den ya da yazılamayan bir yerden açıldıysa null
function macBundle(): string | null {
  const bundle = path.resolve(app.getPath('exe'), '../../..')
  if (!bundle.endsWith('.app') || bundle.startsWith('/Volumes/')) return null
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK)
    return bundle
  } catch {
    return null
  }
}

// .zip'i ditto ile aç (sembolik bağlar ve izinler korunur), içindeki Light.app'i döndür
async function unpackMac(zip: string): Promise<string> {
  const dir = path.join(os.tmpdir(), 'light-guncelleme')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir)
  await new Promise<void>((res, rej) =>
    spawn('/usr/bin/ditto', ['-x', '-k', zip, dir]).on('exit', (c) => (c === 0 ? res() : rej(new Error('ditto ' + c)))),
  )
  fs.rmSync(zip, { force: true })
  const appDir = fs.readdirSync(dir).find((n) => n.endsWith('.app'))
  if (!appDir) throw new Error('Paket içinde uygulama yok')
  return path.join(dir, appDir)
}

// Light kapanınca eskisini kenara al, yenisini koy, aç; bir şey ters giderse eskisini geri koy
function swapMacBundle(newApp: string) {
  const bundle = macBundle()!
  const old = bundle + '.eski'
  const script = `
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done
rm -rf "\${OLD:?}"
if mv "$APP" "$OLD" && mv "$NEW" "$APP"; then
  rm -rf "\${OLD:?}"
  xattr -dr com.apple.quarantine "$APP" 2>/dev/null
else
  [ -d "$APP" ] || mv "$OLD" "$APP"
fi
open "$APP"
`
  spawn('/bin/sh', ['-c', script], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, APP: bundle, OLD: old, NEW: newApp },
  }).unref()
}

function installAndRestart(file: string) {
  if (process.platform === 'darwin') {
    swapMacBundle(file)
  } else if (process.platform === 'win32') {
    // Tek tıkla kurulan NSIS kurucusu: sessiz kurar, bitince Light'ı açar
    spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.env.APPIMAGE) {
    const target = process.env.APPIMAGE
    fs.chmodSync(file, 0o755)
    fs.renameSync(file, target) // çalışan dosyanın yerine geçmek Linux'ta güvenli
    spawn(target, [], { detached: true, stdio: 'ignore' }).unref()
  }
  app.quit()
}

export function startUpdates(fn: Notify) {
  notify = fn
  bootOk()
  if (!app.isPackaged) return // geliştirme sırasında (npm start) güncelleme yok
  setTimeout(() => check(false), 15_000)
  setInterval(() => check(false), 6 * 60 * 60 * 1000)
}

export function checkForUpdates() {
  if (!app.isPackaged) return notify('Güncellemeler kurulum paketinden açılan Light\'ta çalışır')
  check(true)
}
