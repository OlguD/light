// Güncellemeler: sürümler GitHub Releases'tan gelir.
// Windows ve Linux (AppImage): arka planda iner, "Yeniden başlat" ile kurulur.
// macOS: uygulama imzasız olduğu için kendini değiştiremez; yeni sürüm çıkınca .dmg indirilip açılır.

import { app, net, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'

export const REPO = 'OlguD/light'

type Notify = (text: string, action?: { label: string; run: () => void }) => void

let info: UpdateInfo = { version: app.getVersion(), status: 'idle', latest: '' }
let listener: () => void = () => {}
let notify: Notify = () => {}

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

// ---------- macOS: bildirimli güncelleme ----------

async function checkMac(manual: boolean) {
  set({ status: 'checking' })
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(String(res.status))
    const release = await res.json()
    const latest = String(release.tag_name ?? '').replace(/^v/, '')
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    const asset = (release.assets ?? []).find((a: { name: string }) => a.name.endsWith(`${arch}.dmg`))
    if (!latest || !newer(latest, app.getVersion()) || !asset) {
      set({ status: 'current', latest })
      if (manual) notify(`Light güncel (${app.getVersion()})`)
      return
    }
    set({ status: 'available', latest })
    notify(`Light ${latest} çıktı`, { label: 'İndir ve aç', run: () => downloadDmg(asset.browser_download_url, asset.name) })
  } catch {
    set({ status: 'error' })
    if (manual) notify('Güncellemeler denetlenemedi')
  }
}

async function downloadDmg(url: string, name: string) {
  set({ status: 'downloading' })
  try {
    const res = await net.fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    const file = path.join(app.getPath('downloads'), name)
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
    set({ status: 'downloaded' })
    notify('Kurulum dosyası açılıyor: Light\'ı Uygulamalar klasörüne sürükle')
    shell.openPath(file)
  } catch {
    set({ status: 'error' })
    notify('Güncelleme indirilemedi')
  }
}

// ---------- Windows / Linux: electron-updater ----------

async function setupAuto() {
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }))
  autoUpdater.on('update-not-available', (u) => set({ status: 'current', latest: u.version }))
  autoUpdater.on('update-available', (u) => set({ status: 'downloading', latest: u.version }))
  autoUpdater.on('error', () => set({ status: 'error' }))
  autoUpdater.on('update-downloaded', (u) => {
    set({ status: 'downloaded', latest: u.version })
    notify(`Light ${u.version} hazır`, { label: 'Yeniden başlat', run: () => autoUpdater.quitAndInstall() })
  })
  return (manual: boolean) =>
    autoUpdater.checkForUpdates().then((r) => {
      if (manual && (!r || !r.isUpdateAvailable)) notify(`Light güncel (${app.getVersion()})`)
    }).catch(() => manual && notify('Güncellemeler denetlenemedi'))
}

let check: (manual: boolean) => unknown = () => {}

export async function startUpdates(fn: Notify) {
  notify = fn
  if (!app.isPackaged) return // geliştirme sırasında (npm start) güncelleme yok
  check = process.platform === 'darwin' ? checkMac : await setupAuto()
  setTimeout(() => check(false), 15_000)
  setInterval(() => check(false), 6 * 60 * 60 * 1000)
}

export function checkForUpdates() {
  if (!app.isPackaged) return notify('Güncellemeler kurulum paketinden açılan Light\'ta çalışır')
  check(true)
}
