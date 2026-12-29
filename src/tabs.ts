// Bir tarayıcı penceresi ve içindeki sekmeler.
// Uyanık her sekme bir WebContentsView'dur: sayfayı Chromium çizer, biz sadece yerleştiririz.
// Uyuyan sekmenin view'ı yoktur; sadece adresi ve başlığı tutulur, tıklayınca yeniden yüklenir.
// Pencerenin geri kalanı (cam paneller, ışık, menüler) ui/index.html'dir.

import {
  app, BrowserWindow, clipboard, ClipboardItem, dialog, Menu, MenuItem, MenuItemConstructorOptions, Session, shell, WebContents, WebContentsView,
} from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { kalkanState } from './adblock'
import { errorPageCode } from './errorpage'
import { focusBlocks, focusState } from './focus'
import { recordIcon, recordTitle, recordVisit } from './history'
import { addDownload } from './downloads'
import { mediaOf } from './media'
import { videoToolState, youtubeVideo } from './ytdlp'
import { NEW_TAB, newTabData } from './newtab'
import { recordFreed } from './stats'
import type { SavedTab, SavedWindow } from './restore'
import { getSettings, Layout, matchEnv } from './settings'
import { clearSiteData, decoratePage, faviconColor, fetchIcon, iconDataURL, fullPageScreenshot, hostColor, MOBILE_UA } from './tools'
import { listenForCopies } from './design'
import { hideTimezone } from './sessions'
import { TabCard } from './tabcard'
import { torState } from './tor'
import { vpnState } from './vpn'
import { isBookmarked } from './bookmarks'
import { updateState } from './updater'

const SEARCH = 'https://www.google.com/search?q='
const isNewTab = (url: string) => url === '' || url.startsWith(NEW_TAB)
const isMac = process.platform === 'darwin'

const NEW_TAB_COLOR = '#5b6cff'
const INCOGNITO_COLOR = '#8b5cf6'
const TOR_COLOR = '#7d4698' // Tor'un kendi moru

