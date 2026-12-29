// Giriş noktası: oturumları, eklentileri, Kalkan'ı, menüyü ve pencereleri bağlar.

import { app, clipboard, dialog, ipcMain, IpcMainEvent, IpcMainInvokeEvent, screen, Session, shell } from 'electron'
import { pathToFileURL } from 'node:url'
import { removeBookmark, searchBookmarks, toggleBookmark } from './bookmarks'
import { findBrowsers, importFrom } from './importer'
import {
  accountsFor,
  compare,
  copyPassword,
  credentialFor,
  exportCsv,
  importCsv,
  listLogins,
  originOf,
  removeLogin,
  revealPassword,
  saveLogin,
  vaultAvailable,
} from './passwords'
import { enableKalkan, onBlockedChange, setKalkanEnabled, startKalkan, toggleKalkanForSite } from './adblock'
import { mediaOf, onMediaChange, readPage, sourceOf, visibleVideo, watchMedia } from './media'
import { forgetPreviews, previewUrls, registerPreviewScheme, servePreviews } from './preview'
import { onVideoToolChange, prepareVideoTool, removeVideoTool, videoDetails, youtubeVideo } from './ytdlp'
import { flushHistory, suggest } from './history'
import { buildMenu } from './menu'
import { addDownload, addMedia, addVideo, clearFinished, downloadAction, downloadList, handleWillDownload, openDownloadsFolder, overallProgress, pump, restartVideos, setDefaultSession, startDownloads } from './downloads'
import { pageInfo, pageMedia, pageSummary, readStore, StoreKind, toggleInspect, writeStore } from './design'
import { loadSession, saveSession, SavedWindow } from './restore'
import { applyTorLevel, createIncognitoSession, createTorSession, normalSession, wipeSession } from './sessions'
import { getSettings, Layout, saveSettings } from './settings'
import { flushStats, resetStats, summary } from './stats'
import { setFocusSites, startFocus, startFocusTimer, stopFocus } from './focus'
import { NEW_TAB, newTabData, saveNewTabPrefs, setPhoto } from './newtab'
import { resetDefaultBrowserCache, Win } from './tabs'
import { checkForUpdates, onUpdateChange, startUpdates } from './updater'
import { newIdentity, onTorChange, setExitCountry, startTor, stopTor } from './tor'
import { checkVpn, forgetVpnSession, onVpnChange, registerVpnSession, setVpn, startVpn, vpnState } from './vpn'

const windows: Win[] = []
let started = false // pencereler açılmaya hazır
let restoring = true // açılışta oturum geri gelene kadar kaydetme
let quitting = false
registerPreviewScheme()

function focused(): Win | undefined {
  return windows.find((w) => w.window.isFocused()) ?? windows[windows.length - 1]
}

const normalWindows = () => windows.filter((w) => !w.incognito)
const persist = () => {
  if (!restoring && normalWindows().length) saveSession(() => normalWindows().map((w) => w.snapshot()))
}

const torWindows = () => windows.filter((w) => w.tor)

