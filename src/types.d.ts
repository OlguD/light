// Arayüz (ui.ts) ile ana süreç arasında paylaşılan tipler.

interface TabInfo {
  id: number
  title: string
  url: string
  favicon: string | null
  loading: boolean
  active: boolean
  split: boolean // bölünmüş ekranda mı
  pinned: boolean
  sleeping: boolean // bellekten atıldı, tıklayınca yüklenir
}

interface KalkanInfo {
  ready: boolean // listeler yüklendi mi
  enabled: boolean
  allowed: boolean // bu sitede kapatıldı mı
  host: string
  blocked: number // bu sayfada engellenen istek
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

interface EnvInfo {
  name: string
  options: { label: string; active: boolean }[]
}

type VpnProvider = 'warp' | 'custom'

interface VpnInfo {
  enabled: boolean
  provider: VpnProvider
  custom: string // kendi proxy adresi
  status: 'off' | 'connecting' | 'on' | 'error'
  ip: string // sitelerin gördüğü çıkış IP'si
  country: string // iki harfli ülke kodu
  warp: boolean
  error: string
  colo: string // çıkış yapılan veri merkezi (ör. FRA)
  latency: number // tünel üzerinden gidiş-dönüş, ms
  since: number // bağlandığı an (ms), bağlı değilse 0
}

type DeviceMode = 'off' | 'phone' | 'tablet'

interface UIState {
  tabs: TabInfo[]
  canGoBack: boolean
  canGoForward: boolean
  layout: 'top' | 'side'
  color: string // açık sitenin rengi (ortam ışığı)
  env: EnvInfo | null
  device: DeviceMode
  deviceRect: Rect | null
  pageRect: Rect
  split: boolean
  splitRight: boolean // etkin sekme sağ yarıda mı
  kalkan: KalkanInfo
  bookmarked: boolean
  defaultBrowser: boolean
  update: UpdateInfo
  sleepMinutes: number
  sleepingCount: number
  downloads: { parallel: number; connections: number; limit: number; sort: boolean; video: boolean }
  video: string // etkin sekme YouTube videosuysa adresi (Tor'da hep boş)
  videoTool: VideoToolInfo
  media: MediaInfo[] // etkin sekmede yakalanan video ve sesler
  devMode: boolean
  vpn: VpnInfo
  tor: TorInfo | null // sadece Tor penceresinde
  torLevel: 'standard' | 'safer' | 'safest' | null
  tabPreview: boolean
  focus: FocusInfo
  covered: { site: string; rect: Rect }[] // odak modunda örtülen, şu an görünür alanlar
}

interface FocusInfo {
  active: boolean
  sites: string[]
  minutes: number
  started: number
  until: number
}

interface Snapshot {
  image: string // data URL
  rect: Rect
}

interface EnvGroupData {
  name: string
  urls: { label: string; url: string }[]
}

// Ana süreçten arayüze gelen komutlar
type UICommand = { type: 'palette'; text: string; newTab: boolean; at?: { x: number; y: number; width: number } } | { type: 'tools' } | { type: 'settings' } | { type: 'find' } | { type: 'kalkan' } | { type: 'vpn' } | { type: 'tor' } | { type: 'passwords' } | { type: 'import' } | { type: 'picker' } | { type: 'design' } | { type: 'convert' } | { type: 'storage' } | { type: 'info' } | { type: 'gallery'; src?: string } | { type: 'downloads'; auto?: boolean } | { type: 'focus' } | { type: 'shot' }

type ToolName =
  | 'inspect'
  | 'tor-level'
  | 'env'
  | 'clear-site'
  | 'device'
  | 'split'
  | 'shot-visible'
  | 'shot-full'
  | 'tab-preview'
  | 'focus-start'
  | 'focus-stop'
  | 'devtools'
  | 'source'
  | 'incognito'
  | 'layout'
  | 'kalkan-site'
  | 'kalkan-power'
  | 'sleep'
  | 'dl-set'
  | 'video-tool'
  | 'reopen'
  | 'dev-mode'
  | 'vpn-power'
  | 'vpn-provider'
  | 'vpn-custom'
  | 'vpn-check'
  | 'tor-window'
  | 'tor-newnym'
  | 'tor-exit'
  | 'tor-retry'
  | 'bookmark'
  | 'print'
  | 'customize'
  | 'default-browser'
  | 'update'

interface BrowserAPI {
  incognito: boolean
  tor: boolean
  platform: string
  newTab(url?: string): void
  closeTab(id: number): void
  selectTab(id: number): void
  navigate(input: string): void
  back(): void
  forward(): void
  reload(): void
  stop(): void
  openOverlay(sharp: boolean): Promise<Snapshot[]>
  showOverlay(): void
  closeOverlay(): void
  tool(name: ToolName, arg?: string | number): void
  getEnvironments(): Promise<EnvGroupData[]>
  saveEnvironments(groups: EnvGroupData[]): void
  toastAction(id: string): void
  suggest(text: string): Promise<{ url: string; title: string }[]>
  bookmarks(text: string): Promise<{ url: string; title: string; folder: string }[]>
  removeBookmark(url: string): void
  passwords(): Promise<PasswordList>
  passwordAction(action: 'reveal' | 'copy' | 'remove' | 'import' | 'export', id?: string): Promise<string | boolean | null>
  importSources(): Promise<string[]>
  importFrom(name: string): Promise<{ bookmarks: number; history: number } | null>
  tabMenu(id: number): void
  find(text: string, forward: boolean, findNext: boolean): void
  stopFind(): void
  onFindResult(cb: (active: number, matches: number) => void): void
  onState(cb: (state: UIState) => void): void
  designSummary(): Promise<PageSummary | null>
  capturePage(): Promise<{ image: string; rect: Rect } | null>
  download(url: string): void
  copy(text: string): void
  readStore(kind: 'cookies' | 'local' | 'session'): Promise<{ key: string; value: string; meta?: string }[] | null>
  writeStore(kind: 'cookies' | 'local' | 'session', action: 'set' | 'remove' | 'clear', key?: string, value?: string): Promise<void>
  pageInfo(): Promise<PageInfo | null>
  downloads(): Promise<DownloadInfo[]>
  blockedDays(): Promise<{ day: string; n: number }[] | null>
  downloadAction(id: number, action: 'pause' | 'resume' | 'start' | 'cancel' | 'open' | 'show' | 'remove' | 'retry'): void
  addDownloads(urls: string[], fromPage: boolean): void
  pageVideos(): Promise<PageVideos | null>
  clearDownloads(): void
  videoDetails(url: string): Promise<{ title: string; duration: number; thumb: string; options: VideoChoice[] } | { error: string }>
  downloadVideo(url: string, option: string, clip?: { start: number; end: number }): void
  videoTime(): Promise<number> // sayfadaki videonun şu anki yeri, saniye
  previewTab(id: number, anchor: Rect): void
  hidePreview(): void
  focusSites(sites: string[]): void
  readShot(): Promise<{ id: string; name: string; data: Uint8Array } | null>
  saveShot(id: string, data: Uint8Array): Promise<boolean>
  gallery(): Promise<GalleryData | null>
  downloadMedia(urls: string[]): void
  openDownloadsFolder(): void
  onDownloads(cb: (list: DownloadInfo[]) => void): void
  onCommand(cb: (cmd: UICommand) => void): void
  onToast(cb: (text: string, action?: { id: string; label: string }, duration?: number) => void): void
}

interface Window {
  browser: BrowserAPI
}

interface TorHop {
  ip: string
  country: string // iki harfli ülke kodu
}

interface TorInfo {
  status: 'off' | 'downloading' | 'starting' | 'on' | 'error'
  progress: number // indirme ya da bağlanma yüzdesi
  step: string // şu anki adım (Türkçe)
  exitCountry: string // seçilen çıkış ülkesi, boşsa otomatik
  circuit: TorHop[] // giriş, orta, çıkış
  exitIp: string
  error: string
}

interface PasswordList {
  available: boolean // sistem anahtarlığı kullanılabiliyor mu
  items: { id: string; host: string; username: string }[]
}

interface UpdateInfo {
  version: string // çalışan sürüm
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'error'
  latest: string
}

interface PageSummary {
  url: string
  host: string
  colors: { hex: string; kinds: string[] }[]
  fonts: { family: string; stack: string; weights: number[]; sizes: number[]; web: boolean }[]
  images: { src: string; view: string; w: number; h: number; kind: string }[]
}

interface PageInfo {
  url: string
  host: string
  og: { title: string; description: string; image: string; site: string; type: string; card: string }
  tags: { title: string; description: string; canonical: string; lang: string; robots: string; viewport: string; charset: string; themeColor: string }
  structure: { h1: string[]; h2: number; h3: number; images: number; noAlt: number; links: number; external: number; forms: number }
  tech: { name: string; kind: string }[]
  speed: { ttfb: number; dom: number; load: number; requests: number; bytes: number } | null
  headers: Record<string, string>
}

interface VideoToolInfo {
  enabled: boolean
  status: 'off' | 'downloading' | 'ready' | 'error'
  progress: number
  step: string
  error: string
}

interface VideoChoice {
  id: string
  label: string
  size: number
  audio: boolean
  note: string
}

interface GalleryItem {
  kind: 'image' | 'video' | 'audio'
  src: string // boş: parça parça gelen yayın, dosya değil
  view: string // arayüzde gösterilecek adres (sayfanın oturumundan geçer)
  name: string
  w: number
  h: number
  poster: string
}

interface GalleryData {
  host: string
  items: GalleryItem[]
}

interface MediaInfo {
  url: string
  name: string
  size: number // 0: bilinmiyor
  stream?: boolean // HLS ya da DASH yayını
  poster?: string // küçük resim
}

interface PageVideos {
  page: string
  list: MediaInfo[]
  tool: string // ekrandaki video tanınmadı: yt-dlp ile denenecek sayfa
  note: string // neden indirilemediği
}

interface DownloadInfo {
  id: number
  name: string
  url: string
  total: number
  received: number
  state: 'progress' | 'queued' | 'paused' | 'done' | 'failed' | 'canceled'
  error: string
  speed: number // bayt/sn
  connections: number
  exists: boolean
  finished: number
  parts: { from: number; to: number; done: number; live: boolean }[] // parça haritası
}