const DEVICES = {
  phone: { width: 390, height: 844, ua: MOBILE_UA },
  tablet: { width: 820, height: 1180, ua: MOBILE_UA.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS') },
}

// Adres çubuğuna yazılanı URL'ye çevirir; URL değilse Google'da arar.
export function toURL(input: string): string {
  const s = input.trim()
  if (!s) return NEW_TAB
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(about|data|view-source):/i.test(s)) return s
  if (!/\s/.test(s)) {
    if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/.test(s)) return 'http://' + s
    if (/^\[[0-9a-f:]+\](:\d+)?([/?#].*)?$/i.test(s)) return 'http://' + s // IPv6
    // Son parçada harf olmalı: "3.14" bir adres değil, aramadır. Türkçe harfli adresler de geçerli.
    if (/^([\p{L}\p{N}_-]+\.)+(?=[\p{N}-]*\p{L})[\p{L}\p{N}-]+\.?(:\d+)?([/?#].*)?$/u.test(s)) return 'https://' + s
  }
  return SEARCH + encodeURIComponent(s)
}

const copyPng = (png: Uint8Array) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])

let nextId = 1

class Tab {
  readonly id = nextId++
  view: WebContentsView | null = null
  url = ''
  title = ''
  favicon: string | null = null // arayüzde gösterilen
  iconUrl = '' // sayfanın bildirdiği adres
  color: string | null = null
  pinned = false
  device: DeviceMode = 'off'
  lastActive = Date.now()
  covered = '' // odak modunda örtülüyse sitenin adı
  thumb: { image: string; at: number } | null = null // önizleme; sadece bellekte durur

  get wc(): WebContents | null {
    const wc = this.view?.webContents
    return wc && !wc.isDestroyed() ? wc : null
  }
}

export class Win {
  readonly window: BrowserWindow
  private tabs: Tab[] = []
  private active: Tab | null = null
  private previous: Tab | null = null
  private split: [Tab, Tab] | null = null
  private closed: SavedTab[] = [] // ⌘⇧T için
  private overlay = false
  private overlayRun = 0
  private fullscreen: Tab | null = null // video vb. tam ekran yapan sekme
  private toastActions = new Map<string, () => void>()
  private sleepTimer: NodeJS.Timeout
  private card: TabCard
  private lastShot = '' // düzenlenebilecek son ekran görüntüsü
  layout: Layout

  constructor(
    readonly ses: Session,
    readonly incognito: boolean,
    private onChange: () => void = () => {}, // oturum kaydı için
    bounds?: Electron.Rectangle,
    readonly tor = false, // Tor penceresi (gizli pencere + Tor ağı)
  ) {
    this.layout = getSettings().layout
    this.window = new BrowserWindow({
      width: 1320,
      height: 860,
      ...bounds,
      minWidth: 640,
      minHeight: 420,
      show: false,
      backgroundColor: '#07080b',
      titleBarStyle: 'hidden',
      ...(isMac
        ? { trafficLightPosition: this.lightsPosition() }
        : { titleBarOverlay: { color: '#00000000', symbolColor: '#e8eaf0', height: 48 } }),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        sandbox: false, // arayüz yerel ve güvenilir; preload node modülü kullanıyor
        contextIsolation: true,
        additionalArguments: tor ? ['--incognito', '--tor'] : incognito ? ['--incognito'] : [],
      },
    })
    this.window.loadFile(path.join(__dirname, '..', 'ui', 'index.html'))
    // Arayüzün üstüne bırakılan dosya ya da bağlantı arayüzün yerine geçmesin
    this.window.webContents.on('will-navigate', (e) => e.preventDefault())
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.once('ready-to-show', () => this.window.show())
    this.window.on('resize', () => {
      this.relayout()
      this.sendState()
    })
    this.card = new TabCard(this.window)
    this.window.on('blur', () => this.card.hide())
    this.window.on('moved', () => this.onChange())
    this.window.webContents.on('did-finish-load', () => this.sendState())
    this.window.on('closed', () => {
      clearInterval(this.sleepTimer)
      const open = this.tabs
      this.tabs = []
      this.active = null
      this.card.destroy()
      for (const tab of open) tab.wc?.close()
    })
    this.sleepTimer = setInterval(() => this.sleepIdle(), 60_000)
  }

  // ---------- Sekmeler ----------

  // Penceredeki bütün sekmelerin içerikleri (uyuyanlar hariç)
  allContents(): WebContents[] {
    return this.tabs.map((t) => t.wc).filter((wc): wc is WebContents => !!wc && !wc.isDestroyed())
  }

  get activeContents(): WebContents | null {
    return this.active?.wc ?? null
  }

  private get newTabURL() {
    return this.tor ? NEW_TAB + '?incognito&tor' : this.incognito ? NEW_TAB + '?incognito' : NEW_TAB
  }

  private byId(id: number) {
    return this.tabs.find((t) => t.id === id)
  }

  private byContents(wc: WebContents) {
    return this.tabs.find((t) => t.wc === wc)
  }

  createTab(
    url?: string,
    opts: { webContents?: WebContents; active?: boolean; pinned?: boolean; asleep?: SavedTab } = {},
  ): WebContents | null {
    const tab = new Tab()
    tab.pinned = !!opts.pinned
    if (opts.asleep) {
      // Oturumdan geri gelen sekme: sayfa yüklenmez, ilk tıklamada uyanır.
      Object.assign(tab, { url: opts.asleep.url, title: opts.asleep.title, favicon: opts.asleep.favicon })
    } else {
      tab.url = url ? toURL(url) : this.newTabURL
      if (this.tor && !this.torReady() && !opts.webContents && !isNewTab(tab.url)) {
        this.pendingUrl = tab.url
        tab.url = this.newTabURL
      }
      this.wake(tab, opts.webContents)
    }

    // Sabitlenmiş sekmeler hep başta durur.
    if (tab.pinned) this.tabs.splice(this.tabs.filter((t) => t.pinned).length, 0, tab)
    else this.tabs.push(tab)

    if (opts.active !== false || (!this.active && !opts.asleep)) this.selectTab(tab.id)
    else this.sendState()
    return tab.wc
  }

  private wake(tab: Tab, existing?: WebContents) {
    const view = existing
      ? new WebContentsView({ webContents: existing })
      : new WebContentsView({ webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, plugins: true } })
    tab.view = view
    view.setBorderRadius(12)
    view.setVisible(false)
    this.window.contentView.addChildView(view)
    this.card.raise()
    this.watch(tab, view.webContents)
    if (existing) return
    // Yüklenemezse did-fail-load hata sayfasını gösterir
    if (this.tor) hideTimezone(view.webContents).then(() => tab.wc?.loadURL(tab.url).catch(() => {}))
    else view.webContents.loadURL(tab.url).catch(() => {})
  }

  private sleep(tab: Tab) {
    const wc = tab.wc
    if (!wc || tab === this.active || this.split?.includes(tab)) return
    tab.url = isNewTab(wc.getURL()) ? tab.url : wc.getURL() || tab.url
    tab.title = wc.getTitle() || tab.title
    // Boşalan belleği ölç. Aynı süreci kullanan başka sekme varsa süreç kapanmaz, sayma.
    const pid = wc.getOSProcessId()
    const shared = this.tabs.some((t) => t !== tab && t.wc && t.wc.getOSProcessId() === pid)
    const metric = app.getAppMetrics().find((m) => m.pid === pid)
    if (metric && !shared) recordFreed(metric.memory.workingSetSize * 1024)

    this.window.contentView.removeChildView(tab.view!)
    tab.view = null
    wc.close()
  }

  // Uzun süredir bakılmayan sekmeleri bellekten at. Ses çalan ve yüklenen sekmelere dokunma.
  private async sleepIdle() {
    const minutes = getSettings().sleepMinutes
    if (!minutes) return
    const limit = Date.now() - minutes * 60_000
    let changed = false
    for (const tab of [...this.tabs]) {
      const wc = tab.wc
      if (!wc || tab === this.active || this.split?.includes(tab)) continue
      if (tab.lastActive > limit || wc.isCurrentlyAudible() || wc.isLoading() || wc.isDevToolsOpened()) continue
      if (await hasUnsavedInput(wc)) continue // yarım kalan yazı silinmesin
      if (tab.wc !== wc || !this.tabs.includes(tab)) continue
      this.sleep(tab)
      changed = true
    }
    if (changed) this.sendState()
  }

  selectTab(id: number) {
    const tab = this.byId(id)
    if (!tab) return
    if (this.active && this.active !== tab) {
      this.active.lastActive = Date.now()
      this.previous = this.active
    }
    if (!tab.view) this.wake(tab)
    this.active = tab
    tab.lastActive = Date.now()
    this.updateCovers()
    this.relayout()
    if (!this.overlay) this.focusPage()
    if (!this.incognito && tab.wc!.getURL().startsWith(NEW_TAB) && !tab.wc!.isLoading()) this.sendStats(tab.wc!)
    this.sendState()
  }

  // Eklenti API'si sekmeleri webContents ile tanır.
  selectContents(wc: WebContents) {
    const tab = this.byContents(wc)
    if (tab) this.selectTab(tab.id)
  }

  closeContents(wc: WebContents) {
    const tab = this.byContents(wc)
    if (tab) this.closeTab(tab.id)
  }

  selectRelative(step: number) {
    if (!this.active) return
    const i = this.tabs.indexOf(this.active)
    this.selectTab(this.tabs[(i + step + this.tabs.length) % this.tabs.length].id)
  }

  selectIndex(i: number) {
    const tab = i < 0 ? this.tabs[this.tabs.length - 1] : this.tabs[i]
    if (tab) this.selectTab(tab.id)
  }

  closeTab(id: number) {
    const i = this.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    const [tab] = this.tabs.splice(i, 1)
    if (this.split?.includes(tab)) this.split = null
    if (this.previous === tab) this.previous = null

    const url = tab.wc?.getURL() || tab.url
    if (!isNewTab(url) && !this.incognito) {
      this.closed.push({ url, title: tab.wc?.getTitle() || tab.title, favicon: tab.favicon, pinned: tab.pinned })
      if (this.closed.length > 25) this.closed.shift()
    }
    if (this.fullscreen === tab) this.fullscreen = null
    if (tab.view) {
      const wc = tab.wc
      this.window.contentView.removeChildView(tab.view)
      tab.view = null
      wc?.close()
    }

    if (this.tabs.length === 0) {
      this.active = null
      return this.window.close()
    }
    if (this.active === tab) {
      this.active = null
      const next = this.previous && this.tabs.includes(this.previous) ? this.previous : this.tabs[i] ?? this.tabs[i - 1]
      this.selectTab(next.id)
    } else {
      this.relayout()
      this.sendState()
    }
  }

  closeActive() {
    if (this.active) this.closeTab(this.active.id)
  }

  reopenClosed() {
    const last = this.closed.pop()
    if (last) this.createTab(last.url, { pinned: last.pinned })
  }

  togglePin(id: number) {
    const tab = this.byId(id)
    if (!tab) return
    this.tabs.splice(this.tabs.indexOf(tab), 1)
    tab.pinned = !tab.pinned
    // Sabitlenen sekme sabitlerin sonuna, çözülen sekme sabitlerin hemen arkasına geçer.
    this.tabs.splice(this.tabs.filter((t) => t.pinned).length, 0, tab)
    this.sendState()
  }

  sleepTab(id: number) {
    const tab = this.byId(id)
    if (!tab) return
    this.sleep(tab)
    this.sendState()
  }

  closeOthers(id: number) {
    for (const tab of [...this.tabs]) if (tab.id !== id && !tab.pinned) this.closeTab(tab.id)
  }

  tabMenu(id: number) {
    const tab = this.byId(id)
    if (!tab) return
    Menu.buildFromTemplate([
      { label: tab.pinned ? 'Sabitlemeyi kaldır' : 'Sekmeyi sabitle', click: () => this.togglePin(id) },
      { label: 'Yan yana aç', enabled: tab !== this.active && !!this.active, click: () => this.openBesideTab(tab) },
      { label: 'Sekmeyi kopyala', click: () => this.createTab(tab.wc?.getURL() || tab.url) },
      { label: 'Şimdi uyut', enabled: !!tab.view && tab !== this.active && !this.split?.includes(tab), click: () => this.sleepTab(id) },
      { type: 'separator' },
      { label: 'Sekmeyi kapat', click: () => this.closeTab(id) },
      { label: 'Diğer sekmeleri kapat', click: () => this.closeOthers(id) },
    ]).popup({ window: this.window })
  }

  // Tor bağlanmadan açılmak istenen adres; bağlanınca açılır.
  private pendingUrl = ''

  private torReady() {
    return torState().status === 'on'
  }

  // Tor hazır olunca bekleyen adresi aç, açık sayfaları yeni bağlantıyla yenile.
  torConnected() {
    if (this.pendingUrl) {
      const url = this.pendingUrl
      this.pendingUrl = ''
      this.activeContents?.loadURL(url).catch(() => {})
    }
  }

  navigate(input: string) {
    const wc = this.activeContents
    if (!wc) return
    const url = toURL(input)
    if (this.tor && !this.torReady() && !url.startsWith(NEW_TAB)) {
      this.pendingUrl = url
      this.toast('Tor ağına bağlanılıyor; sayfa hazır olunca açılacak')
      return
    }
    wc.loadURL(url.startsWith(NEW_TAB) ? this.newTabURL : url).catch(() => {})
    wc.focus()
  }

  snapshot(): SavedWindow {
    // Boş sekmeler kaydedilmez; etkin sekmenin sırası kalanlara göre hesaplanır
    const kept = this.tabs.filter((t) => !isNewTab(t.wc?.getURL() || t.url))
    return {
      bounds: this.window.getNormalBounds(),
      active: Math.max(0, this.active ? kept.indexOf(this.active) : 0),
      tabs: kept.map((t) => ({ url: t.wc?.getURL() || t.url, title: t.wc?.getTitle() || t.title, favicon: t.favicon, pinned: t.pinned })),
    }
  }

  // Oturumdan geri yükleme: sadece etkin sekme uyanık açılır.
  restore(saved: SavedWindow) {
    for (const t of saved.tabs) this.createTab(undefined, { pinned: t.pinned, asleep: t, active: false })
    const tab = this.tabs[saved.active] ?? this.tabs[0]
    if (tab) this.selectTab(tab.id)
  }

  // ---------- Sayfada arama ----------

  find(text: string, forward: boolean, findNext: boolean) {
    const wc = this.activeContents
    if (!wc) return
    if (!text) return wc.stopFindInPage('clearSelection')
    wc.findInPage(text, { forward, findNext })
  }

  stopFind() {
    this.activeContents?.stopFindInPage('clearSelection')
    this.activeContents?.focus()
  }

  // ---------- Yerleşim ----------

  setLayout(layout: Layout) {
    this.layout = layout
    if (isMac) this.window.setWindowButtonPosition(this.lightsPosition())
    this.relayout()
    this.sendState()
  }

  private lightsPosition() {
    return this.layout === 'side' ? { x: 26, y: 27 } : { x: 24, y: 25 }
  }

  // Sayfanın oturduğu alan. Ölçüler ui/style.css ile aynı olmalı.
  private pageRect(): Rect {
    const [w, h] = this.window.getContentSize()
    if (this.layout === 'side') {
      const x = 10 + 256 + 8
      const y = isMac ? 10 : 50 // Windows/Linux'ta pencere düğmeleri sağ üstte
      return { x, y, width: w - x - 10, height: h - y - 10 }
    }
    const y = 10 + 92 + 8
    return { x: 10, y, width: w - 20, height: h - y - 10 }
  }

  private deviceRect(page: Rect, mode: DeviceMode): Rect | null {
    if (mode === 'off') return null
    const d = DEVICES[mode]
    const scale = Math.min(1, (page.width - 48) / d.width, (page.height - 84) / d.height)
    const width = Math.round(d.width * scale)
    const height = Math.round(d.height * scale)
    return { x: Math.round(page.x + (page.width - width) / 2), y: page.y + 52, width, height }
  }

  private relayout() {
    const page = this.pageRect()
    const visible = new Set<Tab>()
    const active = this.active
    let emulate: (() => void) | null = null
    const full = this.fullscreen && this.fullscreen === active ? active : null
    for (const tab of this.tabs) tab.view?.setBorderRadius(tab === full ? 0 : 12)

    if (full?.view) {
      const [width, height] = this.window.getContentSize()
      full.view.setBounds({ x: 0, y: 0, width, height })
      visible.add(full)
    } else if (active && this.split?.includes(active) && this.split.every((t) => t.view)) {
      const half = Math.floor((page.width - 8) / 2)
      this.split[0].view!.setBounds({ ...page, width: half })
      this.split[1].view!.setBounds({ ...page, x: page.x + half + 8, width: page.width - half - 8 })
      this.split.forEach((t) => visible.add(t))
    } else if (active?.view) {
      const rect = this.deviceRect(page, active.device)
      if (rect) {
        const d = DEVICES[active.device as 'phone' | 'tablet']
        active.view.setBounds(rect)
        emulate = () => active.wc?.enableDeviceEmulation({
          screenPosition: 'desktop', // 'mobile' bu Electron sürümünde görünüm genişliğini bozuyor
          screenSize: { width: d.width, height: d.height },
          viewSize: { width: d.width, height: d.height },
          viewPosition: { x: 0, y: 0 },
          deviceScaleFactor: 0,
          scale: rect.width / d.width,
        })
      } else {
        active.view.setBounds(this.tor ? letterbox(page) : page)
      }
      visible.add(active)
    }

    for (const tab of this.tabs) tab.view?.setVisible(!this.overlay && visible.has(tab) && !tab.covered)
    // Görünürlük ve boyut değişimi öykünmeyi sıfırlayabiliyor; en son uygula, bir an sonra tekrarla
    if (emulate) {
      emulate()
      setTimeout(emulate, 60)
    }
  }

  // Örtülü sayfa tuşları almasın
  private focusPage() {
    if (this.active?.covered) this.window.webContents.focus()
    else this.activeContents?.focus()
  }

  // ---------- Odak modu ----------
  // Örtülen sayfa olduğu gibi durur, sadece görünmez ve susar. Bir şey değiştiyse true döner.
  private updateCovers() {
    let any = false
    for (const tab of this.tabs) {
      const wc = tab.wc
      const site = wc ? focusBlocks(wc.getURL()) : ''
      if (site === tab.covered) continue
      any = true
      const was = !!tab.covered
      tab.covered = site
      if (!wc || was === !!site) continue
      // Açılınca da durdurulur: arkada kendiliğinden başlamış video birden ses çıkarmasın
      this.pauseMedia(wc).finally(() => !wc.isDestroyed() && wc.setAudioMuted(!!tab.covered))
      if (site) {
        wc.setAudioMuted(true)
        tab.thumb = null
        if (this.fullscreen === tab) wc.executeJavaScript('document.exitFullscreen()').catch(() => {})
      }
    }
    return any
  }

  private pauseMedia(wc: WebContents) {
    const code = `document.querySelectorAll('video,audio').forEach((m) => m.pause())`
    return Promise.all(wc.mainFrame.framesInSubtree.map((f) => f.executeJavaScript(code).catch(() => {})))
  }

  focusChanged() {
    this.sendState()
    if (!this.overlay && this.window.isFocused()) this.focusPage()
  }

  get isCovered() {
    return !!this.active?.covered
  }

  // ---------- Sekme önizlemesi ----------

  async previewTab(id: number, anchor: Rect) {
    const tab = this.byId(id)
    if (!tab || this.overlay || !getSettings().tabPreview || !this.window.isFocused()) return this.card.hide()
    const url = tab.wc?.getURL() || tab.url
    const blank = isNewTab(url)
    const show = () => {
      this.card.show(anchor, this.layout, {
        title: blank ? 'Yeni sekme' : tab.wc?.getTitle() || tab.title || url,
        site: blank ? '' : hostLabel(url),
        note: tab.covered ? 'Odak bitene kadar kapalı' : !tab.wc ? 'Uyuyor, tıklayınca yüklenir' : tab.wc.isCurrentlyAudible() ? 'Ses çalıyor' : '',
        image: tab === this.active || tab.covered ? '' : tab.thumb?.image ?? '',
      })
    }
    const run = this.card.begin()
    // Gizli sekmenin görüntüsü de alınabiliyor; sayfaya "görünür oldun" denmez, videosu başlamaz
    const wc = tab.wc
    if (wc && tab !== this.active && !tab.covered && !blank && Date.now() - (tab.thumb?.at ?? 0) > 2000) {
      const shot = this.takeThumb(tab, wc)
      if (!tab.thumb) await Promise.race([shot, new Promise((r) => setTimeout(r, 400))])
      else shot.then(() => this.card.current(run) && this.tabs.includes(tab) && show())
    }
    if (this.card.current(run) && this.tabs.includes(tab) && !this.overlay) show()
  }

  hidePreview() {
    this.card.hide()
  }

  private async takeThumb(tab: Tab, wc: WebContents) {
    const image = await wc.capturePage(undefined, { stayHidden: true }).catch(() => null)
    if (!image || image.isEmpty() || tab.wc !== wc || tab.covered) return
    const { width, height } = image.getSize()
    const crop = Math.min(height, Math.round((width * 10) / 16))
    tab.thumb = {
      at: Date.now(),
      image: 'data:image/jpeg;base64,' + image.crop({ x: 0, y: 0, width, height: crop }).resize({ width: 560, quality: 'good' }).toJPEG(82).toString('base64'),
    }
  }

  // ---------- Üst katman (komut paneli, araçlar) ----------
  // Paneller sayfanın üstünde görünsün diye: sayfanın görüntüsü alınır, arayüz onu çizer,
  // hazır olduğunu bildirince (showOverlay) gerçek sayfa gizlenir. Böylece arada boşluk görünmez.
  // Bulanık arka plan için küçük bir görüntü yeter; tam boy PNG üretmek ana süreci 100 ms'den fazla durduruyordu.

  async openOverlay(sharp: boolean): Promise<Snapshot[]> {
    const run = ++this.overlayRun
    const shots: Snapshot[] = []
    for (const tab of [...this.tabs]) {
      if (!tab.wc || !tab.view?.getVisible()) continue
      const rect = tab.view.getBounds()
      // Sayfa henüz çizilmediyse görüntü alınamaz; panel yine de açılsın
      const image = await Promise.race([tab.wc.capturePage().catch(() => null), new Promise<null>((r) => setTimeout(r, 250, null))])
      if (run !== this.overlayRun) return [] // görüntü alınırken panel kapatıldı
      if (!image || image.isEmpty()) continue
      const out = sharp ? image : image.resize({ width: Math.max(1, Math.round(rect.width / 4)), quality: 'good' })
      shots.push({ image: 'data:image/jpeg;base64,' + out.toJPEG(sharp ? 88 : 80).toString('base64'), rect })
    }
    return shots
  }

  // Renk damlalığı için etkin sayfanın tam çözünürlüklü, kayıpsız görüntüsü
  async captureActive(): Promise<{ image: string; rect: Rect } | null> {
    const tab = this.active
    if (!tab?.wc || !tab.view) return null
    const image = await tab.wc.capturePage().catch(() => null)
    if (!image || image.isEmpty()) return null
    return { image: image.toDataURL(), rect: tab.view.getBounds() }
  }

  showOverlay() {
    this.card.hide()
    this.overlay = true
    this.relayout()
  }

  closeOverlay() {
    this.overlayRun++
    this.overlay = false
    this.relayout()
    this.focusPage()
  }

  command(cmd: UICommand) {
    this.window.webContents.focus()
    this.window.webContents.send('command', cmd)
  }

  // ---------- Araçlar ----------

  viewSource() {
    const url = this.activeContents?.getURL() ?? ''
    if (/^https?:/.test(url)) this.createTab('view-source:' + url)
  }

  toggleDevTools() {
    const wc = this.activeContents
    if (!wc) return
    if (wc.isDevToolsOpened()) wc.closeDevTools()
    else wc.openDevTools({ mode: 'right' })
  }

  zoom(delta: number) {
    const wc = this.activeContents
    if (wc) wc.setZoomLevel(delta === 0 ? 0 : wc.getZoomLevel() + delta)
  }

  toggleSplit() {
    const active = this.active
    if (!active) return
    if (this.split?.includes(active)) {
      this.split = null
    } else {
      const other =
        this.previous && this.previous !== active && this.tabs.includes(this.previous)
          ? this.previous
          : this.tabs.find((t) => t !== active)
      if (other) this.openBesideTab(other)
      else this.openBeside(undefined)
      return
    }
    this.relayout()
    this.sendState()
  }

  private openBesideTab(other: Tab) {
    const active = this.active
    if (!active || other === active) return
    if (!other.view) this.wake(other)
    this.split = [active, other]
    active.device = 'off'
    this.relayout()
    this.sendState()
  }

  private openBeside(url: string | undefined) {
    const active = this.active
    if (!active) return
    this.createTab(url, { active: false })
    this.openBesideTab(this.tabs[this.tabs.length - 1])
  }

  setDevice(mode: DeviceMode) {
    const tab = this.active
    const wc = tab?.wc
    if (!tab || !wc) return
    if (tab.device === mode) mode = 'off'
    if (mode === 'off') {
      wc.disableDeviceEmulation()
      wc.setUserAgent(this.ses.getUserAgent())
    } else {
      if (this.split?.includes(tab)) this.split = null
      wc.setUserAgent(DEVICES[mode].ua)
    }
    tab.device = mode
    this.relayout()
    wc.reload()
    this.sendState()
  }

  switchEnv(index: number) {
    const wc = this.activeContents
    const match = wc && matchEnv(wc.getURL())
    const target = match?.group.urls[index]
    if (!wc || !match || !target || index === match.current) return
    wc.loadURL(target.url.replace(/\/+$/, '') + match.rest).catch(() => {})
  }

  async clearSite() {
    const wc = this.activeContents
    if (!wc || !/^https?:/.test(wc.getURL())) return
    const host = await clearSiteData(wc)
    this.toast(`${host} için çerezler, önbellek ve site depolaması silindi`)
  }

  async screenshot(full: boolean) {
    const wc = this.activeContents
    if (!wc) return
    if (this.isCovered) return this.toast('Bu site odak bitene kadar kapalı')
    await new Promise((r) => setTimeout(r, 150)) // panel kapanıp sayfa yeniden görünsün
    try {
      const image = full ? await fullPageScreenshot(wc) : await wc.capturePage()
      const png = image.toPNG()
      await copyPng(png)
      let host = 'sayfa'
      try {
        host = new URL(wc.getURL()).hostname || host
      } catch {}
      const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.')
      const file = path.join(app.getPath('downloads'), `Light ${host} ${stamp}.png`)
      await fs.writeFile(file, png)
      this.lastShot = file
      this.toast(full ? 'Tam sayfa görüntüsü kopyalandı ve İndirilenler’e kaydedildi' : 'Ekran görüntüsü kopyalandı ve İndirilenler’e kaydedildi', {
        label: 'Düzenle',
        run: () => this.command({ type: 'shot' }),
      }, 9000)
    } catch (err) {
      this.toast('Ekran görüntüsü alınamadı: ' + (err as Error).message)
    }
  }

  // Düzenleyici: dosyanın yolunu arayüz bilmez, sadece görüntüyü alır ve yenisini geri verir
  async readShot(): Promise<{ id: string; name: string; data: Uint8Array } | null> {
    if (!this.lastShot) return null
    const data = await fs.readFile(this.lastShot).catch(() => null)
    return data && { id: this.lastShot, name: path.basename(this.lastShot), data }
  }

  async saveShot(id: string, data: Uint8Array): Promise<boolean> {
    // Sadece bu pencerede çekilen son görüntünün üstüne ve sadece PNG yazılır
    if (!id || id !== this.lastShot || !(data instanceof Uint8Array) || data.length < 8 || Buffer.from(data.subarray(0, 8)).toString('hex') !== '89504e470d0a1a0a') return false
    const file = this.lastShot
    try {
      const temp = file + '.light-part'
      await fs.writeFile(temp, data)
      await fs.rename(temp, file)
      await copyPng(data)
    } catch (err) {
      this.toast('Görüntü kaydedilemedi: ' + (err as Error).message)
      return false
    }
    this.toast('Düzenlenen görüntü kaydedildi ve kopyalandı', { label: 'Göster', run: () => shell.showItemInFolder(file) }, 6000)
    return true
  }

  toast(text: string, action?: { label: string; run: () => void }, duration = 4500) {
    if (this.window.isDestroyed()) return
    let payload: { id: string; label: string } | undefined
    if (action) {
      const id = String(Date.now())
      this.toastActions.set(id, action.run)
      setTimeout(() => this.toastActions.delete(id), duration + 1000) // şifre gibi veriler bellekte kalmasın
      payload = { id, label: action.label }
    }
    this.window.webContents.send('toast', text, payload, duration)
  }

  runToastAction(id: string) {
    this.toastActions.get(id)?.()
    this.toastActions.delete(id)
  }

  private sendStats(wc: WebContents) {
    wc.send('newtab:data', newTabData())
  }

  // Tercihler değişince açık bütün yeni sekme sayfaları güncellenir.
  refreshNewTabs(except?: number) {
    if (this.incognito) return
    for (const t of this.tabs) if (t.wc && t.wc.id !== except && isNewTab(t.wc.getURL())) this.sendStats(t.wc)
  }

  // Yeni sekme sayfasını özelleştirme paneli açık olarak getirir.
  customizeNewTab() {
    this.createTab(this.newTabURL + '#ozellestir')
  }

  // Tor penceresinde yeni sekme sayfası bağlanma durumunu gösterir.
  pushTor() {
    if (!this.tor) return
    const data = JSON.stringify(torState())
    for (const t of this.tabs) {
      if (t.wc && t.wc.getURL().startsWith(NEW_TAB) && !t.wc.isLoading())
        t.wc
          .executeJavaScriptInIsolatedWorld(1003, [
            { code: `document.documentElement.dataset.tor = ${JSON.stringify(data)}; document.dispatchEvent(new Event('light-tor'))` },
          ])
          .catch(() => {})
    }
  }

  // Kalkan sayacı değişince sadece ilgili pencere güncellenir.
  owns(wcId: number) {
    return this.tabs.some((t) => t.wc?.id === wcId)
  }

  // ---------- Sekme olayları ----------

  private watch(tab: Tab, wc: WebContents) {
    decoratePage(wc)
    listenForCopies(wc, (text) => this.toast(text))
    const update = () => this.sendState()
    wc.on('page-title-updated', (_e, title) => {
      if (!this.incognito) recordTitle(wc.getURL(), title)
      update()
    })
    wc.on('did-start-loading', update)
    wc.on('did-stop-loading', update)
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      // Yeni sekme sayfasındaki arama kutusu: "#ara=sol,üst,genişlik"
      const box = isMainFrame && url.startsWith(NEW_TAB) && url.match(/#ara=(\d+),(\d+),(\d+)$/)
      if (box) {
        const page = tab.view!.getBounds()
        this.command({ type: 'palette', text: '', newTab: false, at: { x: page.x + Number(box[1]), y: page.y + Number(box[2]), width: Number(box[3]) } })
        return
      }
      if (isMainFrame) tab.url = url
      update()
    })

    // Başka bir siteye geçince eski ikon ve renk silinir; aynı sitede yenilemede kalır.
    wc.on('did-navigate', (_e, url) => {
      let origin = url
      try {
        origin = new URL(url).origin
      } catch {}
      let prev = ''
      try {
        prev = new URL(tab.url).origin
      } catch {}
      tab.thumb = null
      if (origin !== prev) {
        tab.favicon = null
        tab.iconUrl = ''
        tab.color = null
      }
      tab.url = url
      if (!this.incognito) recordVisit(url, wc.getTitle())
      update()
    })

    const setFavicon = async (icon: string) => {
      if (tab.iconUrl === icon) return
      tab.iconUrl = icon
      // Arayüz normal oturumu kullanır. Gizli ve Tor pencerelerinde ikonun adresini ona vermek,
      // girilen siteyi gerçek IP ile ele verirdi; ikon sekmenin kendi oturumundan indirilip gömülür.
      if (!this.incognito) {
        tab.favicon = icon
        recordIcon(wc.getURL(), icon)
        update()
        if (tab.color) return
      }
      const loaded = await fetchIcon(this.ses, icon)
      if (!loaded || tab.iconUrl !== icon) return
      if (this.incognito) tab.favicon = iconDataURL(loaded)
      tab.color ??= faviconColor(loaded)
      update()
    }
    wc.on('page-favicon-updated', (_e, icons) => icons[0] && setFavicon(icons[0]))
    // Chromium aynı ikonu ikinci kez bildirmiyor; sayfa yüklenince hâlâ ikon yoksa sayfadan oku.
    wc.on('did-finish-load', async () => {
      if (tab.iconUrl || !/^https?:/.test(wc.getURL())) return
      const icon = await wc
        .executeJavaScriptInIsolatedWorld(1002, [{ code: `document.querySelector('link[rel~="icon"]')?.href || ''` }])
        .catch(() => '')
      if (icon && !wc.isDestroyed()) setFavicon(icon)
    })
    wc.on('did-finish-load', () => {
      if (this.tor && wc.getURL().startsWith(NEW_TAB)) this.pushTor()
    })

    // Yeniden yükleme ve gezinme cihaz öykünmesini sıfırlıyor; telefon/tablet önizlemesinde tekrar uygula
    wc.on('dom-ready', () => {
      if (tab.device !== 'off' && tab === this.active) this.relayout()
    })

    wc.on('did-change-theme-color', (_e, color) => {
      if (color && usableColor(color)) {
        tab.color = color
        update()
      }
    })

    wc.on('found-in-page', (_e, result) => {
      if (tab === this.active) this.window.webContents.send('find-result', result.activeMatchOrdinal, result.matches)
    })

    // Bölünmüş ekranda tıklanan taraf etkin sekme olur.
    wc.on('focus', () => {
      if (this.split?.includes(tab) && this.active !== tab) {
        this.active = tab
        tab.lastActive = Date.now()
        this.sendState()
      }
    })

    // Sayfa kendini kapatırsa (window.close, giriş pencereleri) sekmesi de kapanır.
    wc.once('destroyed', () => {
      if (this.window.isDestroyed() || !tab.view || !this.tabs.includes(tab)) return
      this.closeTab(tab.id)
    })

    // Örtülü sayfada video kendiliğinden başlarsa durdur
    wc.on('media-started-playing', () => tab.covered && this.pauseMedia(wc))

    // Video ya da sayfa tam ekran olunca pencerenin tamamını kaplar.
    wc.on('enter-html-full-screen', () => {
      this.fullscreen = tab
      this.relayout()
    })
    wc.on('leave-html-full-screen', () => {
      if (this.fullscreen === tab) this.fullscreen = null
      this.relayout()
    })

    let failed: { url: string; error: string } | null = null
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return // -3: kullanıcı ya da sayfa durdurdu
      failed = { url, error: desc || String(code) }
    })
    // Hata belgesi bu olaydan sonra hazır olur; o an çiz.
    wc.on('dom-ready', () => {
      if (!failed) return
      const code = errorPageCode(failed.url, failed.error)
      failed = null
      wc.executeJavaScriptInIsolatedWorld(1004, [{ code }]).then(update, (err) => console.error('Hata sayfası çizilemedi:', err))
    })

    // Sayfa çökerse boş ekranda bırakma
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit' || !this.tabs.includes(tab)) return
      this.toast('Sayfa çöktü', { label: 'Yeniden yükle', run: () => tab.wc?.reload() }, 15_000)
      update()
    })

    // "Değişiklikler kaydedilmedi" uyarısı: Electron kendisi sormaz, gezinmeyi sessizce durdurur.
    wc.on('will-prevent-unload', (e) => {
      const choice = dialog.showMessageBoxSync(this.window, {
        type: 'question',
        message: 'Bu sayfadan ayrılsın mı?',
        detail: 'Yaptığın değişiklikler kaydedilmemiş olabilir.',
        buttons: ['Sayfada kal', 'Ayrıl'],
        defaultId: 1,
        cancelId: 0,
      })
      if (choice === 1) e.preventDefault()
    })

    // F12 her platformda geliştirici araçlarını açar.
    wc.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') {
        e.preventDefault()
        this.toggleDevTools()
      }
    })

    // target="_blank" ve window.open: aynı penceride yeni sekme.
    // Sayfanın verdiği webContents kullanılıyor, böylece giriş (OAuth) pencereleri çalışır.
    wc.setWindowOpenHandler((details) => ({
      action: 'allow',
      outlivesOpener: true,
      createWindow: (options) => {
        const guest = (options as { webContents?: WebContents }).webContents
        return this.createTab(details.url, { webContents: guest, active: details.disposition !== 'background-tab' })!
      },
    }))

    wc.on('context-menu', (_e, params) => this.contextMenu(wc, params))
  }

  private contextMenu(wc: WebContents, params: Electron.ContextMenuParams) {
    const save = (url: string) => addDownload(this.ses, url, !this.incognito, wc.getURL())
    const web = (url: string) => /^https?:/.test(url)
    const items: MenuItemConstructorOptions[] = []
    const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' })

    if (params.linkURL) {
      items.push(
        { label: 'Bağlantıyı yeni sekmede aç', click: () => this.createTab(params.linkURL, { active: false }) },
        { label: 'Bağlantıyı yan yana aç', click: () => this.openBeside(params.linkURL) },
        { label: 'Bağlantı adresini kopyala', click: () => clipboard.writeText(params.linkURL) },
      )
      if (web(params.linkURL)) items.push({ label: 'Bağlantıyı indir', click: () => save(params.linkURL) })
      sep()
    }
    if (params.mediaType === 'image' && params.srcURL) {
      items.push(
        { label: 'Resmi yeni sekmede aç', click: () => this.createTab(params.srcURL, { active: false }) },
        { label: 'Resim adresini kopyala', click: () => clipboard.writeText(params.srcURL) },
      )
      if (web(params.srcURL)) items.push({ label: 'Resmi indir', click: () => save(params.srcURL) })
      if (web(wc.getURL())) items.push({ label: 'Resmi büyüterek incele', click: () => this.command({ type: 'gallery', src: params.srcURL }) })
      sep()
    }
    if ((params.mediaType === 'video' || params.mediaType === 'audio') && web(params.srcURL)) {
      items.push({ label: params.mediaType === 'video' ? 'Videoyu indir' : 'Sesi indir', click: () => save(params.srcURL) })
      sep()
    }
    if (params.isEditable) {
      items.push(
        { label: 'Geri al', role: 'undo' },
        { label: 'Yinele', role: 'redo' },
        { type: 'separator' },
        { label: 'Kes', role: 'cut' },
        { label: 'Kopyala', role: 'copy' },
        { label: 'Yapıştır', role: 'paste' },
        { label: 'Tümünü seç', role: 'selectAll' },
      )
      sep()
    } else if (params.selectionText) {
      const text = params.selectionText.trim()
      items.push(
        { label: 'Kopyala', role: 'copy' },
        { label: `Google'da ara: "${text.length > 30 ? text.slice(0, 30) + '…' : text}"`, click: () => this.createTab(SEARCH + encodeURIComponent(text)) },
      )
      sep()
    }
    if (!params.linkURL && !params.isEditable && !params.selectionText && params.mediaType === 'none') {
      items.push(
        { label: 'Geri', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'İleri', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Yenile', click: () => wc.reload() },
      )
      sep()
    }

    const menu = Menu.buildFromTemplate(items)
    if (web(wc.getURL())) menu.append(new MenuItem({ label: 'Sayfadaki resim ve videolar', click: () => this.command({ type: 'gallery' }) }))
    if (web(wc.getURL())) menu.append(new MenuItem({ label: 'Sayfa kaynağını göster', click: () => this.viewSource() }))
    menu.append(new MenuItem({ label: 'Öğeyi incele', click: () => wc.inspectElement(params.x, params.y) }))
    menu.append(new MenuItem({ label: wc.isDevToolsOpened() ? 'Geliştirici araçlarını kapat' : 'Geliştirici araçları', click: () => this.toggleDevTools() }))
    menu.popup({ window: this.window })
  }

  // Örtülü sayfaların yeri: arayüz odak ekranını buraya çizer
  private coveredAreas(page: Rect) {
    const shown = this.active && this.split?.includes(this.active) ? this.split : this.active ? [this.active] : []
    const half = Math.floor((page.width - 8) / 2)
    return shown.flatMap((t, i) => {
      if (!t.covered) return []
      const rect = shown.length < 2 ? page : i ? { ...page, x: page.x + half + 8, width: page.width - half - 8 } : { ...page, width: half }
      return [{ site: t.covered, rect }]
    })
  }

  // ---------- Arayüze durum gönder ----------

  sendState() {
    if (this.window.isDestroyed()) return
    if (this.updateCovers()) this.relayout()
    const tabs: TabInfo[] = this.tabs.map((tab) => {
      const wc = tab.wc
      const url = wc?.getURL() || tab.url
      const blank = isNewTab(url)
      return {
        id: tab.id,
        title: blank ? 'Yeni sekme' : wc?.getTitle() || tab.title || url,
        url: blank ? '' : url,
        favicon: tab.favicon,
        loading: wc?.isLoading() ?? false,
        active: tab === this.active,
        split: !!this.split?.includes(tab),
        pinned: tab.pinned,
        sleeping: !wc,
      }
    })

    const tab = this.active
    const wc = tab?.wc
    const url = wc?.getURL() ?? ''
    let color = NEW_TAB_COLOR
    if (this.tor) color = TOR_COLOR
    else if (this.incognito) color = INCOGNITO_COLOR
    else if (tab && !isNewTab(url)) {
      try {
        color = tab.color ?? hostColor(new URL(url).hostname)
      } catch {}
    }

    const match = url && getSettings().devMode ? matchEnv(url) : null
    const device = tab?.device ?? 'off'
    const page = this.pageRect()

    const state: UIState = {
      tabs,
      canGoBack: wc?.navigationHistory.canGoBack() ?? false,
      canGoForward: wc?.navigationHistory.canGoForward() ?? false,
      layout: this.layout,
      color,
      env: match
        ? { name: match.group.name, options: match.group.urls.map((u, i) => ({ label: u.label, active: i === match.current })) }
        : null,
      device,
      deviceRect: this.deviceRect(page, device),
      pageRect: page,
      split: !!(tab && this.split?.includes(tab)),
      splitRight: !!tab && this.split?.[1] === tab,
      kalkan: kalkanState(isNewTab(url) ? '' : url, wc?.id ?? -1),
      bookmarked: !!url && isBookmarked(url),
      defaultBrowser: defaultBrowserCached(),
      update: updateState(),
      sleepMinutes: getSettings().sleepMinutes,
      sleepingCount: this.tabs.filter((t) => !t.view).length,
      devMode: getSettings().devMode,
      downloads: getSettings().downloads,
      media: mediaOf(wc?.id ?? -1),
      video: this.tor ? '' : youtubeVideo(url),
      videoTool: videoToolState(),
      vpn: vpnState(),
      tor: this.tor ? torState() : null,
      torLevel: this.tor ? getSettings().torLevel : null,
      tabPreview: getSettings().tabPreview,
      focus: focusState(),
      covered: this.coveredAreas(page),
    }
    this.window.webContents.send('state', state)
    this.onChange()
  }
}