// Tor penceresinin oturumunu tor sürecinin SOCKS portuna bağlar.
async function connectTor(win: Win) {
  try {
    const port = await startTor()
    if (win.window.isDestroyed()) return
    await win.ses.setProxy({ mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${port}` })
    await win.ses.closeAllConnections()
    win.torConnected()
  } catch {}
}

// İndirmeler Light'ın kendi yöneticisinden geçer (src/downloads.ts); gizli pencereninkiler diske kaydedilmez.
const watched = new WeakSet<Session>()
function watchDownloads(ses: Session, persist: boolean) {
  if (watched.has(ses)) return
  watched.add(ses)
  watchMedia(ses)
  ses.on('will-download', (e, item, wc) => {
    handleWillDownload(ses, e, item, persist, wc?.getURL())
    // İlk indirmede panel kendiliğinden açılsın; sonra araç çubuğundaki düğmeden izlenir
    const win = windows.find((w) => wc && w.owns(wc.id)) ?? focused()
    win?.command({ type: 'downloads', auto: true })
  })
}

// Kayıtlı pencere artık bağlı olmayan bir ekrandaysa görünür bir yerde açılsın.
function visibleBounds(b?: Electron.Rectangle) {
  if (!b) return undefined
  const a = screen.getDisplayMatching(b).workArea
  const seen = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) > 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 40
  return seen ? b : ({ width: b.width, height: b.height } as Electron.Rectangle)
}

function createWindow(opts: { incognito?: boolean; tor?: boolean; url?: string; saved?: SavedWindow } = {}): Win {
  const tor = opts.tor ?? false
  const incognito = tor || (opts.incognito ?? false)
  const ses = tor ? createTorSession() : incognito ? createIncognitoSession() : normalSession()
  watchDownloads(ses, !incognito)
  if (incognito) enableKalkan(ses, true)
  if (incognito && !tor) registerVpnSession(ses)
  const win = new Win(ses, incognito, incognito ? undefined : persist, visibleBounds(opts.saved?.bounds), tor)
  if (tor) connectTor(win)
  windows.push(win)

  win.window.on('close', () => {
    // Son normal pencere kapanıyorsa oturumu olduğu gibi bırak (bir dahaki açılışta geri gelsin).
    if (!quitting && !incognito && normalWindows().length === 1) {
      saveSession(() => [win.snapshot()], true)
      restoring = true
    }
  })
  win.window.on('closed', () => {
    windows.splice(windows.indexOf(win), 1)
    if (incognito) {
      forgetVpnSession(ses)
      forgetPreviews(ses)
      wipeSession(ses)
    }
    if (tor && torWindows().length === 0) stopTor() // son Tor penceresi kapandı
    else if (!quitting && normalWindows().length) restoring = false
  })

  if (opts.saved) win.restore(opts.saved)
  else {
    win.createTab(opts.url)
    if (!incognito) restoring = false
  }
  return win
}

// Son oturumu geri getirir; kayıt yoksa boş pencere açar.
function openSaved(): Win {
  const saved = loadSession()
  restoring = true
  const opened = saved.map((s) => createWindow({ saved: s }))
  restoring = false
  return opened[0] ?? createWindow()
}

function setLayout(layout?: Layout) {
  const next = layout ?? (getSettings().layout === 'top' ? 'side' : 'top')
  saveSettings({ layout: next })
  windows.forEach((w) => w.setLayout(next))
}

function changeVpn(patch: Parameters<typeof setVpn>[0]) {
  const done = setVpn(patch)
  restartVideos()
  return done
}

function runTool(w: Win, name: ToolName, arg?: string | number) {
  switch (name) {
    case 'env': return w.switchEnv(Number(arg))
    case 'clear-site': return w.clearSite()
    case 'inspect': {
      const wc = w.activeContents
      if (!wc || !/^(https?|file):/.test(wc.getURL())) return w.toast('İncele sadece web sayfalarında çalışır')
      return toggleInspect(wc).catch(() => w.toast('Bu sayfa incelenemiyor'))
    }
    case 'device': return w.setDevice(arg as DeviceMode)
    case 'split': return w.toggleSplit()
    case 'shot-visible': return w.screenshot(false)
    case 'shot-full': return w.screenshot(true)
    case 'tab-preview':
      saveSettings({ tabPreview: arg === 'on' })
      return windows.forEach((x) => x.sendState())
    case 'focus-start': return startFocus(Number(arg))
    case 'focus-stop': return stopFocus()
    case 'devtools': return w.toggleDevTools()
    case 'source': return w.viewSource()
    case 'incognito': return createWindow({ incognito: true })
    case 'layout': return setLayout(arg === 'top' || arg === 'side' ? arg : undefined)
    case 'reopen': return w.reopenClosed()
    case 'dev-mode':
      saveSettings({ devMode: arg === 'on' })
      return windows.forEach((x) => x.sendState())
    case 'dl-set': {
      const [key, value] = String(arg).split(':')
      const d = { ...getSettings().downloads }
      const n = Number(value)
      if (key === 'parallel' && n >= 1 && n <= 10) d.parallel = n
      if (key === 'connections' && n >= 1 && n <= 6) d.connections = n
      if (key === 'limit' && n >= 0) d.limit = n
      if (key === 'sort') d.sort = value === 'on'
      saveSettings({ downloads: d })
      pump()
      return windows.forEach((x) => x.sendState())
    }
    case 'video-tool': {
      const on = arg === 'on'
      if (on && w.tor) return
      saveSettings({ downloads: { ...getSettings().downloads, video: on } })
      if (on) prepareVideoTool(w.ses).catch(() => {})
      else {
        removeVideoTool()
        restartVideos()
      }
      return windows.forEach((x) => x.sendState())
    }
    case 'sleep':
      saveSettings({ sleepMinutes: Number(arg) })
      return windows.forEach((x) => x.sendState())
    case 'kalkan-power':
      setKalkanEnabled(arg === 'on')
      windows.forEach((x) => x.sendState())
      return w.activeContents?.reload()
    case 'vpn-power': return changeVpn({ enabled: arg === 'on' })
    case 'vpn-provider': return changeVpn({ provider: arg === 'custom' ? 'custom' : 'warp' })
    case 'vpn-custom': return changeVpn({ custom: String(arg ?? '') })
    case 'vpn-check': return checkVpn()
    case 'tor-window': return createWindow({ tor: true })
    case 'tor-level': {
      const level = arg === 'safer' || arg === 'safest' ? arg : 'standard'
      saveSettings({ torLevel: level })
      // Açık Tor sekmelerine hemen uygula ve yenile
      for (const tw of torWindows()) {
        tw.sendState()
        for (const wc of tw.allContents()) applyTorLevel(wc, wc.getURL()).then(() => /^https?:/.test(wc.getURL()) && wc.reload())
      }
      return
    }
    case 'tor-retry': return torWindows().forEach(connectTor)
    case 'tor-newnym':
      if (!w.tor) return
      // Yeni kimlik: yeni devre + bu penceredeki tüm çerezler ve depolama silinir
      return newIdentity().then(async () => {
        await w.ses.clearStorageData()
        await w.ses.clearCache()
        await w.ses.clearAuthCache()
        await w.ses.closeAllConnections()
        w.activeContents?.reload()
        w.toast('Yeni kimlik: yeni devre kuruldu, çerezler silindi')
      })
    case 'tor-exit':
      return setExitCountry(String(arg ?? '')).then(async () => {
        await w.ses.closeAllConnections()
        w.activeContents?.reload()
      })
    case 'bookmark': {
      const wc = w.activeContents
      if (!wc || w.tor) return
      const added = toggleBookmark(wc.getURL(), wc.getTitle())
      w.toast(added ? 'Yer imlerine eklendi' : 'Yer iminden çıkarıldı')
      return windows.forEach((x) => x.sendState())
    }
    case 'customize': return (w.incognito ? normalWindows().at(-1) ?? openSaved() : w).customizeNewTab()
    case 'print':
      return w.activeContents?.print()
    case 'default-browser':
      return makeDefaultBrowser(w)
    case 'update':
      return checkForUpdates()
    case 'kalkan-site': {
      const wc = w.activeContents
      if (!wc) return
      toggleKalkanForSite(wc.getURL())
      return wc.reload()
    }
  }
}

// Arayüzden gelen mesajlar: hangi pencereden geldiyse o pencereye uygulanır.
const winOf = (e: IpcMainEvent | IpcMainInvokeEvent) => windows.find((w) => w.window.webContents === e.sender)
function fromUI(fn: (win: Win, ...args: any[]) => void) {
  return (e: IpcMainEvent, ...args: any[]) => {
    const win = winOf(e)
    if (win) fn(win, ...args)
  }
}

ipcMain.on('tab:new', fromUI((w, url?: string) => w.createTab(url)))
ipcMain.on('tab:close', fromUI((w, id: number) => w.closeTab(id)))
ipcMain.on('tab:select', fromUI((w, id: number) => w.selectTab(id)))
ipcMain.on('tab:menu', fromUI((w, id: number) => w.tabMenu(id)))
ipcMain.on('tab:preview', fromUI((w, id: number, a: Rect) => {
  const n = [a?.x, a?.y, a?.width, a?.height].map(Number)
  if (n.every(Number.isFinite)) w.previewTab(id, { x: n[0], y: n[1], width: n[2], height: n[3] })
}))
ipcMain.on('tab:preview-hide', fromUI((w) => w.hidePreview()))
ipcMain.on('focus:sites', fromUI((_w, sites: unknown) => setFocusSites(sites)))
ipcMain.handle('shot:read', (e) => winOf(e)?.readShot() ?? null)
ipcMain.handle('shot:save', (e, id: string, data: Uint8Array) => winOf(e)?.saveShot(id, data) ?? false)
ipcMain.on('tab:pin', fromUI((w, id: number) => w.togglePin(id)))
ipcMain.on('tab:sleep', fromUI((w, id: number) => w.sleepTab(id)))
ipcMain.on('navigate', fromUI((w, input: string) => w.navigate(input)))
ipcMain.on('nav', fromUI((w, action: string) => {
  const wc = w.activeContents
  if (!wc) return
  if (action === 'back') wc.navigationHistory.goBack()
  if (action === 'forward') wc.navigationHistory.goForward()
  if (action === 'reload') wc.reload()
  if (action === 'stop') wc.stop()
}))
ipcMain.on('find', fromUI((w, text: string, forward: boolean, next: boolean) => w.find(text, forward, next)))
ipcMain.on('find:stop', fromUI((w) => w.stopFind()))
ipcMain.handle('overlay:open', (e, sharp: boolean) => winOf(e)?.openOverlay(!!sharp) ?? [])
ipcMain.on('overlay:show', fromUI((w) => w.showOverlay()))
ipcMain.on('overlay:close', fromUI((w) => w.closeOverlay()))
ipcMain.on('tool', fromUI((w, name: ToolName, arg?: string | number) => runTool(w, name, arg)))
ipcMain.handle('design:summary', async (e) => {
  const w = winOf(e)
  const wc = w?.activeContents
  const data = wc && /^(https?|file):/.test(wc.getURL()) ? await pageSummary(wc) : null
  if (!w || !data) return null
  const views = previewUrls(w.ses, data.url, data.images.map((i) => i.src))
  return { ...data, images: data.images.map((im, i) => ({ ...im, view: views[i] })) }
})
// Sayfadaki resim ve videolar: taranan öğeler + ağdan yakalanan medya dosyaları
ipcMain.handle('gallery:get', async (e): Promise<GalleryData | null> => {
  const w = winOf(e)
  const wc = w?.activeContents
  let page: MediaInfo[] = []
  const [data] = wc && !w!.isCovered && /^(https?|file):/.test(wc.getURL()) ? await Promise.all([pageMedia(wc), readPage(wc, w!.ses).then((r) => (page = r.list))]) : [null]
  if (!w || !wc || !data || wc.isDestroyed()) return null
  // Yayınlar (HLS, DASH) galeride oynatılamaz; onlar indirme panelinde
  const playable = page.filter((m) => sourceOf(wc.id, m.url)?.details.options[0].parts.every((p) => p.type === 'mp4'))
  const media = page.length ? playable : mediaOf(wc.id).filter((m) => !m.stream)
  // Parça parça gelen video zaten yakalandıysa sayfadaki adressiz hâli ikinci kez listelenmez
  const joined = playable.some((m) => m.poster?.startsWith('data:') || !sourceOf(wc.id, m.url)?.details.options[0].plain)
  const found = data.items.filter((i) => i.src || (i.kind === 'video' && !joined))
  for (const m of media) {
    if (found.some((i) => i.src === m.url)) continue
    found.unshift({ kind: /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus)$/i.test(m.name) ? 'audio' : 'video', src: m.url, w: 0, h: 0, text: m.name, poster: '' })
  }
  const views = previewUrls(w.ses, data.url, found.flatMap((i) => [i.src, i.poster]))
  return {
    host: data.host || data.url,
    items: found.map((i, k) => ({ kind: i.kind, src: i.src, w: i.w, h: i.h, name: media.find((m) => m.url === i.src)?.name || mediaName(i.src) || i.text, view: views[k * 2], poster: views[k * 2 + 1] })),
  }
})
function mediaName(src: string) {
  if (!/^https?:/.test(src)) return ''
  try {
    return decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '')
  } catch {
    return ''
  }
}
// Sayfada yakalanan dosya: düz dosya olduğu gibi, diğerleri en iyi kalitesiyle iner
function getMedia(w: Win, url: string, fromPage: boolean) {
  const wc = w.activeContents
  const page = fromPage ? (wc?.getURL() ?? '') : ''
  const s = fromPage && wc ? sourceOf(wc.id, url) : undefined
  const o = s?.details.options.find((x) => !x.note) ?? s?.details.options[0]
  if (s && o && !o.plain) return addMedia(w.ses, url, !w.incognito, page, s.info.name.replace(/\.\w{2,4}$/, ''), o.size, o.audio, { parts: o.parts })
  addDownload(w.ses, url, !w.incognito, page, s?.info.name ?? (fromPage && wc ? mediaOf(wc.id).find((x) => x.url === url)?.name : undefined))
}
ipcMain.handle('media:page', async (e): Promise<PageVideos | null> => {
  const w = winOf(e)
  const wc = w?.activeContents
  if (!w || !wc || w.isCovered || youtubeVideo(wc.getURL())) return null
  const r = await readPage(wc, w.ses)
  const views = previewUrls(w.ses, r.page || 'about:blank', r.list.map((m) => m.poster ?? ''))
  return { ...r, tool: w.tor ? '' : r.tool, list: r.list.map((m, i) => ({ ...m, poster: views[i] })) }
})
ipcMain.on('gallery:download', fromUI((w, urls: unknown) => {
  const wc = w.activeContents
  for (const url of (Array.isArray(urls) ? urls : []).map(String).slice(0, 400)) {
    if (/^https?:\/\//i.test(url) && URL.canParse(url)) getMedia(w, url, true)
    else if (/^data:image\//i.test(url)) wc?.downloadURL(url)
  }
}))
// Panelde seçilen video: YouTube sayfası, sayfada yakalanan video ya da aracın tanıyacağı sayfa
async function videoOf(w: Win, id: string) {
  const wc = w.activeContents
  const s = wc && sourceOf(wc.id, id)
  if (s) return { title: s.info.name.replace(/\.\w{2,4}$/, ''), duration: s.details.duration, thumb: s.info.poster ?? '', youtube: '', options: [], media: s.details.options }
  const url = youtubeVideo(id)
  const page = wc?.getURL().split('#')[0]
  if (w.tor || !getSettings().downloads.video || (!url && (id !== page || !/^https?:/.test(id)))) throw new Error('Bu sayfadaki video indirilemez')
  const d = await videoDetails(w.ses, url || id)
  return { ...d, thumb: url ? `https://i.ytimg.com/vi/${url.slice(-11)}/mqdefault.jpg` : d.thumb, youtube: url }
}
ipcMain.handle('video:details', async (e, id: string) => {
  const w = winOf(e)
  if (!w) return { error: 'Bu sayfadaki video indirilemez' }
  try {
    const d = await videoOf(w, String(id))
    const page = d.youtube || w.activeContents?.getURL() || 'about:blank'
    const options = [...d.options, ...d.media].map(({ id, label, size, audio, note }) => ({ id, label, size, audio, note }))
    return { title: d.title, duration: d.duration, thumb: previewUrls(w.ses, page, [d.thumb])[0], options }
  } catch (err) {
    return { error: (err as Error).message }
  }
})
// Kesitin varsayılan başlangıcı: videoyu nerede bıraktıysan orası
ipcMain.handle('video:time', async (e) => {
  const wc = winOf(e)?.activeContents
  return (wc && (await visibleVideo(wc).catch(() => null))?.time) || 0
})
ipcMain.on('video:get', fromUI((w, id: string, option: string, cut?: { start: number; end: number }) => {
  const page = w.activeContents?.getURL() ?? ''
  videoOf(w, String(id)).then((d) => {
    let clip: { start: number; end: number } | undefined
    if (cut) {
      clip = { start: Math.max(0, Number(cut.start)), end: Math.min(d.duration, Number(cut.end)) }
      if (!(clip.end - clip.start >= 0.5)) return w.toast('Kesitin bitişi başlangıcından sonra olmalı')
    }
    const size = (n: number) => (clip ? Math.round((n * (clip.end - clip.start)) / d.duration) : n)
    const o = d.options.find((x) => x.id === option)
    if (o) return addVideo(w.ses, d.youtube, !w.incognito, d.title, size(o.size), { formats: o.formats, audio: o.audio, clip })
    const m = d.media.find((x) => x.id === option)
    if (!m) return
    if (m.plain && !clip) return addDownload(w.ses, m.id, !w.incognito, page, sourceOf(w.activeContents?.id ?? -1, m.id)?.info.name)
    addMedia(w.ses, String(id), !w.incognito, page, d.title, size(m.size), m.audio, { parts: m.parts, clip })
  }).catch((err) => w.toast((err as Error).message))
}))
ipcMain.handle('store:read', (e, kind: StoreKind) => {
  const wc = winOf(e)?.activeContents
  return wc ? readStore(wc, kind) : null
})
ipcMain.handle('store:write', (e, kind: StoreKind, action: 'set' | 'remove' | 'clear', key?: string, value?: string) => {
  const wc = winOf(e)?.activeContents
  return wc ? writeStore(wc, kind, action, String(key ?? ''), String(value ?? '')).catch(() => {}) : undefined
})
ipcMain.handle('info:get', (e) => {
  const wc = winOf(e)?.activeContents
  return wc ? pageInfo(wc) : null
})
ipcMain.handle('design:capture', (e) => winOf(e)?.captureActive() ?? null)
ipcMain.on('design:download', fromUI((w, url: string) => w.activeContents?.downloadURL(String(url))))
// Engelleme özeti (Ayarlar ve Kalkan paneli); gizli pencerede normal gezinmenin izi gösterilmez
ipcMain.handle('stats:days', (e) => (winOf(e)?.incognito === false ? summary().days.slice(-14).map((d) => ({ day: d.day, n: d.n })) : null))
ipcMain.handle('dl:list', () => downloadList())
ipcMain.on('dl:action', (_e, id: number, action: Parameters<typeof downloadAction>[1]) => downloadAction(Number(id), action))
ipcMain.on('dl:add', fromUI((w, urls: unknown, fromPage: boolean) => {
  const caught = new Set(mediaOf(w.activeContents?.id ?? -1).map((m) => m.url))
  for (const url of (Array.isArray(urls) ? urls : []).map(String).slice(0, 200)) {
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) continue
    getMedia(w, url, fromPage && caught.has(url))
  }
}))
ipcMain.on('dl:clear', () => clearFinished())
ipcMain.on('dl:folder', () => openDownloadsFolder())
ipcMain.on('clip:write', (_e, text: string) => clipboard.writeText(String(text)))
ipcMain.on('toast:action', fromUI((w, id: string) => w.runToastAction(id)))
ipcMain.handle('history:suggest', (e, text: string) => (winOf(e)?.incognito ? [] : suggest(text)))
ipcMain.handle('env:get', () => getSettings().environments)

// ---------- Yeni sekme sayfası ----------
// Sadece normal penceredeki yeni sekme sayfası sorabilir; web siteleri bu kanala erişemez.
const newTabWindow = (e: IpcMainInvokeEvent) => {
  const w = pageWindow(e)
  const page = e.senderFrame?.url.split(/[?#]/)[0]
  return w && !w.incognito && page === NEW_TAB ? w : null
}
const refreshNewTabs = (except?: number) => windows.forEach((w) => w.refreshNewTabs(except))

ipcMain.handle('newtab:load', (e) => (newTabWindow(e) ? newTabData() : null))
ipcMain.handle('newtab:save', (e, prefs) => {
  if (!newTabWindow(e) || !prefs || typeof prefs !== 'object') return null
  saveNewTabPrefs(prefs)
  refreshNewTabs(e.sender.id)
  return newTabData()
})
ipcMain.handle('newtab:photo', async (e) => {
  const w = newTabWindow(e)
  if (!w) return null
  const r = await dialog.showOpenDialog(w.window, { title: 'Arka plan fotoğrafı', filters: [{ name: 'Fotoğraf', extensions: ['jpg', 'jpeg', 'png', 'heic', 'webp', 'avif'] }], properties: ['openFile'] })
  if (r.canceled || !r.filePaths[0]) return null
  try {
    if (!setPhoto(r.filePaths[0])) throw new Error('biçim')
  } catch {
    w.toast('Bu fotoğraf açılamadı. JPG ya da PNG dene.')
    return null
  }
  refreshNewTabs(e.sender.id)
  return newTabData()
})
ipcMain.handle('newtab:reset-stats', async (e) => {
  const w = newTabWindow(e)
  if (!w) return null
  const r = await dialog.showMessageBox(w.window, {
    type: 'warning',
    buttons: ['Vazgeç', 'Sıfırla'],
    defaultId: 0,
    cancelId: 0,
    message: 'İstatistikler sıfırlansın mı?',
    detail: 'Bütün sayılar ve listeler silinir. Bu geri alınamaz.',
  })
  if (r.response !== 1) return null
  resetStats()
  refreshNewTabs(e.sender.id)
  return newTabData()
})

// ---------- Yer imleri ----------
ipcMain.handle('bookmarks:search', (e, text: string) => (winOf(e)?.tor ? [] : searchBookmarks(text)))
ipcMain.on('bookmarks:remove', (e, url: string) => {
  if (!winOf(e)) return
  removeBookmark(url)
  windows.forEach((w) => w.sendState())
})

// ---------- Şifreler ----------
// Sayfa betiğinden: istek hangi çerçeveden geldiyse o sitenin kayıtları
const frameOrigin = (e: IpcMainEvent | IpcMainInvokeEvent) => (e.senderFrame ? originOf(e.senderFrame.url) : '')
const pageWindow = (e: IpcMainEvent | IpcMainInvokeEvent) => windows.find((w) => w.owns(e.sender.id))

ipcMain.handle('pw:accounts', (e) => {
  const w = pageWindow(e)
  if (!w || w.tor || !vaultAvailable()) return []
  return accountsFor(frameOrigin(e))
})
ipcMain.handle('pw:fill', (e, id: string) => {
  const w = pageWindow(e)
  if (!w || w.tor) return null
  return credentialFor(id, frameOrigin(e))
})
ipcMain.on('pw:offer', (e, data: { username: string; password: string }) => {
  const w = pageWindow(e)
  const origin = frameOrigin(e)
  if (!w || w.incognito || !origin || !vaultAvailable() || typeof data?.password !== 'string') return
  const kind = compare(origin, data.username, data.password)
  if (kind === 'same') return
  const host = origin.replace(/^https?:\/\//, '')
  w.toast(
    kind === 'new' ? `${host} için şifre kaydedilsin mi?` : `${host} için şifre güncellensin mi?`,
    { label: kind === 'new' ? 'Kaydet' : 'Güncelle', run: () => saveLogin(origin, data.username, data.password) },
    12_000,
  )
})

// Şifreler paneli (sadece arayüz penceresinden)
ipcMain.handle('pw:list', (e) => (winOf(e) ? { available: vaultAvailable(), items: listLogins() } : null))
ipcMain.handle('pw:action', async (e, action: string, id?: string) => {
  const w = winOf(e)
  if (!w) return null
  if (action === 'reveal' && id) return revealPassword(id)
  if (action === 'copy' && id) return copyPassword(id)
  if (action === 'remove' && id) return removeLogin(id), true
  if (action === 'import') {
    const r = await dialog.showOpenDialog(w.window, { title: 'Şifre dosyasını seç (CSV)', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    try {
      const n = importCsv(r.filePaths[0])
      w.toast(`${n} şifre aktarıldı. CSV dosyası düz metindir; işin bitince silmeni öneririm.`, undefined, 9000)
      return true
    } catch (err) {
      w.toast((err as Error).message)
      return false
    }
  }
  if (action === 'export') {
    const ok = await dialog.showMessageBox(w.window, {
      type: 'warning',
      buttons: ['Vazgeç', 'Dışa aktar'],
      defaultId: 0,
      cancelId: 0,
      message: 'Şifreler şifresiz bir CSV dosyasına yazılacak',
      detail: 'Dosyaya erişen herkes şifrelerini görebilir. Başka bir şifre yöneticisine aktardıktan sonra dosyayı sil.',
    })
    if (ok.response !== 1) return null
    const r = await dialog.showSaveDialog(w.window, { defaultPath: 'light-sifreler.csv' })
    if (r.canceled || !r.filePath) return null
    exportCsv(r.filePath)
    return true
  }
  return null
})

// ---------- Başka tarayıcıdan aktarma ----------
ipcMain.handle('import:sources', () => findBrowsers().map((b) => b.name))
ipcMain.handle('import:run', (e, name: string) => {
  if (!winOf(e)) return null
  const profile = findBrowsers().find((b) => b.name === name)
  return profile ? importFrom(profile) : null
})
ipcMain.on('env:save', (e, groups: EnvGroupData[]) => {
  if (!winOf(e)) return
  saveSettings({ environments: groups })
  windows.forEach((w) => w.sendState())
})

// Kalkan bir şey engelleyince sayaç güncellensin (pencere başına en fazla 4 kez/sn).
const pending = new Set<Win>()
const refreshSoon = (wcId: number) => {
  const win = windows.find((w) => w.owns(wcId))
  if (!win || pending.has(win)) return
  pending.add(win)
  setTimeout(() => {
    pending.delete(win)
    if (!win.window.isDestroyed()) win.sendState()
  }, 250)
}
onBlockedChange(refreshSoon)
onMediaChange(refreshSoon)
onVideoToolChange(() => windows.forEach((w) => !w.window.isDestroyed() && w.sendState()))

// ---------- Varsayılan tarayıcı: dışarıdan gelen bağlantılar ----------

// Tek Light çalışsın; ikinci açılışın adresi var olan pencerede açılır.
if (!app.requestSingleInstanceLock()) app.exit(0)

// Diskteki site önbelleği en fazla 250 MB; dolunca en eskiler silinir
app.commandLine.appendSwitch('disk-cache-size', String(250 * 1024 * 1024))

const pendingLinks: string[] = []
function openExternalLink(url: string) {
  if (!/^(https?|file):/i.test(url)) return
  if (!app.isReady() || !started) return void pendingLinks.push(url)
  // Dış bağlantı gizli ya da Tor penceresine karışmasın
  const current = focused()
  const w = current && !current.incognito ? current : normalWindows().at(-1) ?? openSaved()
  w.createTab(url)
  w.window.show()
  w.window.focus()
}
const linkIn = (argv: string[]) => argv.slice(1).find((a) => /^(https?|file):\/\//i.test(a))

app.on('second-instance', (_e, argv) => {
  const url = linkIn(argv)
  if (url) openExternalLink(url)
  else focused()?.window.focus()
})
// macOS bağlantıları ve .html dosyaları bu olaylarla gelir (uygulama açılmadan önce de)
app.on('open-url', (e, url) => {
  e.preventDefault()
  openExternalLink(url)
})
app.on('open-file', (e, file) => {
  e.preventDefault()
  openExternalLink(pathToFileURL(file).href)
})

export function isDefaultBrowser() {
  return app.isDefaultProtocolClient('https') && app.isDefaultProtocolClient('http')
}

function makeDefaultBrowser(w: Win) {
  if (!app.isPackaged) return w.toast('Varsayılan tarayıcı, Light kurulum paketinden açıldığında ayarlanabilir')
  app.setAsDefaultProtocolClient('http')
  app.setAsDefaultProtocolClient('https')
  // Windows 10+ uygulamanın kendini varsayılan yapmasına izin vermez; ayarlar sayfası açılır
  if (process.platform === 'win32') {
    shell.openExternal('ms-settings:defaultapps')
    return w.toast('Windows ayarlarında Web tarayıcısı olarak Light\'ı seç', undefined, 9000)
  }
  setTimeout(() => {
    resetDefaultBrowserCache()
    w.toast(isDefaultBrowser() ? 'Light artık varsayılan tarayıcın' : 'Sistem onayını bekliyor')
    windows.forEach((x) => x.sendState())
  }, 1500)
}

app.whenReady().then(async () => {
  const ses = normalSession()
  setDefaultSession(normalSession)
  servePreviews(ses)
  startDownloads(
    () => {
      const list = downloadList()
      for (const w of windows) {
        if (w.window.isDestroyed()) continue
        w.window.webContents.send('downloads', list)
        w.window.setProgressBar(overallProgress())
      }
    },
    (text, file) => focused()?.toast(text, file ? { label: 'Göster', run: () => shell.showItemInFolder(file) } : undefined, 8000),
  )
  enableKalkan(ses)
  await registerVpnSession(ses)
  onTorChange(() =>
    torWindows().forEach((w) => {
      w.sendState()
      w.pushTor()
    }),
  )
  let lastVpn = vpnState().status
  const names = new Intl.DisplayNames(['tr'], { type: 'region' })
  onVpnChange(() => {
    const v = vpnState()
    if (v.status !== lastVpn) {
      if (v.status === 'on' && lastVpn !== 'on') focused()?.toast(`VPN açık · ${v.country ? names.of(v.country) : 'bağlandı'} üzerinden`)
      if (v.status === 'error' && lastVpn === 'on') focused()?.toast('VPN bağlantısı koptu, sayfalar tünel dönene kadar bekliyor')
      lastVpn = v.status
    }
    windows.forEach((w) => w.sendState())
  })
  startVpn()
  startKalkan().then(() => windows.forEach((w) => w.sendState()))

  started = true

  const rebuildMenu = () =>
    buildMenu({
      focused,
      newWindow: (incognito) => createWindow({ incognito }),
      newTorWindow: () => createWindow({ tor: true }),
      newTab: (url) => {
        const w = focused()
        if (!w) return createWindow({ url })
        if (url) w.createTab(url)
        else w.command({ type: 'palette', text: '', newTab: true })
      },
      tool: (name, arg) => {
        const w = focused()
        if (w) runTool(w, name, arg)
      },
    })
  rebuildMenu()

  // Önceki oturumu geri getir; komut satırından adres geldiyse onu da aç.
  const url = linkIn(process.argv)
  if (url && !loadSession().length) createWindow({ url })
  else {
    const first = openSaved()
    if (url) first.createTab(url)
  }
  pendingLinks.splice(0).forEach(openExternalLink)

  startFocusTimer((ended) => {
    windows.forEach((w) => w.focusChanged())
    if (ended) focused()?.toast('Odak bitti, siteler yeniden açık')
  })
  onUpdateChange(() => windows.forEach((w) => w.sendState()))
  startUpdates((text, action) => {
    const w = focused()
    w?.toast(text, action, action ? 15_000 : 4500)
  })
})

app.on('activate', () => {
  if (started && windows.length === 0) openSaved()
})

// Çıkarken bütün pencereler hâlâ açıkken oturumu ve bekleyen kayıtları yaz.
app.on('before-quit', () => {
  if (!quitting && !restoring && normalWindows().length) saveSession(() => normalWindows().map((w) => w.snapshot()), true)
  quitting = true
  restoring = true
  flushHistory()
  flushStats()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
