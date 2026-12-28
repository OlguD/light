// Güncellemeler: sürümler GitHub Releases'tan gelir. Dış paket yok.
// İndirilen dosya, sürümle birlikte yayınlanan latest*.yml içindeki SHA-512 özetiyle doğrulanır.
// Windows: kurucu sessizce çalışır ve Light'ı yeniden açar.
// Linux (AppImage): yeni dosya eskisinin yerine geçer. Linux (.deb): paket sistemin kurucusuyla açılır.
// macOS: uygulama imzasız olduğu için kendini değiştiremez; .dmg indirilip açılır.

import { app, net, shell } from 'electron'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const REPO = 'OlguD/light'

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

const newer = (a: string, b: string) => {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}

interface Asset {
  name: string
  browser_download_url: string
}

// Bu sistem için doğru kurulum dosyası
function pickAsset(assets: Asset[]): Asset | undefined {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  if (process.platform === 'darwin') return assets.find((a) => a.name.endsWith(`${arch}.dmg`))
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
  const res = await net.fetch(url)
  if (!res.ok || !res.body) throw new Error(String(res.status))
  const sha = crypto.createHash('sha512')
  const out = fs.createWriteStream(file)
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    sha.update(value)
    if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
  }
  await new Promise<void>((r, j) => out.end((err?: Error | null) => (err ? j(err) : r())))
  if (hash && sha.digest('base64') !== hash) {
    fs.rmSync(file, { force: true })
    throw new Error('Dosya bozuk indi')
  }
}

async function check(manual: boolean) {
  if (info.status === 'downloading' || ready) {
    if (manual && ready) notify(`Light ${info.latest} hazır`, { label: 'Yeniden başlat', run: ready })
    return
  }
  set({ status: 'checking' })
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(String(res.status))
    const release = await res.json()
    const latest = String(release.tag_name ?? '').replace(/^v/, '')
    const asset = pickAsset(release.assets ?? [])
    if (!latest || !newer(latest, app.getVersion()) || !asset) {
      set({ status: 'current', latest })
      if (manual) notify(`Light güncel (${app.getVersion()})`)
      return
    }
    set({ status: 'available', latest })
    const hash = await expectedHash(release.assets, asset.name)

    // macOS ve .deb: kullanıcı kurar; Windows ve AppImage: arka planda indir, yeniden başlatınca kur
    if (process.platform === 'darwin' || (process.platform === 'linux' && !process.env.APPIMAGE)) {
      notify(`Light ${latest} çıktı`, { label: 'İndir ve aç', run: () => manualInstall(asset, hash) })
      return
    }
    set({ status: 'downloading' })
    const file = process.env.APPIMAGE ? process.env.APPIMAGE + '.yeni' : path.join(os.tmpdir(), asset.name)
    await download(asset.browser_download_url, file, hash)
    ready = () => installAndRestart(file)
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
    notify(process.platform === 'darwin' ? 'Kurulum dosyası açılıyor: Light\'ı Uygulamalar klasörüne sürükle' : 'Paket kurucuda açılıyor')
    shell.openPath(file)
  } catch {
    set({ status: 'error' })
    notify('Güncelleme indirilemedi')
  }
}

function installAndRestart(file: string) {
  if (process.platform === 'win32') {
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
  if (!app.isPackaged) return // geliştirme sırasında (npm start) güncelleme yok
  setTimeout(() => check(false), 15_000)
  setInterval(() => check(false), 6 * 60 * 60 * 1000)
}

export function checkForUpdates() {
  if (!app.isPackaged) return notify('Güncellemeler kurulum paketinden açılan Light\'ta çalışır')
  check(true)
}