const hostLabel = (url: string) => {
  try {
    const u = new URL(url)
    return u.host.replace(/^www\./, '') || u.protocol.replace(':', '')
  } catch {
    return ''
  }
}

// Varsayılan tarayıcı bilgisi sistemden en fazla 30 sn'de bir sorulur.
let defaultCache = { at: 0, value: false }
function defaultBrowserCached() {
  if (Date.now() - defaultCache.at > 30_000) defaultCache = { at: Date.now(), value: app.isPackaged && app.isDefaultProtocolClient('https') }
  return defaultCache.value
}
export const resetDefaultBrowserCache = () => (defaultCache.at = 0)

// Sayfada kullanıcının yazıp göndermediği bir şey var mı?
function hasUnsavedInput(wc: WebContents): Promise<boolean> {
  const code = `[...document.querySelectorAll('input, textarea')].some((el) =>
    !['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(el.type) && el.value.trim() && el.value !== el.defaultValue
  ) || [...document.querySelectorAll('[contenteditable=""], [contenteditable=true]')].some((el) => el.textContent.trim())`
  const answer = wc.executeJavaScriptInIsolatedWorld(1002, [{ code }]).catch(() => false)
  return Promise.race([answer, new Promise<boolean>((r) => setTimeout(r, 1000, false))])
}

// Çok koyu ya da çok açık tema renkleri ışık için işe yaramaz.
function usableColor(color: string) {
  const m = color.match(/^#([0-9a-f]{6})/i)
  if (!m) return false
  const n = parseInt(m[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  const sat = Math.max(r, g, b) - Math.min(r, g, b)
  return lum > 0.12 && lum < 0.85 && sat > 40
}

// Hayalet modu: Tor penceresinde sayfa alanı 200 × 100 piksellik adımlara yuvarlanır ve ortalanır.
// Böylece pencere boyutu kişiden kişiye değişen bir iz olmaktan çıkar (Tor Browser'daki "letterboxing").
function letterbox(page: Rect): Rect {
  const width = page.width >= 600 ? Math.floor(page.width / 200) * 200 : page.width
  const height = page.height >= 400 ? Math.floor(page.height / 100) * 100 : page.height
  return { x: page.x + Math.floor((page.width - width) / 2), y: page.y + Math.floor((page.height - height) / 2), width, height }
}
