// Arayüz: cam kabuk, sekmeler, komut paneli ve araçlar.
// Durum ana süreçten gelir; burada sadece çizilir ve kullanıcı olayları iletilir.

const api = window.browser
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T

const body = document.body
const tabsEl = $('#tabs')
const backBtn = $<HTMLButtonElement>('#back')
const forwardBtn = $<HTMLButtonElement>('#forward')
const reloadBtn = $<HTMLButtonElement>('#reload')
const stage = $('#stage')
const splitRing = $('#split-ring')
const palette = $('#palette')
const q = $<HTMLInputElement>('#q')
const results = $('#results')
const tools = $('#tools')
const kalkanPanel = $('#kalkan')
const vpnPanel = $('#vpn')
const torPanel = $('#torp')
const pwPanel = $('#pw')
const impPanel = $('#imp')
const settingsPanel = $('#settings')
const designPanel = $('#design')
const convPanel = $('#conv')
const pickerEl = $('#picker')
const storePanel = $('#store')
const infoPanel = $('#info')
const dlPanel = $('#dl')
const galleryPanel = $('#gallery')
const focusPanel = $('#focusp')
const shotPanel = $('#shot')

body.classList.toggle('mac', api.platform === 'darwin')
body.classList.toggle('incognito', api.incognito)
body.classList.toggle('tor', api.tor)

const GLOBE =
  '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.8"/><path d="M2.4 8h11.2M8 2.2c-2 2.2-2 9.4 0 11.6M8 2.2c2 2.2 2 9.4 0 11.6"/></svg>'
const SPARK = '<svg viewBox="0 0 16 16"><path d="M8 2.5v11M2.5 8h11M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>'
const SPLIT = '<svg class="split" viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M8 3v10"/></svg>'
const CLOSE = '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>'
const PLUS = '<svg viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>'
const ARROW = '<svg viewBox="0 0 16 16"><path d="M3.5 8h9M8.5 4l4 4-4 4"/></svg>'
const STAR_ICON = '<svg viewBox="0 0 16 16"><path d="m8 2.3 1.7 3.6 3.9.5-2.9 2.7.8 3.9L8 11.1 4.5 13l.8-3.9-2.9-2.7 3.9-.5z"/></svg>'
const SEARCH_ICON = '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3 3"/></svg>'

let state: UIState | null = null
const activeTab = () => state?.tabs.find((t) => t.active)

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function iconFor(tab: TabInfo) {
  if (tab.loading) return '<div class="spinner"></div>'
  if (tab.favicon) return `<img src="${esc(tab.favicon)}" alt="">`
  return tab.url ? GLOBE : SPARK
}

function place(el: HTMLElement, r: Rect) {
  Object.assign(el.style, { left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' })
}

// ---------- Çizim ----------

let tabsKey = ''
let envDrawn = ''
let pressedClose = -1

function renderTabs(s: UIState) {
  // Sekmeler: sabitlenmişler başta, sadece ikon olarak.
  const pins = document.createElement('div')
  pins.className = 'pins'
  const others = s.tabs.map((tab) => {
    const el = document.createElement('div')
    el.className = 'tab' + (tab.active ? ' active' : '') + (tab.pinned ? ' pinned' : '') + (tab.sleeping ? ' sleeping' : '')
    el.dataset.tab = String(tab.id)
    // Önizleme açıkken sistemin kendi ipucu ikinci bir kutu olarak çıkmasın
    if (s.tabPreview) el.setAttribute('aria-label', tab.title)
    else el.title = tab.sleeping ? `${tab.title}\nUyuyor, tıklayınca yüklenir` : tab.title
    el.innerHTML = `<span class="icon">${iconFor(tab)}</span><span class="title">${esc(tab.title)}</span>${tab.split ? SPLIT : ''}<button class="close" title="Kapat">${CLOSE}</button>`
    el.querySelector('img')?.addEventListener('error', (e) => ((e.target as HTMLElement).outerHTML = GLOBE))
    el.onmousedown = (e) => e.button === 0 && api.selectTab(tab.id)
    el.onauxclick = (e) => e.button === 1 && !tab.pinned && api.closeTab(tab.id) // orta tık kapatır
    el.oncontextmenu = (e) => {
      e.preventDefault()
      api.tabMenu(tab.id)
    }
    const close = el.querySelector<HTMLButtonElement>('.close')!
    close.dataset.id = String(tab.id)
    close.onmousedown = (e) => {
      e.stopPropagation() // kapatırken sekmeye geçme
      if (e.button === 0) pressedClose = tab.id
    }
    if (tab.pinned) pins.append(el)
    return tab.pinned ? null : el
  })
  tabsEl.replaceChildren(pins, ...others.filter((el): el is HTMLDivElement => !!el), newTabButton())
  $('#tab-count').textContent = String(s.tabs.length)
}

// ---------- Sekme önizlemesi ----------
// Biraz bekleyince açılır; açıkken yan sekmeye geçince beklemeden değişir. Tıklayınca kapanır.

let peekTab = -1
let peekTimer = 0
let peekOpen = false
let peekClosed = 0

function endPeek() {
  clearTimeout(peekTimer)
  if (peekOpen) {
    peekClosed = Date.now()
    api.hidePreview()
  }
  peekOpen = false
}

tabsEl.addEventListener('mouseover', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('.tab')
  const id = el ? Number(el.dataset.tab) : -1
  if (id === peekTab) return
  const quick = peekOpen || Date.now() - peekClosed < 300
  clearTimeout(peekTimer)
  peekTab = id
  if (id < 0) return endPeek()
  if (!state?.tabPreview || e.buttons) return
  peekTimer = window.setTimeout(() => {
    const now = tabsEl.querySelector<HTMLElement>(`.tab[data-tab="${id}"]`)
    if (!now || body.classList.contains('overlay')) return
    const r = now.getBoundingClientRect()
    peekOpen = true
    api.previewTab(id, { x: r.x, y: r.y, width: r.width, height: r.height })
  }, quick ? 40 : 450)
})
tabsEl.addEventListener('mouseleave', () => {
  peekTab = -1
  endPeek()
})
tabsEl.addEventListener('mousedown', endPeek, true)
tabsEl.addEventListener('contextmenu', endPeek, true)
tabsEl.addEventListener('wheel', endPeek, { passive: true })

// Kapatma düğmesi: basılı tutarken sekmeler yeniden çizilse bile çalışsın diye bırakışta bakılır.
document.addEventListener('mouseup', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('.tab .close')
  if (b && Number(b.dataset.id) === pressedClose) api.closeTab(pressedClose)
  pressedClose = -1
})

function render(s: UIState) {
  state = s
  body.classList.toggle('layout-top', s.layout === 'top')
  body.classList.toggle('layout-side', s.layout === 'side')
  document.documentElement.style.setProperty('--site', s.color)
  body.classList.toggle('dev', s.devMode)

  // Sekmeler: sadece bir şey değiştiyse yeniden çizilir; yoksa basılmakta olan düğme
  // yarı yolda silinir ve tıklama kaybolur.
  const key = JSON.stringify(s.tabs) + s.tabPreview
  if (key !== tabsKey) renderTabs(s)
  tabsKey = key

  // Gezinme
  const tab = activeTab()
  backBtn.disabled = !s.canGoBack
  forwardBtn.disabled = !s.canGoForward
  reloadBtn.classList.toggle('loading', !!tab?.loading)
  $('#progress').classList.toggle('on', !!tab?.loading)

  // Adres
  const url = tab?.url ?? ''
  let host = ''
  let rest = ''
  try {
    const u = new URL(url)
    host = u.host
    rest = (u.pathname === '/' ? '' : u.pathname) + u.search
  } catch {}
  $('#omni-icon').dataset.kind = url.startsWith('https:') ? 'secure' : url.startsWith('http:') ? 'insecure' : 'search'
  $('#omni-host').textContent = host || (url ? url : '')
  $('#omni-path').textContent = host ? rest : url ? '' : 'Ara ya da adres yaz'

  // Ortam seçici
  const envEl = $('#env')
  const envHtml = s.env ? envSegment(s.env, s.layout === 'side') : ''
  if (envHtml !== envDrawn) envEl.innerHTML = envDrawn = envHtml

  // Sayfa alanı, cihaz önizleme, bölünmüş ekran
  place(stage, s.pageRect)
  stage.classList.toggle('device', !!s.deviceRect)
  $('#device-name').textContent =
    s.device === 'phone' ? 'Telefon önizleme · 390 × 844' : s.device === 'tablet' ? 'Tablet önizleme · 820 × 1180' : ''

  if (s.split) {
    const half = Math.floor((s.pageRect.width - 8) / 2)
    const r = { ...s.pageRect, width: half }
    if (s.splitRight) {
      r.x += half + 8
      r.width = s.pageRect.width - half - 8
    }
    place(splitRing, r)
    splitRing.style.display = 'block'
  } else {
    splitRing.style.display = 'none'
  }

  // Kalkan göstergesi
  const k = s.kalkan
  const kBtn = $('#kalkan-btn')
  const kOff = !k.enabled || k.allowed
  kBtn.classList.toggle('off', kOff || !k.ready)
  kBtn.classList.toggle('working', !kOff && k.blocked > 0)
  $('#kalkan-count').textContent = !kOff && k.blocked > 0 ? String(k.blocked) : ''
  kBtn.title = !k.ready
    ? 'Kalkan: listeler yükleniyor'
    : kOff
      ? 'Kalkan bu sitede kapalı'
      : `Kalkan: bu sayfada ${k.blocked} reklam ve izleyici engellendi`

  if (!tools.hidden) renderTools()
  if (!settingsPanel.hidden) renderSettings()
  // Ayarlar açıkken düzen ya da pencere boyutu değişirse arka plan sayfa alanına uysun
  const shot = $('#snapshots').children
  if (shot.length === 1 && !s.deviceRect) place(shot[0] as HTMLElement, s.pageRect)
  if (!kalkanPanel.hidden) renderKalkan()

  // Yer imi yıldızı
  const star = $('#star')
  star.classList.toggle('on', s.bookmarked)
  star.classList.toggle('hidden', !/^(https?|file):/.test(url))
  star.title = s.bookmarked ? 'Yer iminden çıkar (⌘D)' : 'Yer imi ekle (⌘D)'

  // VPN göstergesi
  renderVpnButton(s.vpn)
  if (s.tor) renderTorButton(s.tor)
  if (!vpnPanel.hidden) renderVpn()
  if (!torPanel.hidden && s.tor) renderTor()
}

function newTabButton() {
  const b = document.createElement('button')
  b.className = 'new-tab'
  b.title = 'Yeni sekme (⌘T)'
  b.innerHTML = `${PLUS}<span class="label">Yeni sekme</span>`
  b.onclick = () => openPalette('', true)
  return b
}

function envSegment(env: EnvInfo, showName: boolean) {
  const buttons = env.options
    .map((o, i) => `<button class="${o.active ? 'on' : ''}" data-tool="env" data-arg="${i}" title="${esc(env.name)}: ${esc(o.label)}">${esc(o.label)}</button>`)
    .join('')
  return `${showName ? `<span class="name">${esc(env.name)}</span>` : ''}<span class="seg">${buttons}</span>`
}

// ---------- Üst katman ----------

let overlayRun = 0
let overlayReady: Promise<void> = Promise.resolve()

// false dönerse: beklerken panel kapatıldı ya da başka bir panel istendi, açma.
// sharp: arka plan bulanık değil net kalsın (adres çubuğu listesi).
let overlaySharp = false

async function openOverlay(sharp = false): Promise<boolean> {
  // Bulanık bir panelden net isteyen bir panele geçiliyorsa sayfayı yeniden göster, net görüntü al
  if (sharp && !overlaySharp && body.classList.contains('overlay')) {
    closeOverlay()
    await new Promise((r) => setTimeout(r, 160))
  }
  const run = ++overlayRun
  if (!body.classList.contains('overlay')) {
    body.classList.add('overlay')
    overlaySharp = sharp
    overlayReady = api.openOverlay(sharp).then((shots) => drawSnapshots(shots, sharp))
  }
  await overlayReady
  if (run !== overlayRun) return false
  // Çağıran paneli bu karede açar; gerçek sayfa bir sonraki karede gizlenir.
  requestAnimationFrame(() => run === overlayRun && api.showOverlay())
  return true
}

async function drawSnapshots(shots: Snapshot[], sharp: boolean) {
  const drawn = await Promise.all(
    shots.map(async (s) => {
      const img = new Image()
      img.src = s.image
      await img.decode().catch(() => {})
      place(img, s.rect)
      if (sharp || !img.naturalWidth) return img
      // Bulanıklık küçük bir tuvale bir kez çizilir; ekran kartı her karede yeniden hesaplamaz.
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')!
      ctx.filter = 'blur(4px) saturate(1.2)'
      ctx.drawImage(img, -10, -10, c.width + 20, c.height + 20)
      place(c, s.rect)
      return c
    }),
  )
  if (body.classList.contains('overlay')) $('#snapshots').replaceChildren(...drawn)
}

function closeOverlay() {
  if (!body.classList.contains('overlay')) return
  overlayRun++
  hidePanels()
  body.classList.remove('overlay', 'omni-open', 'tool-open')
  api.closeOverlay()
  // Görüntü, gerçek sayfa geri gelene kadar kalır; yoksa arada boşluk yanıp söner
  const run = overlayRun
  setTimeout(() => run === overlayRun && $('#snapshots').replaceChildren(), 120)
}

$('#scrim').onclick = closeOverlay
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeOverlay()
})

// ---------- Komut paneli ----------

function hidePalette() {
  palette.hidden = true
  body.classList.remove('omni-open')
}

function hidePanels() {
  hidePalette()
  for (const p of [tools, kalkanPanel, vpnPanel, torPanel, pwPanel, impPanel, settingsPanel, designPanel, convPanel, pickerEl, storePanel, infoPanel, dlPanel, galleryPanel, focusPanel]) p.hidden = true
  if (!shotPanel.hidden) {
    shotPanel.hidden = true
    closeShot()
  }
  if (galleryItems.length) closeGallery()
  body.classList.remove('picking')
  pick = null
}

interface Item {
  html: string
  run: () => void
}

let paletteNewTab = false
let items: Item[] = []
let sel = 0

// anchored: adres çubuğuna tıklanınca panel ortada değil, çubuğun yerinde açılır
// at: yeni sekme sayfasındaki arama kutusunun yeri; liste kutunun tam üstünde açılır
async function openPalette(text: string, newTab: boolean, anchored = false, at?: { x: number; y: number; width: number }) {
  hidePanels()
  paletteNewTab = newTab
  if (!(await openOverlay(anchored || !!at))) return
  body.classList.toggle('omni-open', anchored || !!at)
  palette.classList.toggle('in-page', !!at)
  palette.classList.toggle('anchored', anchored)
  if (at) {
    Object.assign(palette.style, { left: at.x + 'px', top: at.y + 'px', width: at.width + 'px' })
  } else if (anchored) {
    const r = $('#omni').getBoundingClientRect()
    const width = Math.min(Math.max(r.width, 560), innerWidth - r.left - 10)
    Object.assign(palette.style, { left: r.left + 'px', top: r.top + 'px', width: width + 'px' })
  } else {
    Object.assign(palette.style, { left: '', top: '', width: '' })
  }
  palette.hidden = false
  q.value = text
  q.placeholder = newTab ? 'Yeni sekmede ara ya da adres yaz' : 'Ara, adres yaz ya da sekme bul'
  q.focus()
  q.select()
  suggestions = []
  renderResults()
  loadHistory()
}

function looksLikeURL(s: string) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || (!/\s/.test(s) && /^(localhost|\[[0-9a-f:]+\]|([\p{L}\p{N}_-]+\.)+(?=[\p{N}-]*\p{L})[\p{L}\p{N}-]+\.?|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/iu.test(s))
}

let suggestions: { url: string; title: string }[] = []
let marks: { url: string; title: string; folder: string }[] = []
let suggestionsFor = ''

async function loadHistory() {
  const text = q.value.trim()
  const [list, found] = await Promise.all([text ? api.suggest(text) : [], api.bookmarks(text)])
  if (q.value.trim() !== text) return // bu arada yazmaya devam edildi
  suggestions = list
  marks = found
  suggestionsFor = text
  renderResults()
}

function renderResults() {
  const text = q.value.trim()
  if (suggestionsFor !== text) {
    suggestions = []
    marks = []
  }
  const go = (input: string) => () => {
    closeOverlay()
    if (paletteNewTab) api.newTab(input)
    else api.navigate(input)
  }
  items = []

  if (text) {
    items.push(
      looksLikeURL(text)
        ? { html: `${ARROW}<span>${esc(text)}</span><span class="dim">adresine git</span>`, run: go(text) }
        : { html: `${SEARCH_ICON}<span>${esc(text)}</span><span class="dim">Google'da ara</span>`, run: go(text) },
    )
  } else if (paletteNewTab) {
    items.push({ html: `${PLUS}<span>Boş sekme aç</span>`, run: go('') })
  }

  const needle = text.toLocaleLowerCase('tr')
  const tabs = (state?.tabs ?? []).filter(
    (t) => (!needle && !!t.url) || (!!needle && (t.title.toLocaleLowerCase('tr').includes(needle) || t.url.toLowerCase().includes(needle))),
  )
  const sections: string[] = []
  const tabItems: Item[] = tabs.map((t) => ({
    html: `<span class="icon">${iconFor({ ...t, loading: false })}</span><span>${esc(t.title)}</span><span class="dim">${esc(hostOf(t.url))}</span>${t.active ? '<span class="dim grow"></span><span class="dim">açık</span>' : ''}`,
    run: () => {
      closeOverlay()
      api.selectTab(t.id)
    },
  }))

  results.replaceChildren()
  let index = 0
  const add = (title: string | null, list: Item[]) => {
    if (!list.length) return
    if (title) {
      const h = document.createElement('div')
      h.className = 'sec'
      h.textContent = title
      results.append(h)
      sections.push(title)
    }
    for (const item of list) {
      const i = index++
      const b = document.createElement('button')
      b.className = 'row'
      b.innerHTML = item.html
      b.onmousemove = () => select(i)
      b.onclick = item.run
      results.append(b)
    }
  }
  const openUrls = new Set((state?.tabs ?? []).map((t) => t.url))
  const markUrls = new Set(marks.map((m) => m.url))
  const markItems: Item[] = marks.map((m) => ({
    html: `${STAR_ICON}<span>${esc(m.title || hostOf(m.url))}</span><span class="dim">${esc(m.folder || m.url.replace(/^https?:\/\/(www\.)?/, ''))}</span>`,
    run: go(m.url),
  }))
  const suggestionItems: Item[] = suggestions
    .filter((h) => !openUrls.has(h.url) && !markUrls.has(h.url))
    .map((h) => ({
      html: `${GLOBE}<span>${esc(h.title || hostOf(h.url))}</span><span class="dim">${esc(h.url.replace(/^https?:\/\/(www\.)?/, ''))}</span>`,
      run: go(h.url),
    }))

  add(null, items)
  add('Yer imleri', markItems)
  add('Geçmiş', suggestionItems)
  add('Açık sekmeler', tabItems)
  items = [...items, ...markItems, ...suggestionItems, ...tabItems]
  select(0)
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function select(i: number) {
  const rows = results.querySelectorAll('.row')
  if (!rows.length) return
  sel = (i + rows.length) % rows.length
  rows.forEach((r, j) => r.classList.toggle('sel', j === sel))
  rows[sel].scrollIntoView({ block: 'nearest' })
}

q.oninput = () => {
  renderResults()
  loadHistory()
}
q.onkeydown = (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    select(sel + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    select(sel - 1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (items[sel]) items[sel].run()
    else if (q.value.trim()) {
      closeOverlay()
      paletteNewTab ? api.newTab(q.value) : api.navigate(q.value)
    }
  }
}

$('#omni').onclick = () => openPalette(activeTab()?.url ?? '', false, true)

// ---------- Araçlar paneli ----------

async function openTools() {
  hidePanels()
  if (!(await openOverlay())) return
  renderTools()
  const btn = $('#tools-btn').getBoundingClientRect()
  if (state?.layout === 'side') {
    Object.assign(tools.style, { left: btn.right + 14 + 'px', top: 'auto', right: 'auto', bottom: '10px' })
  } else {
    Object.assign(tools.style, { left: 'auto', bottom: 'auto', right: innerWidth - btn.right + 'px', top: btn.bottom + 10 + 'px' })
  }
  tools.hidden = false
}

function renderTools() {
  if (!state) return
  const tab = activeTab()
  const web = !!tab?.url && /^https?:/.test(tab.url)
  const letter = esc((web ? hostOf(tab!.url).replace(/^www\./, '') : 'L').charAt(0).toLocaleUpperCase('tr'))
  const icon = tab?.favicon ? `<img src="${esc(tab.favicon)}" data-letter="${letter}" alt="" />` : `<b>${letter}</b>`
  if ($('#here-icon').dataset.html !== icon) $('#here-icon').innerHTML = $('#here-icon').dataset.html = icon
  $('#here-host').textContent = web ? hostOf(tab!.url) : tab?.title || 'Yeni sekme'
  $('#here-safe').textContent = !web ? 'Light sayfası' : tab!.url.startsWith('https:') ? 'Bağlantı şifreli' : 'Bağlantı şifreli değil'
  const k = state.kalkan
  const guard = k.enabled && !k.allowed
  $('#quick-kalkan').classList.toggle('on', guard)
  $('#quick-kalkan span').textContent = !k.enabled ? 'Kapalı' : k.allowed ? 'Bu sitede kapalı' : k.blocked ? `${k.blocked} engellendi` : 'Açık'
  $('#quick-vpn').hidden = !!state.tor
  $('#quick-vpn').classList.toggle('on', state.vpn.status === 'on')
  $('#quick-vpn span').textContent = { on: countryName(state.vpn.country) || 'Bağlı', connecting: 'Bağlanıyor', error: 'Bağlanamadı', off: 'Kapalı' }[state.vpn.status]
  $('#clear-host').textContent = web ? hostOf(tab!.url) : ''
  tools.querySelector<HTMLButtonElement>('[data-tool="clear-site"]')!.disabled = !web
  const live = dlList.filter((d) => d.state === 'progress')
  $('#tools-dl').textContent = live.length ? `%${Math.floor(overall(live) * 100)}` : ''
  tools.querySelector<HTMLButtonElement>('[data-tool="source"]')!.disabled = !web
  $('#split-label').textContent = state.split ? 'Tek ekran' : 'Ekranı böl'
  tools.querySelectorAll<HTMLButtonElement>('#device-seg button').forEach((b) => b.classList.toggle('on', b.dataset.arg === state!.device))
  const envBox = $('#tools-env')
  if (state.env) {
    envBox.innerHTML = `<div class="envname">${esc(state.env.name)}</div>${envSegment(state.env, false)}`
  } else {
    envBox.innerHTML = `<p class="empty">Bu adres bir projeye bağlı değil.</p>`
  }
}

$('#tools-btn').onclick = openTools

// data-tool taşıyan her buton aynı yoldan çalışır.
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tool]')
  if (!b || b.disabled) return
  const name = b.dataset.tool as ToolName
  const arg = b.dataset.arg
  closeOverlay() // her araç sayfayla ilgili; önce panel kapanır, sayfa görünür
  api.tool(name, name === 'env' ? Number(arg) : arg)
})

// ---------- Ayarlar ----------

type Pane = 'general' | 'look' | 'privacy' | 'data' | 'dev' | 'about' | 'downloads'
const paneTabs = Array.from(settingsPanel.querySelectorAll<HTMLButtonElement>("[data-pane]"))

async function openSettings(pane?: Pane) {
  hidePanels()
  if (!(await openOverlay())) return
  showPane(pane ?? ((settingsPanel.dataset.at as Pane) || 'general'))
  renderSettings()
  settingsPanel.hidden = false
  paneTabs.find((b) => b.classList.contains('on'))!.focus()
}

function showPane(pane: Pane) {
  settingsPanel.dataset.at = pane
  if (pane === 'data') loadVaultScene()
  if (pane === 'privacy') loadBlockedScene()
  for (const b of paneTabs) {
    const on = b.dataset.pane === pane
    b.classList.toggle('on', on)
    b.setAttribute('aria-selected', String(on))
    b.tabIndex = on ? 0 : -1
    $('#pane-' + b.dataset.pane).hidden = !on
  }
  $('#panes').scrollTop = 0
  if (pane === 'dev') loadEditor()
}

paneTabs.forEach((b, i) => {
  b.onclick = () => showPane(b.dataset.pane as Pane)
  b.onkeydown = (e) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = paneTabs[(i + step + paneTabs.length) % paneTabs.length]
    showPane(next.dataset.pane as Pane)
    next.focus()
  }
})

const setSwitch = (sel: string, on: boolean) => $(sel).setAttribute('aria-checked', String(on))

// Simgesi açılmayan site: kırık resim yerine baş harfi
document.addEventListener(
  'error',
  (e) => {
    const img = e.target as HTMLElement
    if (img.tagName !== 'IMG' || !img.dataset.letter) return
    const b = document.createElement('b')
    b.textContent = img.dataset.letter
    img.replaceWith(b)
  },
  true,
)

// ---------- Ayar sahneleri: her sayfanın başında o ayarın şu anki hâli ----------

function setScene(name: string, text: string, html: string) {
  setText($('#scene-' + name), text)
  const art = $('#art-' + name)
  if (art.dataset.html !== html) art.innerHTML = art.dataset.html = html
}

const dayBars = (days: { day: string; n: number }[]) => {
  const max = Math.max(1, ...days.map((d) => d.n))
  return days
    .map((d) => `<i title="${new Date(d.day + 'T12:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })}: ${d.n.toLocaleString('tr-TR')}" style="height:${d.n ? Math.max(8, (d.n / max) * 100) : 4}%"></i>`)
    .join('')
}

function renderScenes(s: UIState) {
  const n = s.tabs.length
  setScene(
    'general',
    s.sleepingCount ? `${n} sekme açık, ${s.sleepingCount} tanesi uyuyor ve bellek harcamıyor.` : `${n} sekme açık, hepsi uyanık.`,
    s.tabs.slice(0, 7).map((t) => `<span class="${t.sleeping ? 'asleep' : ''}${t.active ? ' now' : ''}">${t.favicon ? `<img src="${esc(t.favicon)}" data-letter="${esc((t.title || 'L').charAt(0).toLocaleUpperCase('tr'))}" alt="" />` : `<b>${esc((t.title || 'L').charAt(0).toLocaleUpperCase('tr'))}</b>`}</span>`).join(''),
  )
  setScene('look', 'Pencerenin ışığı, açık olan sitenin renginden gelir.', `<span class="mini ${s.layout}"><i></i><em></em></span>`)
  const d = s.downloads
  setScene(
    'downloads',
    `Aynı anda ${d.parallel} dosya, her biri ${d.connections} bağlantıyla iner.`,
    Array.from({ length: Math.min(5, d.parallel) }, (_, r) => `<span>${Array.from({ length: d.connections }, (_, c) => `<i style="--p:${[72, 46, 88, 58, 34, 66][(r * 2 + c) % 6]}%"></i>`).join('')}</span>`).join(''),
  )
  setScene('dev', 'Projenin yerel, test ve canlı adresleri arasında tek tıkla geç.', '<span>Yerel</span><i></i><span>Test</span><i></i><span>Canlı</span>')
}

async function loadBlockedScene() {
  const days = await api.blockedDays()
  const total = (days ?? []).reduce((n, d) => n + d.n, 0)
  setScene('privacy', !days ? 'Gizli pencerede engelleme geçmişi tutulmaz.' : total ? `Son 14 günde ${total.toLocaleString('tr-TR')} reklam ve izleyici engellendi.` : 'Engellenen reklam ve izleyiciler burada görünecek.', days && total ? dayBars(days) : '')
}

async function loadVaultScene() {
  const { items, available } = await api.passwords()
  setScene(
    'data',
    !available ? 'Şifre kasası bu bilgisayarda açılamıyor.' : items.length ? `${items.length} şifre bu bilgisayarda kilitli duruyor.` : 'Şifrelerin bu bilgisayarda, sistem anahtarlığıyla kilitli durur.',
    Array.from({ length: 3 }, (_, i) => `<span><b>${items[i] ? esc(items[i].host.replace(/^www\./, '').charAt(0).toLocaleUpperCase('tr')) : '<svg viewBox="0 0 16 16"><circle cx="5.5" cy="10.5" r="2.8" /><path d="m7.5 8.5 5.5-5.500M11 5l1.500 1.500" /></svg>'}</b>${'<i></i>'.repeat(9 - i * 2)}</span>`).join(''),
  )
}

function renderSettings() {
  const s = state!
  $('#default-desc').textContent = s.defaultBrowser ? 'Bağlantılar Light ile açılıyor.' : 'Diğer uygulamalardaki bağlantılar Light ile açılsın.'
  const def = $<HTMLButtonElement>('#set-default')
  def.disabled = s.defaultBrowser
  def.textContent = s.defaultBrowser ? 'Varsayılan' : 'Varsayılan yap'

  settingsPanel.querySelectorAll<HTMLButtonElement>('#sleep-seg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.arg) === s.sleepMinutes))
  $('#sleep-count').textContent = s.sleepingCount ? `Şu an ${s.sleepingCount} sekme uyuyor.` : ''
  settingsPanel.querySelectorAll<HTMLButtonElement>('#layout-pick button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.layout === s.layout)))

  renderScenes(s)
  setSwitch('#set-kalkan', s.kalkan.enabled)
  const v = s.vpn
  $('#set-vpn-desc').textContent =
    v.status === 'on'
      ? `Bağlı: ${countryName(v.country) || v.ip}`
      : v.status === 'connecting'
        ? 'Bağlanıyor'
        : v.status === 'error'
          ? 'Bağlanamadı. Tünel dönene kadar sayfalar açılmaz.'
          : 'Kapalı. Siteler gerçek IP adresini görüyor.'

  setSwitch('#set-preview', s.tabPreview)
  setSwitch('#set-dev', s.devMode)
  setSwitch('#set-dl-sort', s.downloads.sort)
  setSwitch('#set-video', s.videoTool.enabled)
  $('#set-video-desc').textContent = !s.videoTool.enabled
    ? 'Kapalı. Açınca yt-dlp adlı açık kaynak araç iner. Kendi videoların ve indirme iznin olanlar için kullan.'
    : s.videoTool.status === 'downloading'
      ? s.videoTool.step
      : s.videoTool.status === 'error'
        ? `Kurulamadı: ${s.videoTool.error}`
        : 'Açık. Video sayfasında indirme düğmesine bas. Kapatınca araç bilgisayarından silinir.'
  for (const b of Array.from(settingsPanel.querySelectorAll<HTMLButtonElement>('.dl-seg button'))) {
    const on = Number(b.dataset.arg) === s.downloads[b.parentElement!.dataset.key as 'parallel' | 'connections' | 'limit']
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
  }
  $('#dev-more').hidden = !s.devMode

  const u = s.update
  $('#set-version').textContent = `Sürüm ${u.version}`
  $('#set-update-desc').textContent = {
    idle: 'Günde birkaç kez kendiliğinden denetlenir.',
    checking: 'Denetleniyor…',
    current: 'Light güncel.',
    available: `Light ${u.latest} çıktı.`,
    downloading: `Light ${u.latest} iniyor…`,
    downloaded: `Light ${u.latest} kurulmaya hazır.`,
    error: 'Güncellemeler denetlenemedi.',
  }[u.status]
  $<HTMLButtonElement>('#set-update').disabled = u.status === 'checking' || u.status === 'downloading'
  $('#set-update').textContent = u.status === 'downloaded' ? 'Yeniden başlat ve kur' : 'Şimdi denetle'
}

$('#settings-close').onclick = closeOverlay
$('#set-default').onclick = () => api.tool('default-browser')
$('#set-update').onclick = () => api.tool('update')
$('#set-kalkan').onclick = () => api.tool('kalkan-power', state!.kalkan.enabled ? 'off' : 'on')
$('#set-video').onclick = () => api.tool('video-tool', state!.videoTool.enabled ? 'off' : 'on')
$('#set-dl-sort').onclick = () => api.tool('dl-set', `sort:${state!.downloads.sort ? 'off' : 'on'}`)
for (const b of Array.from(settingsPanel.querySelectorAll<HTMLButtonElement>('.dl-seg button')))
  b.onclick = () => api.tool('dl-set', `${b.parentElement!.dataset.key}:${b.dataset.arg}`)
$('#set-preview').onclick = () => api.tool('tab-preview', state!.tabPreview ? 'off' : 'on')
$('#set-dev').onclick = () => api.tool('dev-mode', state!.devMode ? 'off' : 'on')
settingsPanel.querySelectorAll<HTMLButtonElement>('#sleep-seg button').forEach((b) => {
  b.onclick = () => api.tool('sleep', Number(b.dataset.arg))
})
settingsPanel.querySelectorAll<HTMLButtonElement>('#layout-pick button').forEach((b) => {
  b.onclick = () => api.tool('layout', b.dataset.layout)
})

// ---------- Kalkan paneli ----------

function anchorPanel(panel: HTMLElement, button: HTMLElement) {
  const r = button.getBoundingClientRect()
  if (state?.layout === 'side') {
    Object.assign(panel.style, { left: r.left + 'px', top: 'auto', right: 'auto', bottom: innerHeight - r.top + 10 + 'px' })
  } else {
    Object.assign(panel.style, { left: 'auto', bottom: 'auto', right: Math.max(12, innerWidth - r.right - 40) + 'px', top: r.bottom + 10 + 'px' })
  }
}

async function openKalkan() {
  hidePanels()
  const days = await api.blockedDays()
  if (!(await openOverlay())) return
  const total = (days ?? []).reduce((n, d) => n + d.n, 0)
  $('#kalkan-days').hidden = !total
  if (days && total) {
    $('#kalkan-days .days').innerHTML = dayBars(days)
    $('#kalkan-days p').textContent = `Son 14 günde ${total.toLocaleString('tr-TR')} engelleme`
  }
  renderKalkan()
  anchorPanel(kalkanPanel, $('#kalkan-btn'))
  kalkanPanel.hidden = false
}

function renderKalkan() {
  const k = state!.kalkan
  const off = !k.enabled || k.allowed
  kalkanPanel.classList.toggle('off', off)
  $('#kalkan-host').textContent = k.host || 'Bu sayfa'
  $('#kalkan-big').textContent = off ? '–' : String(k.blocked)
  $('#kalkan-caption').textContent = !k.ready
    ? 'Engelleme listeleri yükleniyor'
    : !k.enabled
      ? 'Kalkan tüm sitelerde kapalı'
      : k.allowed
        ? 'Bu sitede kapalı; reklamlar ve izleyiciler yükleniyor'
        : k.blocked === 1
          ? 'reklam ya da izleyici bu sayfada engellendi'
          : 'reklam ve izleyici bu sayfada engellendi'
  setSwitch('#kalkan-site', k.enabled && !k.allowed)
  $<HTMLButtonElement>('#kalkan-site').disabled = !k.enabled || !k.host
  setSwitch('#kalkan-all', k.enabled)
}

$('#kalkan-btn').onclick = openKalkan
$('#kalkan-site').onclick = () => {
  closeOverlay()
  api.tool('kalkan-site')
}
$('#kalkan-all').onclick = () => {
  const arg = state!.kalkan.enabled ? 'off' : 'on'
  closeOverlay()
  api.tool('kalkan-power', arg)
}

// ---------- VPN paneli ----------

declare const VPN_MAP: { w: number; h: number; dots: number[]; loc: Record<string, [number, number]> }

const regionNames = new Intl.DisplayNames(['tr'], { type: 'region' })
function countryName(code: string) {
  try {
    return code ? regionNames.of(code.toUpperCase()) ?? code : ''
  } catch {
    return code
  }
}

const WARP_HELP = `<b>Cloudflare WARP uygulaması gerekli</b>
  <ol>
    <li>one.one.one.one adresinden WARP'ı indirip kur.</li>
    <li>Ayarlar › Gelişmiş › Proxy'yi yapılandır'dan proxy'yi aç, portu 40000 yap.</li>
    <li>Bağlantı modu olarak "WARP yerel proxy üzerinden"i seç ve bağlan.</li>
  </ol>`

// Noktalı harita: bağlıyken çıkış ülkesi parlar ve ondan dalgalar yayılır,
// bağlanırken tarama dalgası geçer, koptuğunda nokta turuncuya döner.
const vpnMap = (() => {
  const canvas = $<HTMLCanvasElement>('#vpn-map')
  const ctx = canvas.getContext('2d')!
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let lastCountry = ''
  let burstAt = -1e9 // bağlandığı an: büyük "kilit" dalgası
  let status: VpnInfo['status'] = 'off'
  let country = ''

  function size() {
    const dpr = devicePixelRatio || 1
    const r = canvas.getBoundingClientRect()
    canvas.width = Math.round(r.width * dpr)
    canvas.height = Math.round(r.height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    return r
  }

  function draw(now: number) {
    const r = canvas.getBoundingClientRect()
    const scale = (r.width - 16) / VPN_MAP.w
    const ox = 8
    const oy = 10
    ctx.clearRect(0, 0, r.width, r.height)

    const pin = VPN_MAP.loc[country || lastCountry] ?? [VPN_MAP.w * 0.52, VPN_MAP.h * 0.32]
    const t = reduced.matches ? 0.35 : now / 1000
    const dots = VPN_MAP.dots
    const burst = (now - burstAt) / 900 // 0..1 bağlanma anı

    for (let k = 0; k < dots.length; k += 2) {
      const x = dots[k]
      const y = dots[k + 1]
      const d = Math.hypot(x - pin[0], (y - pin[1]) * 1.1)
      let a = 0.13 // sönük nokta
      let blue = 0 // 0: beyaz, 1: mavi
      let amber = 0

      if (status === 'on') {
        const glow = Math.max(0, 1 - d / 16)
        a += glow * glow * 0.72
        blue = glow > 0 ? 1 : 0
        if (!reduced.matches) {
          const ring = ((t % 2.8) / 2.8) * 26 // her 2.8 sn'de bir halka
          const near = Math.max(0, 1 - Math.abs(d - ring) / 1.6)
          a += near * 0.4 * (1 - ring / 26)
          if (near > 0) blue = 1
        }
        if (burst >= 0 && burst < 1) {
          const front = burst * 70
          const near = Math.max(0, 1 - Math.abs(d - front) / 3)
          a += near * 0.75 * (1 - burst)
          if (near > 0) blue = 1
        }
      } else if (status === 'connecting') {
        const front = ((t % 1.6) / 1.6) * 75 // tarama dalgası
        const near = Math.max(0, 1 - Math.abs(d - front) / 4)
        a += near * 0.5
        if (near > 0.1) blue = 0.6
      } else if (status === 'error') {
        const glow = Math.max(0, 1 - d / 7)
        a += glow * 0.35 * (0.75 + 0.25 * Math.sin(t * 2.4))
        amber = glow > 0 ? 1 : 0
      }

      ctx.fillStyle = amber
        ? `rgba(240,180,76,${a})`
        : blue
          ? `rgba(${Math.round(255 - 162 * blue)},${Math.round(255 - 100 * blue)},255,${Math.min(a, 1)})`
          : `rgba(255,255,255,${a})`
      ctx.beginPath()
      ctx.arc(ox + x * scale, oy + y * scale, 1.15, 0, Math.PI * 2)
      ctx.fill()
    }

    // Çıkış noktası
    if (status === 'on' || status === 'error') {
      const px = ox + pin[0] * scale
      const py = oy + pin[1] * scale
      const color = status === 'on' ? '93,155,255' : '240,180,76'
      const halo = ctx.createRadialGradient(px, py, 0, px, py, 22)
      halo.addColorStop(0, `rgba(${color},0.45)`)
      halo.addColorStop(1, `rgba(${color},0)`)
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(px, py, 22, 0, Math.PI * 2)
      ctx.fill()
      if (status === 'on' && !reduced.matches) {
        const p = (t % 2.8) / 2.8
        ctx.strokeStyle = `rgba(${color},${0.55 * (1 - p)})`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.arc(px, py, 4 + p * 26, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = status === 'on' ? '#e6efff' : '#ffe2ad'
      ctx.beginPath()
      ctx.arc(px, py, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  function loop(now: number) {
    draw(now)
    frame = reduced.matches ? 0 : requestAnimationFrame(loop)
  }

  return {
    update(v: VpnInfo) {
      if (v.status === 'on' && status !== 'on') burstAt = performance.now()
      status = v.status
      country = v.country
      if (v.country) lastCountry = v.country
      if (reduced.matches && !vpnPanel.hidden) draw(performance.now())
    },
    start() {
      size()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(loop)
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
    },
  }
})()

let vpnClock = 0
let lastVpnStatus: VpnInfo['status'] = 'off'

function clock(since: number) {
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const h = Math.floor(s / 3600)
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  return `${h}:${m}:${String(s % 60).padStart(2, '0')}`
}

async function openVpn() {
  hidePalette()
  tools.hidden = true
  kalkanPanel.hidden = true
  await openOverlay()
  $<HTMLInputElement>('#vpn-custom-input').value = state!.vpn.custom
  anchorPanel(vpnPanel, $('#vpn-btn'))
  vpnPanel.hidden = false
  renderVpn()
  vpnMap.start()
  clearInterval(vpnClock)
  vpnClock = window.setInterval(() => {
    if (vpnPanel.hidden) return clearInterval(vpnClock)
    if (state!.vpn.since) $('#vpn-time').textContent = clock(state!.vpn.since)
  }, 1000)
  if (state!.vpn.enabled) api.tool('vpn-check')
}

// Panel gizlenince animasyon dursun
new MutationObserver(() => {
  if (vpnPanel.hidden) vpnMap.stop()
}).observe(vpnPanel, { attributes: true, attributeFilter: ['hidden'] })

function renderVpn() {
  const v = state!.vpn
  vpnMap.update(v)
  for (const st of ['on', 'connecting', 'error', 'off']) vpnPanel.classList.toggle(st, v.status === st)
  const provider = v.provider === 'warp' ? 'Cloudflare WARP' : "Kendi proxy'n"
  $('#vpn-sub').textContent =
    v.status === 'on' ? `Bağlı · ${provider}` : v.status === 'connecting' ? 'Bağlanıyor' : v.status === 'error' ? 'Bağlanamadı' : 'Kapalı'

  const place = $('#vpn-place')
  const ip = $('#vpn-ip')
  if (v.status === 'on') {
    place.textContent = countryName(v.country) || 'Bağlı'
    ip.textContent = `Siteler seni ${v.ip} olarak görüyor`
  } else if (v.status === 'connecting') {
    place.textContent = 'Tünel kuruluyor'
    ip.textContent = `${provider} ile şifreli bağlantı hazırlanıyor`
  } else if (v.status === 'error') {
    place.textContent = 'Sayfalar beklemede'
    ip.textContent = v.error + ' Gerçek IP adresin gizli kalıyor.'
  } else {
    place.textContent = 'Korumasız'
    ip.textContent = 'Siteler gerçek IP adresini görüyor'
  }

  $('#vpn-time').textContent = v.since ? clock(v.since) : '0:00:00'
  $('#vpn-latency').textContent = v.latency ? `${v.latency} ms` : '–'
  $('#vpn-colo').textContent = v.colo || '–'
  $('#vpn-power-label').textContent =
    v.status === 'on' ? 'Bağlantıyı kes' : v.status === 'connecting' ? 'Bağlanıyor…' : v.status === 'error' ? 'Tekrar dene' : 'Bağlan'

  $('#vpn-provider-seg').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v.provider))
  $('#vpn-custom').hidden = v.provider !== 'custom'
  const help = $('#vpn-help')
  help.hidden = !(v.status === 'error' && v.provider === 'warp')
  if (!help.hidden) help.innerHTML = WARP_HELP
}

function renderVpnButton(v: VpnInfo) {
  const vBtn = $('#vpn-btn')
  vBtn.classList.remove('on', 'connecting', 'error', 'off')
  vBtn.classList.add(v.status)
  if (v.status === 'on' && lastVpnStatus !== 'on') {
    vBtn.classList.remove('just-on')
    void vBtn.offsetWidth
    vBtn.classList.add('just-on')
  }
  lastVpnStatus = v.status
  $('#vpn-label').textContent = v.status === 'on' ? v.country : ''
  vBtn.title =
    v.status === 'on'
      ? `VPN açık: ${countryName(v.country)} · ${v.ip}`
      : v.status === 'connecting'
        ? 'VPN bağlanıyor'
        : v.status === 'error'
          ? 'VPN bağlanamadı, sayfalar açılmıyor'
          : 'VPN kapalı (⌥⌘V)'
}

$('#vpn-btn').onclick = openVpn
$('#vpn-power').onclick = () => {
  const v = state!.vpn
  if (v.status === 'error') api.tool('vpn-check')
  else api.tool('vpn-power', v.enabled ? 'off' : 'on')
}
$('#vpn-off').onclick = () => api.tool('vpn-power', 'off')
$('#vpn-provider-seg').querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.v !== state!.vpn.provider) api.tool('vpn-provider', b.dataset.v)
  }
})
const saveCustom = () => api.tool('vpn-custom', $<HTMLInputElement>('#vpn-custom-input').value.trim())
$('#vpn-custom-save').onclick = saveCustom
$<HTMLInputElement>('#vpn-custom-input').onkeydown = (e) => {
  if (e.key === 'Enter') saveCustom()
}

// ---------- Tor paneli ----------

// Haritada devre: paket üç şifre katmanıyla yola çıkar, her sunucuda bir katman soyulur.
const torMap = (() => {
  const canvas = $<HTMLCanvasElement>('#tor-map')
  const ctx = canvas.getContext('2d')!
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let info: TorInfo | null = null
  let builtAt = -1e9

  function size() {
    const dpr = devicePixelRatio || 1
    const r = canvas.getBoundingClientRect()
    canvas.width = Math.round(r.width * dpr)
    canvas.height = Math.round(r.height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  // Aynı ülkede iki sunucu varsa noktalar üst üste binmesin
  function hopPoints(circuit: TorHop[]) {
    const pts: [number, number][] = []
    circuit.forEach((h, i) => {
      const base = VPN_MAP.loc[h.country] ?? [VPN_MAP.w * (0.3 + i * 0.2), VPN_MAP.h * 0.35]
      let [x, y] = base
      while (pts.some(([px, py]) => Math.hypot(px - x, py - y) < 2.5)) {
        x += 2.6
        y -= 1.2
      }
      pts.push([x, y])
    })
    return pts
  }

  // Yayın üzerindeki nokta (ikinci dereceden Bezier, yukarı doğru kavisli)
  function arcPoint(a: [number, number], b: [number, number], t: number): [number, number] {
    const lift = Math.min(10, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.35)
    const c: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - lift]
    const u = 1 - t
    return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]
  }

  // Görüş: devre kurulunca harita üç sunucuya yumuşakça yakınlaşır
  const view = { cx: VPN_MAP.w / 2, cy: VPN_MAP.h / 2, z: 1, yc: 0 }

  function draw(now: number) {
    const r = canvas.getBoundingClientRect()
    const base = (r.width - 16) / VPN_MAP.w
    const status = info?.status ?? 'off'
    const hops = status === 'on' && info && info.circuit.length === 3 ? hopPoints(info.circuit) : null

    let target = { cx: VPN_MAP.w / 2, cy: VPN_MAP.h / 2, z: 1, yc: 10 + (VPN_MAP.h / 2) * base }
    if (hops) {
      const xs = hops.map((p) => p[0])
      const ys = hops.map((p) => p[1])
      const bw = Math.max(6, Math.max(...xs) - Math.min(...xs))
      const bh = Math.max(4, Math.max(...ys) - Math.min(...ys))
      const z = Math.max(1, Math.min(3.2, (r.width * 0.5) / (bw * base), (r.height * 0.32) / (bh * base)))
      target = { cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2, z, yc: r.height * 0.33 }
    }
    if (!view.yc || reduced.matches) Object.assign(view, target)
    else {
      const k = 0.07
      view.cx += (target.cx - view.cx) * k
      view.cy += (target.cy - view.cy) * k
      view.z += (target.z - view.z) * k
      view.yc += (target.yc - view.yc) * k
    }
    const scale = base * view.z
    const X = (x: number) => r.width / 2 + (x - view.cx) * scale
    const Y = (y: number) => view.yc + (y - view.cy) * scale
    const dotR = 1.15 + (view.z - 1) * 0.3

    ctx.clearRect(0, 0, r.width, r.height)
    const t = reduced.matches ? 0.6 : now / 1000
    const dots = VPN_MAP.dots

    // Noktalar; bağlanırken ağ keşfediliyormuş gibi rastgele yanıp söner
    const bucket = Math.floor(t * 6)
    const share = status === 'starting' ? 0.05 + (info!.progress / 100) * 0.12 : status === 'downloading' ? 0.04 : 0
    for (let k = 0; k < dots.length; k += 2) {
      let a = 0.12
      let lit = false
      if (share) {
        const h = Math.sin((k * 12.9898 + bucket * 78.233) * 43758.5453) % 1
        if (Math.abs(h) < share) {
          a = 0.55
          lit = true
        }
      }
      const dx = X(dots[k])
      const dy = Y(dots[k + 1])
      if (dx < -4 || dy < -4 || dx > r.width + 4 || dy > r.height + 4) continue
      ctx.fillStyle = lit ? `rgba(185,140,240,${a})` : `rgba(255,255,255,${a})`
      ctx.beginPath()
      ctx.arc(dx, dy, dotR, 0, Math.PI * 2)
      ctx.fill()
    }

    if (!hops) return
    const pts = hops
    const grow = Math.min(1, (now - builtAt) / 1100) // devre ilk çizildiğinde yaylar uzar

    // Yaylar
    ctx.lineWidth = 1.4
    ctx.lineCap = 'round'
    for (let i = 0; i < 2; i++) {
      const part = Math.max(0, Math.min(1, grow * 2 - i))
      if (!part) continue
      ctx.strokeStyle = 'rgba(185,140,240,0.55)'
      ctx.setLineDash([3, 4])
      ctx.lineDashOffset = reduced.matches ? 0 : -t * 14
      ctx.beginPath()
      for (let s = 0; s <= 30 * part; s++) {
        const [x, y] = arcPoint(pts[i], pts[i + 1], s / 30)
        if (s === 0) ctx.moveTo(X(x), Y(y))
        else ctx.lineTo(X(x), Y(y))
      }
      ctx.stroke()
    }
    ctx.setLineDash([])

    // Sunucular: giriş, orta, çıkış
    pts.forEach(([x, y], i) => {
      const exit = i === 2
      const halo = ctx.createRadialGradient(X(x), Y(y), 0, X(x), Y(y), exit ? 20 : 13)
      halo.addColorStop(0, `rgba(185,140,240,${exit ? 0.5 : 0.32})`)
      halo.addColorStop(1, 'rgba(185,140,240,0)')
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(X(x), Y(y), exit ? 20 : 13, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = exit ? '#f3e9ff' : '#d9c2f7'
      ctx.beginPath()
      ctx.arc(X(x), Y(y), exit ? 3.4 : 2.4, 0, Math.PI * 2)
      ctx.fill()
    })

    // Paket: giriş → orta → çıkış; her sunucudan sonra bir halka (şifre katmanı) eksilir
    if (grow < 1 || reduced.matches) return
    const cycle = (t % 3) / 3
    if (cycle > 0.82) return // kısa bir ara, sonra yeni paket
    const p = cycle / 0.82
    const leg = p < 0.5 ? 0 : 1
    const lp = leg === 0 ? p / 0.5 : (p - 0.5) / 0.5
    const ease = lp < 0.5 ? 2 * lp * lp : 1 - Math.pow(-2 * lp + 2, 2) / 2
    const [px, py] = arcPoint(pts[leg], pts[leg + 1], ease)
    const layers = 2 - leg // girişte bir katman soyuldu
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(X(px), Y(py), 2.2, 0, Math.PI * 2)
    ctx.fill()
    for (let l = 1; l <= layers; l++) {
      ctx.strokeStyle = `rgba(214,186,250,${0.75 - l * 0.18})`
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(X(px), Y(py), 2.2 + l * 2.6, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  function loop(now: number) {
    draw(now)
    frame = reduced.matches ? 0 : requestAnimationFrame(loop)
  }

  return {
    update(next: TorInfo) {
      const was = info?.circuit.map((h) => h.ip).join() ?? ''
      const key = next.circuit.map((h) => h.ip).join()
      if (next.status === 'on' && next.circuit.length === 3 && key !== was) builtAt = performance.now()
      info = next
      if (reduced.matches && !torPanel.hidden) draw(performance.now())
    },
    start() {
      size()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(loop)
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
    },
  }
})()

async function openTor() {
  if (!state?.tor) return
  hidePanels()
  if (!(await openOverlay())) return
  $<HTMLSelectElement>('#tor-exit').value = state.tor.exitCountry
  anchorPanel(torPanel, $('#tor-btn'))
  torPanel.hidden = false
  renderTor()
  torMap.start()
}

new MutationObserver(() => {
  if (torPanel.hidden) torMap.stop()
}).observe(torPanel, { attributes: true, attributeFilter: ['hidden'] })

const TOR_LEVEL_DESC: Record<string, string> = {
  standard: 'Bütün siteler çalışır. Hayalet modu izleri gizler.',
  safer: 'HTTPS olmayan sitelerde JavaScript kapalı. Çoğu site çalışır.',
  safest: 'JavaScript her yerde kapalı. Birçok site bozulur ama en az iz kalır.',
}

function renderTor() {
  const level = state!.torLevel ?? 'standard'
  torPanel.querySelectorAll<HTMLButtonElement>('#tor-level button').forEach((b) => b.classList.toggle('on', b.dataset.arg === level))
  $('#tor-level-desc').textContent = TOR_LEVEL_DESC[level]
  const v = state!.tor!
  torMap.update(v)
  for (const st of ['on', 'starting', 'downloading', 'error', 'off']) torPanel.classList.toggle(st, v.status === st)
  const exit = v.circuit[2]
  $('#tor-sub').textContent =
    v.status === 'on' ? 'Tor ağına bağlı' : v.status === 'downloading' ? 'İlk kurulum' : v.status === 'starting' ? `Bağlanıyor · %${v.progress}` : v.status === 'error' ? 'Bağlanamadı' : 'Kapalı'
  $('#tor-place').textContent =
    v.status === 'on'
      ? exit?.country ? `${countryName(exit.country)} üzerinden` : 'Devre kuruluyor'
      : v.status === 'downloading'
        ? 'Tor indiriliyor'
        : v.status === 'starting'
          ? 'Tor ağına bağlanılıyor'
          : v.status === 'error'
            ? 'Sayfalar beklemede'
            : 'Tor kapalı'
  $('#tor-ip').textContent =
    v.status === 'on'
      ? exit?.ip ? `Siteler seni ${exit.ip} olarak görüyor` : 'Çıkış sunucusu bekleniyor'
      : v.status === 'error'
        ? `${v.error}. Gerçek IP adresin gizli kalıyor.`
        : v.status === 'starting' && v.step === 'Tor ağına bağlanılıyor'
          ? 'Gönüllü sunucularla şifreli bağlantı kuruluyor'
          : v.step
  $<HTMLElement>('#tor-progress div').style.width = `${v.progress}%`

  const rows = torPanel.querySelectorAll('#tor-hops li')
  rows.forEach((li, i) => {
    const hop = v.circuit[i]
    li.querySelector('em')!.textContent = hop ? countryName(hop.country) || 'Bilinmiyor' : '–'
    li.querySelector('code')!.textContent = hop?.ip ?? ''
  })
  const btn = $<HTMLButtonElement>('#tor-new')
  btn.disabled = v.status === 'starting' || v.status === 'downloading'
  $('#tor-new-label').textContent = v.status === 'error' ? 'Tekrar dene' : 'Yeni kimlik'
}

function renderTorButton(v: TorInfo) {
  const b = $('#tor-btn')
  b.classList.remove('on', 'starting', 'downloading', 'error', 'off')
  b.classList.add(v.status)
  $('#tor-label').textContent = v.status === 'on' ? v.circuit[2]?.country ?? '' : v.status === 'starting' ? `%${v.progress}` : ''
  b.title = v.status === 'on' ? `Tor: ${countryName(v.circuit[2]?.country ?? '')} üzerinden çıkıyor` : v.step || 'Tor'
}

$('#tor-btn').onclick = openTor
$('#tor-new').onclick = () => api.tool(state!.tor?.status === 'error' ? 'tor-retry' : 'tor-newnym')
$<HTMLSelectElement>('#tor-exit').onchange = (e) => api.tool('tor-exit', (e.target as HTMLSelectElement).value)

// ---------- Şifreler ve aktarma ----------

const ICON_EYE = '<svg viewBox="0 0 16 16"><path d="M1.8 8s2.3-4.3 6.2-4.3S14.2 8 14.2 8 11.9 12.3 8 12.3 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.9"/></svg>'
const ICON_COPY = '<svg viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5"/></svg>'
const ICON_TRASH = '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>'

let pwItems: PasswordList['items'] = []

function placePanel(panel: HTMLElement) {
  anchorPanel(panel, $('#tools-btn'))
  panel.hidden = false
}

async function openPasswords() {
  hidePanels()
  if (!(await openOverlay())) return
  const run = overlayRun
  const data = await api.passwords()
  if (run !== overlayRun) return
  pwItems = data.items
  $('#pw-sub').textContent = data.available ? `${pwItems.length} kayıtlı hesap` : 'Şifre kasası açılamıyor'
  $<HTMLInputElement>('#pw-q').value = ''
  renderPasswords(data.available)
  placePanel(pwPanel)
  $<HTMLInputElement>('#pw-q').focus()
}

function renderPasswords(available = true) {
  const list = $('#pw-list')
  const needle = $<HTMLInputElement>('#pw-q').value.trim().toLocaleLowerCase('tr')
  const shown = pwItems.filter((p) => !needle || (p.host + ' ' + p.username).toLocaleLowerCase('tr').includes(needle))
  list.replaceChildren()
  if (!available) {
    list.innerHTML = api.platform === 'linux'
      ? '<p class="empty">Bu sistemde güvenli anahtarlık bulunamadı, bu yüzden şifre kaydedilmiyor. GNOME Keyring ya da KWallet kurulu olmalı.</p>'
      : '<p class="empty">Şifre kasası açılamadı. Kayıtlı şifrelerin duruyor ama üzerine yazılmasın diye kayıt kapalı. Light\'ı yeniden başlatıp anahtarlık sorusuna izin ver.</p>'
    return
  }
  if (!shown.length) {
    list.innerHTML = `<p class="empty">${needle ? 'Eşleşen hesap yok.' : 'Henüz kayıtlı şifre yok. Bir siteye giriş yapınca Light kaydetmeyi soracak.'}</p>`
    return
  }
  for (const p of shown) {
    const row = document.createElement('div')
    row.className = 'pw-row'
    row.innerHTML = `<span class="k">${esc(p.host.slice(0, 1).toUpperCase())}</span>
      <span class="who"><span class="host">${esc(p.host)}</span><span class="user">${esc(p.username || '(kullanıcı adı yok)')}</span></span>
      <span class="acts">
        <button data-a="reveal" title="Şifreyi göster">${ICON_EYE}</button>
        <button data-a="copy" title="Şifreyi kopyala">${ICON_COPY}</button>
        <button data-a="remove" class="danger" title="Sil">${ICON_TRASH}</button>
      </span>`
    row.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = async () => {
        const a = b.dataset.a as 'reveal' | 'copy' | 'remove'
        const result = await api.passwordAction(a, p.id)
        if (a === 'reveal' && typeof result === 'string') {
          const user = row.querySelector<HTMLElement>('.user')!
          user.textContent = result
          user.classList.add('shown')
          setTimeout(() => {
            user.textContent = p.username || '(kullanıcı adı yok)'
            user.classList.remove('shown')
          }, 15_000)
        }
        if (a === 'copy' && result) b.title = 'Kopyalandı · 30 sn sonra panodan silinir'
        if (a === 'remove') {
          pwItems = pwItems.filter((x) => x.id !== p.id)
          $('#pw-sub').textContent = `${pwItems.length} kayıtlı hesap`
          renderPasswords()
        }
      }
    })
    list.append(row)
  }
}

$<HTMLInputElement>('#pw-q').oninput = () => renderPasswords()
$('#pw-import').onclick = async () => {
  if (await api.passwordAction('import')) openPasswords()
}
$('#pw-export').onclick = () => api.passwordAction('export')

async function openImport() {
  hidePanels()
  if (!(await openOverlay())) return
  const run = overlayRun
  const sources = await api.importSources()
  if (run !== overlayRun) return
  const list = $('#imp-list')
  list.replaceChildren()
  if (!sources.length) list.innerHTML = '<p class="empty">Bu bilgisayarda Chrome, Brave, Edge ya da Arc profili bulunamadı.</p>'
  for (const name of sources) {
    const row = document.createElement('div')
    row.className = 'row static'
    row.innerHTML = `<b>${esc(name)}</b><button>Aktar</button>`
    const b = row.querySelector('button')!
    b.onclick = async () => {
      b.disabled = true
      b.textContent = 'Aktarılıyor…'
      const r = await api.importFrom(name)
      const nf = new Intl.NumberFormat('tr-TR')
      b.textContent = r ? `${nf.format(r.bookmarks)} yer imi · ${nf.format(r.history)} geçmiş` : 'Aktarılamadı'
    }
    list.append(row)
  }
  placePanel(impPanel)
}

$('#imp-pw').onclick = async () => {
  if (await api.passwordAction('import')) openPasswords()
}

document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-open]')
  if (!b) return
  if (b.dataset.open === 'passwords') openPasswords()
  if (b.dataset.open === 'downloads') openDownloads()
  if (b.dataset.open === 'import') openImport()
  if (b.dataset.open === 'vpn') openVpn()
  if (b.dataset.open === 'kalkan') openKalkan()
  if (b.dataset.open === 'settings') openSettings()
  if (b.dataset.open === 'settings-dev') openSettings('dev')
  const tool = { picker: openPicker, design: openDesign, convert: openConvert, storage: () => openStorage(), info: openInfo, gallery: () => openGallery() }[b.dataset.open ?? '']
  if (tool) openToolPanel(tool)
})

// Araç menüsünden açılan araçlar: önce menü ve bulanık arka plan kapanır, sayfa yeniden
// görünür; araç sayfanın net görüntüsüyle açılır (damlalık o görüntüden renk okur).
async function openToolPanel(open: () => unknown) {
  if (body.classList.contains('overlay')) {
    closeOverlay()
    await new Promise((r) => setTimeout(r, 160))
  }
  open()
}

$('#star').onclick = () => api.tool('bookmark')

// ---------- Sayfada bul ----------

const findBox = $('#find')
const findQ = $<HTMLInputElement>('#find-q')

function openFind() {
  if (body.classList.contains('overlay')) closeOverlay()
  body.classList.add('finding')
  findBox.hidden = false
  findQ.focus()
  findQ.select()
  if (findQ.value) api.find(findQ.value, true, false)
}

function closeFind() {
  body.classList.remove('finding')
  findBox.hidden = true
  $('#find-count').textContent = ''
  api.stopFind()
}

findQ.oninput = () => {
  if (!findQ.value) $('#find-count').textContent = ''
  api.find(findQ.value, true, false)
}
findQ.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    api.find(findQ.value, !e.shiftKey, true)
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    closeFind()
  }
}
$('#find-next').onclick = () => api.find(findQ.value, true, true)
$('#find-prev').onclick = () => api.find(findQ.value, false, true)
$('#find-close').onclick = closeFind
api.onFindResult((active, matches) => {
  if (!findQ.value) return
  $('#find-count').textContent = matches ? `${active} / ${matches}` : 'Bulunamadı'
  findBox.classList.toggle('none', !matches)
})

// ---------- Ortam düzenleyici ----------

let draft: EnvGroupData[] = []
const DEFAULT_LABELS = ['Yerel', 'Test', 'Canlı']

async function loadEditor() {
  draft = (await api.getEnvironments()).map((g) => ({ name: g.name, urls: g.urls.map((u) => ({ ...u })) }))
  if (!draft.length) draft.push(emptyGroup())
  renderEditor()
}

function emptyGroup(): EnvGroupData {
  return { name: '', urls: DEFAULT_LABELS.map((label) => ({ label, url: '' })) }
}

function renderEditor() {
  const box = $('#env-groups')
  box.replaceChildren(
    ...draft.map((g, gi) => {
      const el = document.createElement('div')
      el.className = 'group'
      el.innerHTML =
        `<div class="gname"><input data-k="name" placeholder="Proje adı" value="${esc(g.name)}"><button class="icon-btn" data-remove title="Projeyi sil">${CLOSE}</button></div>` +
        g.urls
          .map(
            (u, ui) =>
              `<input data-k="label" data-i="${ui}" value="${esc(u.label)}"><input data-k="url" data-i="${ui}" placeholder="${['http://localhost:3000', 'https://test.ornek.com', 'https://ornek.com'][ui] ?? 'https://'}" value="${esc(u.url)}">`,
          )
          .join('')
      el.oninput = (e) => {
        const t = e.target as HTMLInputElement
        const i = Number(t.dataset.i)
        if (t.dataset.k === 'name') g.name = t.value
        if (t.dataset.k === 'label') g.urls[i].label = t.value
        if (t.dataset.k === 'url') g.urls[i].url = t.value
      }
      el.querySelector<HTMLButtonElement>('[data-remove]')!.onclick = () => {
        draft.splice(gi, 1)
        renderEditor()
      }
      return el
    }),
  )
}

$('#env-add').onclick = () => {
  draft.push(emptyGroup())
  renderEditor()
}
$('#env-cancel').onclick = loadEditor
$('#env-save').onclick = () => {
  const clean = draft
    .map((g) => ({
      name: g.name.trim() || 'Proje',
      urls: g.urls
        .map((u) => ({ label: u.label.trim(), url: u.url.trim().replace(/\/+$/, '') }))
        .filter((u) => u.label && u.url)
        .map((u) => ({ ...u, url: /^[a-z]+:\/\//i.test(u.url) ? u.url : (u.url.startsWith('localhost') ? 'http://' : 'https://') + u.url })),
    }))
    .filter((g) => g.urls.length >= 2)
  api.saveEnvironments(clean)
  const btn = $('#env-save')
  btn.textContent = 'Kaydedildi'
  setTimeout(() => (btn.textContent = 'Kaydet'), 1500)
}


// ---------- Tasarım: renk damlalığı ----------

let pick: { ctx: CanvasRenderingContext2D; scale: number; rect: Rect } | null = null
const loupe = $<HTMLCanvasElement>('#picker-loupe')
const loupeCtx = loupe.getContext('2d')!

async function openPicker() {
  hidePanels()
  // Görüntü sayfa gizlenmeden alınır; tam çözünürlük ve kayıpsız, renkler birebir çıksın
  const shot = await api.capturePage()
  if (!shot) return showToast('Bu sekmeden renk alınamıyor')
  if (!(await openOverlay(true))) return
  const run = overlayRun
  const img = new Image()
  img.src = shot.image
  await img.decode().catch(() => {})
  if (run !== overlayRun || !img.naturalWidth) return
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0)
  pick = { ctx, scale: img.naturalWidth / shot.rect.width, rect: shot.rect }
  body.classList.add('picking')
  place(pickerEl, shot.rect)
  pickerEl.hidden = false
  pickerEl.classList.remove('live')
}

function colorAt(e: MouseEvent) {
  if (!pick) return null
  const x = Math.floor((e.clientX - pick.rect.x) * pick.scale)
  const y = Math.floor((e.clientY - pick.rect.y) * pick.scale)
  const [r, g, b] = pick.ctx.getImageData(x, y, 1, 1).data
  const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()
  return { x, y, r, g, b, hex }
}

pickerEl.onmousemove = (e) => {
  const c = colorAt(e)
  if (!c || !pick) return
  pickerEl.classList.add('live')
  // 11 × 11 pikseli 12 kat büyüt; ortadaki seçilen piksel
  loupeCtx.imageSmoothingEnabled = false
  loupeCtx.fillStyle = '#000'
  loupeCtx.fillRect(0, 0, 132, 132)
  loupeCtx.drawImage(pick.ctx.canvas, c.x - 5, c.y - 5, 11, 11, 0, 0, 132, 132)
  loupeCtx.strokeStyle = 'rgba(0,0,0,.18)'
  loupeCtx.lineWidth = 1
  for (let i = 1; i < 11; i++) {
    loupeCtx.beginPath(); loupeCtx.moveTo(i * 12 + 0.5, 0); loupeCtx.lineTo(i * 12 + 0.5, 132); loupeCtx.stroke()
    loupeCtx.beginPath(); loupeCtx.moveTo(0, i * 12 + 0.5); loupeCtx.lineTo(132, i * 12 + 0.5); loupeCtx.stroke()
  }
  const light = c.r * 0.299 + c.g * 0.587 + c.b * 0.114 > 150
  loupeCtx.strokeStyle = light ? '#000' : '#fff'
  loupeCtx.lineWidth = 2
  loupeCtx.strokeRect(61, 61, 11, 11)
  $('#picker-sw').style.background = c.hex
  $('#picker-hex').textContent = c.hex
  $('#picker-rgb').textContent = `rgb(${c.r}, ${c.g}, ${c.b})`
  // Büyüteç imlecin sağ altında; kenara gelince öbür tarafa geçer
  const lx = e.clientX - pick.rect.x, ly = e.clientY - pick.rect.y
  const w = 150, h = 190
  const left = lx + 18 + w > pick.rect.width ? lx - 18 - w : lx + 18
  const top = ly + 18 + h > pick.rect.height ? ly - 18 - h : ly + 18
  for (const el of [loupe, $('#picker-tag')]) el.style.left = left + 'px'
  loupe.style.top = top + 'px'
  $('#picker-tag').style.top = top + 140 + 'px'
}

pickerEl.onclick = (e) => {
  const c = colorAt(e)
  if (!c) return
  api.copy(c.hex)
  closeOverlay()
  showToast(`${c.hex} kopyalandı · rgb(${c.r}, ${c.g}, ${c.b})`)
}

// ---------- Tasarım: renkler, yazı tipleri ve görseller ----------

const KIND: Record<string, string> = { text: 'Metin', bg: 'Arka plan', border: 'Kenarlık', svg: 'İkon' }

async function openDesign() {
  hidePanels()
  const data = await api.designSummary() // sayfa gizlenmeden önce okunur
  if (!(await openOverlay(true))) return
  body.classList.add('tool-open')
  const box = $('#design-body')
  $('#design-host').textContent = data ? data.host || data.url : ''
  if (!data) {
    box.innerHTML = '<p class="empty">Bu sayfanın renkleri okunamadı. Palet sadece web sayfalarında çalışır.</p>'
    placePanel(designPanel)
    return
  }
  const colors = data.colors
    .map((c) => `<button class="swatch" data-copy="${c.hex}" title="Kopyala"><i style="background:${c.hex}"></i><b>${c.hex}</b><span>${c.kinds.map((k) => KIND[k] ?? k).slice(0, 2).join(', ')}</span></button>`)
    .join('')
  const fonts = data.fonts
    .map((f) => {
      const sizes = f.sizes.length > 1 ? `${f.sizes[0]}–${f.sizes.at(-1)} px` : `${f.sizes[0]} px`
      return `<button class="font-row" data-copy="${esc(f.stack)}" title="font-family değerini kopyala">
        <span><b>${esc(f.family)}</b><span class="dim">${f.weights.join(', ')} · ${sizes}</span></span>
        <span class="tag">${f.web ? 'Web fontu' : 'Sistem'}</span></button>`
    })
    .join('')
  const images = data.images
    .map((im) => `<button class="img-tile" data-src="${esc(im.src)}" title="İndir"><span class="thumb"><img src="${esc(im.view)}" loading="lazy" alt="" /></span><span>${im.kind === 'svg' ? 'SVG' : im.w && im.h ? `${im.w} × ${im.h}` : im.kind === 'icon' ? 'Simge' : 'Görsel'}</span></button>`)
    .join('')
  box.innerHTML = `
    <div class="sec">Renkler <span class="dim">${data.colors.length}</span></div>
    <div class="sw-grid">${colors || '<p class="empty">Renk bulunamadı.</p>'}</div>
    <div class="sec">Yazı tipleri <span class="dim">${data.fonts.length}</span></div>
    <div class="font-list">${fonts || '<p class="empty">Yazı bulunamadı.</p>'}</div>
    <div class="sec">Görseller <span class="dim">${data.images.length}</span></div>
    <div class="img-grid">${images || '<p class="empty">Görsel bulunamadı.</p>'}</div>`
  box.querySelectorAll<HTMLImageElement>('.thumb img').forEach((img) => (img.onerror = () => img.closest('.img-tile')?.classList.add('broken')))
  placePanel(designPanel)
}

designPanel.addEventListener('click', (e) => {
  const t = e.target as HTMLElement
  const copy = t.closest<HTMLElement>('[data-copy]')
  if (copy) {
    api.copy(copy.dataset.copy!)
    showToast(`${copy.classList.contains('font-row') ? 'font-family' : copy.dataset.copy} kopyalandı`, undefined, 2500)
  }
  const img = t.closest<HTMLElement>('[data-src]')
  if (img) {
    api.download(img.dataset.src!)
    showToast('Görsel İndirilenler’e kaydediliyor', undefined, 2500)
  }
})

// ---------- Sayfadaki resim ve videolar ----------

let galleryItems: GalleryItem[] = []
let galleryShown: number[] = [] // süzgeçten geçenlerin sırası
let galleryKind: 'all' | 'image' | 'video' = 'all'
let gallerySmall = false
let galleryAt = -1 // büyütülen öğe
const galleryPicked = new Set<number>()

async function openGallery(src?: string) {
  hidePanels()
  const data = await api.gallery() // sayfa gizlenmeden önce okunur
  if (!(await openOverlay())) return
  galleryItems = data?.items ?? []
  galleryPicked.clear()
  galleryKind = 'all'
  gallerySmall = false
  $('#ga-host').textContent = data ? data.host : ''
  renderGallery(!data)
  galleryPanel.hidden = false
  const at = src ? galleryItems.findIndex((i) => i.src === src) : -1
  if (src) showMedia(at >= 0 ? at : galleryShown[0] ?? -1)
  else $('#ga-close').focus()
}

// Panel kapanınca videolar sussun, resimler bellekten çıksın
function closeGallery() {
  galleryItems = []
  galleryAt = -1
  $('#ga-view').hidden = true
  $('#gv-stage').replaceChildren()
  $('#ga-grid').replaceChildren()
}

const isSmall = (i: GalleryItem) => i.kind === 'image' && i.w > 0 && i.h > 0 && Math.max(i.w, i.h) < 80
const kindOf = (i: GalleryItem) => (i.kind === 'image' ? 'image' : 'video')

function renderGallery(unreadable = false) {
  const base = galleryItems.map((_, k) => k).filter((k) => gallerySmall || !isSmall(galleryItems[k]))
  const count = (k: string) => base.filter((i) => kindOf(galleryItems[i]) === k).length
  galleryShown = base.filter((i) => galleryKind === 'all' || kindOf(galleryItems[i]) === galleryKind)
  $('#ga-filter').innerHTML = ([['all', 'Hepsi', base.length], ['image', 'Resimler', count('image')], ['video', 'Videolar', count('video')]] as const)
    .map(([k, label, n]) => `<button data-k="${k}" class="${k === galleryKind ? 'on' : ''}" aria-pressed="${k === galleryKind}">${label} ${n}</button>`)
    .join('')
  const small = galleryItems.filter(isSmall).length
  $('#ga-small').hidden = !small
  $('#ga-small').textContent = `Küçükler ${small}`
  $('#ga-small').classList.toggle('on', gallerySmall)
  $('#ga-small').setAttribute('aria-pressed', String(gallerySmall))
  const grid = $('#ga-grid')
  grid.scrollTop = 0
  grid.innerHTML = galleryShown.length
    ? galleryShown
        .map((k) => {
          const i = galleryItems[k]
          const img = i.kind === 'image' ? i.view : i.poster
          const size = i.w && i.h ? `${i.w} × ${i.h}` : i.kind === 'image' ? 'Resim' : i.kind === 'audio' ? 'Ses' : 'Video'
          return `<div class="ga-item ${i.kind}" data-k="${k}"><button class="ga-open" aria-label="${esc(i.name || size)}, büyüt">${img ? `<img src="${esc(img)}" loading="lazy" decoding="async" alt="" />` : i.kind === 'video' && i.view ? `<video src="${esc(i.view)}" preload="metadata" muted tabindex="-1"></video>` : ''}${i.kind === 'image' ? '' : '<i class="ga-play"><svg viewBox="0 0 16 16"><path d="M5.500 3.500v9l7-4.500z" /></svg></i>'}</button>${
            i.src ? `<button class="ga-check" role="checkbox" aria-checked="${galleryPicked.has(k)}" aria-label="${esc(i.name || size)} seç"><svg viewBox="0 0 16 16"><path d="m4 8.400 2.700 2.700L12 5.600" /></svg></button>` : ''
          }<span title="${esc(i.name)}">${esc(i.name || size)}</span><em>${size}</em></div>`
        })
        .join('')
    : `<p class="empty">${unreadable ? 'Bu sayfa okunamadı. Galeri sadece web sayfalarında çalışır.' : 'Burada gösterilecek bir şey yok. Sayfayı biraz aşağı kaydırıp tekrar açmayı dene.'}</p>`
  // Açılmayan resimler listede boş kutu bırakmasın
  grid.querySelectorAll('img').forEach((img) => (img.onerror = () => img.closest('.ga-item')!.classList.add('broken')))
  updatePicked()
}

const pickable = () => galleryShown.filter((k) => galleryItems[k].src)
function updatePicked() {
  const all = pickable()
  const n = galleryPicked.size
  $('#ga-count').textContent = n ? `${n} öğe seçili` : 'Büyütmek için tıkla, indirmek için seç'
  $<HTMLButtonElement>('#ga-get').disabled = !n
  $('#ga-get').textContent = n > 1 ? `${n} öğeyi indir` : 'İndir'
  $<HTMLButtonElement>('#ga-all').disabled = !all.length
  $('#ga-all').textContent = all.length && all.every((k) => galleryPicked.has(k)) ? 'Seçimi kaldır' : 'Tümünü seç'
  $('#ga-grid').querySelectorAll<HTMLElement>('.ga-item').forEach((el) => {
    const on = galleryPicked.has(Number(el.dataset.k))
    el.classList.toggle('picked', on)
    el.querySelector('.ga-check')?.setAttribute('aria-checked', String(on))
  })
}

function getMedia(keys: number[]) {
  api.downloadMedia(keys.map((k) => galleryItems[k].src))
  showToast(keys.length > 1 ? `${keys.length} dosya indiriliyor` : 'İndirme başladı', undefined, 2500)
}

function showMedia(k: number) {
  const i = galleryItems[k]
  if (!i) return
  galleryAt = k
  const stage = $('#gv-stage')
  stage.className = ''
  const info = (w: number, h: number) => ($('#gv-info').textContent = [w && h ? `${w} × ${h}` : '', `${galleryShown.indexOf(k) + 1} / ${galleryShown.length}`].filter(Boolean).join(' · '))
  info(i.w, i.h)
  $('#gv-name').textContent = i.name || (i.kind === 'image' ? 'Resim' : 'Video')
  for (const id of ['#gv-copy', '#gv-open', '#gv-get']) $(id).hidden = !i.src || (id !== '#gv-get' && i.src.startsWith('data:'))
  if (i.kind === 'image') {
    const img = new Image()
    img.alt = i.name
    img.draggable = false
    img.onload = () => {
      // SVG gibi boyutu belli olmayanlar da görünür büyüklükte açılsın
      if (galleryAt === k) info(img.naturalWidth || i.w, img.naturalHeight || i.h)
      stage.classList.toggle('can-zoom', img.naturalWidth > stage.clientWidth || img.naturalHeight > stage.clientHeight)
    }
    img.onerror = () => galleryAt === k && (stage.innerHTML = '<p class="empty">Bu resim açılamadı.</p>')
    img.src = i.view
    stage.replaceChildren(img)
  } else if (i.view) {
    const v = document.createElement(i.kind)
    v.controls = true
    v.autoplay = true
    if (i.poster && v instanceof HTMLVideoElement) v.poster = i.poster
    v.onerror = () => galleryAt === k && (stage.innerHTML = '<p class="empty">Bu medya burada oynatılamıyor. İndirip açabilirsin.</p>')
    v.src = i.view
    stage.replaceChildren(v)
  } else {
    stage.innerHTML = `${i.poster ? `<img src="${esc(i.poster)}" alt="" />` : ''}<p class="empty">Bu video parça parça yayınlanıyor, sayfada izleyebilirsin.${state?.video ? '<button class="chip primary" id="gv-video">İndirme seçenekleri</button>' : ' İndirmek için indirme panelini aç (⌥⌘L).'}</p>`
    const b = document.getElementById('gv-video')
    if (b) b.onclick = () => openDownloads()
  }
  $('#ga-view').hidden = false
  $('#gv-back').focus()
}

function backToGrid() {
  $('#ga-view').hidden = true
  $('#gv-stage').replaceChildren()
  $(`.ga-item[data-k="${galleryAt}"] .ga-open`)?.focus()
  galleryAt = -1
}
function stepMedia(by: number) {
  const n = galleryShown.length
  if (n > 1) showMedia(galleryShown[(galleryShown.indexOf(galleryAt) + by + n) % n])
}

$('#ga-filter').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest<HTMLElement>('[data-k]')?.dataset.k
  if (!k) return
  galleryKind = k as typeof galleryKind
  galleryPicked.clear()
  renderGallery()
})
$('#ga-small').onclick = () => {
  gallerySmall = !gallerySmall
  galleryPicked.clear()
  renderGallery()
}
$('#ga-close').onclick = closeOverlay
$('#ga-grid').addEventListener('click', (e) => {
  const t = e.target as HTMLElement
  const k = Number(t.closest<HTMLElement>('.ga-item')?.dataset.k ?? -1)
  if (k < 0) return
  if (t.closest('.ga-check')) {
    if (!galleryPicked.delete(k)) galleryPicked.add(k)
    updatePicked()
  } else if (t.closest('.ga-open')) showMedia(k)
})
$('#ga-all').onclick = () => {
  const all = pickable()
  const clear = all.every((k) => galleryPicked.has(k))
  galleryPicked.clear()
  if (!clear) all.forEach((k) => galleryPicked.add(k))
  updatePicked()
}
$('#ga-get').onclick = () => {
  getMedia([...galleryPicked])
  galleryPicked.clear()
  updatePicked()
}
$('#gv-back').onclick = backToGrid
$('#gv-prev').onclick = () => stepMedia(-1)
$('#gv-next').onclick = () => stepMedia(1)
$('#gv-get').onclick = () => getMedia([galleryAt])
$('#gv-copy').onclick = () => {
  api.copy(galleryItems[galleryAt].src)
  showToast('Adres kopyalandı', undefined, 2500)
}
$('#gv-open').onclick = () => {
  const { src } = galleryItems[galleryAt]
  closeOverlay()
  api.newTab(src)
}
// Tıklayınca gerçek boyut, tıklanan nokta yerinde kalır; yine tıklayınca sığdır
$('#gv-stage').addEventListener('click', (e) => {
  const stage = $('#gv-stage')
  const img = e.target as HTMLElement
  if (img.tagName !== 'IMG' || !(stage.classList.contains('can-zoom') || stage.classList.contains('zoom'))) return
  const r = img.getBoundingClientRect()
  const fx = (e.clientX - r.left) / r.width
  const fy = (e.clientY - r.top) / r.height
  if (!stage.classList.toggle('zoom')) return
  stage.scrollTo(img.offsetWidth * fx - stage.clientWidth / 2, img.offsetHeight * fy - stage.clientHeight / 2)
})
// Esc önce büyütmeyi kapatır; oklar video denetimindeyken videoya kalır
document.addEventListener(
  'keydown',
  (e) => {
    if (galleryPanel.hidden || galleryAt < 0) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      backToGrid()
    }
    if ((e.target as HTMLElement).matches('video, audio')) return
    if (e.key === 'ArrowLeft') stepMedia(-1)
    if (e.key === 'ArrowRight') stepMedia(1)
  },
  true,
)

// ---------- Dönüştürücü ----------

const convQ = $<HTMLTextAreaElement>('#conv-q')

async function openConvert() {
  hidePanels()
  if (!(await openOverlay(true))) return
  body.classList.add('tool-open')
  placePanel(convPanel)
  renderConvert()
  convQ.focus()
  convQ.select()
}

function fromBase64(text: string): string | null {
  try {
    const norm = text.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')
    const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4)
    const bytes = Uint8Array.from(atob(pad), (c) => c.charCodeAt(0))
    const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return /[\u0000-\u0008\u000e-\u001f]/.test(out) ? null : out
  } catch {
    return null
  }
}

const toBase64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
const pretty = (text: string) => {
  try {
    const v = JSON.parse(text)
    return typeof v === 'object' && v ? JSON.stringify(v, null, 2) : null
  } catch {
    return null
  }
}

function when(ms: number) {
  const d = new Date(ms)
  const diff = (ms - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]
  const [unit, size] = units.find(([, s]) => Math.abs(diff) >= s) ?? ['second', 1]
  return `${d.toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'medium' })} (${rtf.format(Math.round(diff / size), unit)})\n${d.toISOString()}`
}

function convert(input: string): { title: string; value: string }[] {
  const t = input.trim()
  if (!t) return []
  const out: { title: string; value: string }[] = []

  // JWT: üç parça, ilk ikisi Base64 JSON
  const parts = t.split('.')
  if (parts.length === 3 && /^eyJ/.test(parts[0])) {
    const head = fromBase64(parts[0]), body = fromBase64(parts[1])
    if (head && body) {
      out.push({ title: 'JWT başlığı', value: pretty(head) ?? head })
      out.push({ title: 'JWT içeriği', value: pretty(body) ?? body })
      try {
        const claims = JSON.parse(body) as Record<string, unknown>
        const times = (['iat', 'nbf', 'exp'] as const)
          .filter((k) => typeof claims[k] === 'number')
          .map((k) => `${{ iat: 'Oluşturulma', nbf: 'Geçerlilik başı', exp: 'Bitiş' }[k]}: ${when((claims[k] as number) * 1000).split('\n')[0]}`)
        if (typeof claims.exp === 'number') times.push((claims.exp as number) * 1000 < Date.now() ? 'Durum: süresi dolmuş' : 'Durum: geçerli')
        if (times.length) out.push({ title: 'Zamanlar', value: times.join('\n') })
      } catch {}
      return out
    }
  }

  const json = pretty(t)
  if (json) {
    out.push({ title: 'JSON (düzenli)', value: json })
    out.push({ title: 'JSON (tek satır)', value: JSON.stringify(JSON.parse(t)) })
  }

  if (/^\d{10}(\d{3})?$/.test(t)) out.push({ title: 'Tarih', value: when(t.length === 13 ? Number(t) : Number(t) * 1000) })
  else if (/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/.test(t) && !Number.isNaN(Date.parse(t))) {
    const ms = Date.parse(t)
    out.push({ title: 'Unix zaman damgası', value: `${Math.floor(ms / 1000)} saniye\n${ms} milisaniye` })
  }

  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t)
      const params = [...u.searchParams].map(([k, v]) => `${k} = ${v}`)
      out.push({ title: 'Adres parçaları', value: [`Sunucu: ${u.host}`, `Yol: ${decodeURIComponent(u.pathname)}`, ...(params.length ? ['', ...params] : []), ...(u.hash ? ['', `Çapa: ${u.hash}`] : [])].join('\n') })
    } catch {}
  }
  if (/%[0-9a-f]{2}/i.test(t)) {
    try {
      out.push({ title: 'URL çözülmüş', value: decodeURIComponent(t.replace(/\+/g, ' ')) })
    } catch {}
  }

  if (!json && t.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(t) && !/^\d+$/.test(t)) {
    const dec = fromBase64(t)
    if (dec) out.push({ title: 'Base64 çözülmüş', value: pretty(dec) ?? dec })
  }

  out.push({ title: 'Base64 olarak', value: toBase64(t) })
  out.push({ title: 'URL kodlu', value: encodeURIComponent(t) })
  return out
}

function renderConvert() {
  const results = convert(convQ.value)
  const box = $('#conv-out')
  if (!results.length) {
    box.innerHTML = '<p class="empty">Yapıştırdığın şeyin türü kendiliğinden anlaşılır: token çözülür, zaman damgası tarihe çevrilir, JSON düzenlenir.</p>'
    return
  }
  box.innerHTML = results
    .map((r, i) => `<div class="conv-res"><div class="conv-h"><span>${esc(r.title)}</span><button data-i="${i}">Kopyala</button></div><pre>${esc(r.value)}</pre></div>`)
    .join('')
  box.querySelectorAll<HTMLButtonElement>('button[data-i]').forEach((b) => {
    b.onclick = () => {
      api.copy(results[Number(b.dataset.i)].value)
      b.textContent = 'Kopyalandı'
      setTimeout(() => (b.textContent = 'Kopyala'), 1200)
    }
  })
}

convQ.oninput = renderConvert


// ---------- Depolama ----------

type StoreKind = 'cookies' | 'local' | 'session'
let storeKind: StoreKind = 'cookies'
let storeItems: { key: string; value: string; meta?: string }[] = []
let storeOpen = '' // düzenlenen kaydın anahtarı; '\u0000yeni' yeni kayıt

async function openStorage(kind: StoreKind = storeKind) {
  hidePanels()
  if (!(await openOverlay(true))) return
  body.classList.add('tool-open')
  storeKind = kind
  $<HTMLInputElement>('#store-q').value = ''
  storeOpen = ''
  const tab = activeTab()
  $('#store-host').textContent = tab?.url && /^https?:/.test(tab.url) ? hostOf(tab.url) : ''
  await loadStore()
  placePanel(storePanel)
}

async function loadStore() {
  storePanel.querySelectorAll<HTMLButtonElement>('#store-seg button').forEach((b) => b.classList.toggle('on', b.dataset.kind === storeKind))
  const items = await api.readStore(storeKind)
  storeItems = items ?? []
  renderStore(items !== null)
}

function renderStore(ok = true) {
  const list = $('#store-list')
  const needle = $<HTMLInputElement>('#store-q').value.trim().toLocaleLowerCase('tr')
  $<HTMLButtonElement>('#store-clear').disabled = !storeItems.length
  $<HTMLButtonElement>('#store-add').disabled = !ok
  if (!ok) {
    list.innerHTML = '<p class="empty">Depolama sadece web sayfalarında açılır.</p>'
    return
  }
  const shown = storeItems.filter((i) => !needle || (i.key + ' ' + i.value).toLocaleLowerCase('tr').includes(needle))
  const editor = (key: string, value: string, isNew: boolean) => `
    <div class="st-edit">
      ${isNew ? '<input class="st-key" spellcheck="false" placeholder="Anahtar" />' : ''}
      <textarea class="st-val" spellcheck="false" placeholder="Değer">${esc(value)}</textarea>
      <div class="st-acts">
        <button data-a="save" class="primary">Kaydet</button>
        ${isNew ? '' : '<button data-a="copy">Kopyala</button><button data-a="remove" class="danger">Sil</button>'}
        <button data-a="cancel">Vazgeç</button>
      </div>
    </div>`
  let html = storeOpen === '\u0000yeni' ? `<div class="st-row open" data-key="\u0000yeni"><div class="st-k">Yeni kayıt</div>${editor('', '', true)}</div>` : ''
  html += shown
    .map((i) => `<div class="st-row${storeOpen === i.key ? ' open' : ''}" data-key="${esc(i.key)}">
        <div class="st-line"><span class="st-k">${esc(i.key)}</span><span class="st-v">${esc(i.value.slice(0, 200))}</span></div>
        ${i.meta ? `<div class="st-meta">${esc(i.meta)}</div>` : ''}
        ${storeOpen === i.key ? editor(i.key, i.value, false) : ''}
      </div>`)
    .join('')
  if (!html) html = `<p class="empty">${needle ? 'Eşleşen kayıt yok.' : storeKind === 'cookies' ? 'Bu site çerez bırakmamış.' : 'Bu sitede kayıt yok.'}</p>`
  list.innerHTML = html
  list.querySelector<HTMLTextAreaElement>('.st-row.open .st-key, .st-row.open .st-val')?.focus()
}

$('#store-list').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement
  const row = t.closest<HTMLElement>('.st-row')
  if (!row) return
  const key = row.dataset.key!
  const action = t.closest<HTMLElement>('[data-a]')?.dataset.a
  if (!action) {
    if (row.classList.contains('open') || t.closest('.st-edit')) return
    storeOpen = key
    return renderStore()
  }
  const val = row.querySelector<HTMLTextAreaElement>('.st-val')!.value
  if (action === 'cancel') {
    storeOpen = ''
    return renderStore()
  }
  if (action === 'copy') {
    api.copy(val)
    return showToast('Değer kopyalandı', undefined, 2000)
  }
  if (action === 'save') {
    const name = key === '\u0000yeni' ? row.querySelector<HTMLInputElement>('.st-key')!.value.trim() : key
    if (!name) return row.querySelector<HTMLInputElement>('.st-key')?.focus()
    await api.writeStore(storeKind, 'set', name, val)
    storeOpen = ''
    showToast(`${name} kaydedildi · sayfa yenilenince geçerli olur`, undefined, 2500)
  }
  if (action === 'remove') {
    await api.writeStore(storeKind, 'remove', key)
    storeOpen = ''
  }
  await loadStore()
})

$('#store-seg').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-kind]')
  if (!b) return
  storeKind = b.dataset.kind as StoreKind
  storeOpen = ''
  loadStore()
})
$<HTMLInputElement>('#store-q').oninput = () => renderStore()
$('#store-add').onclick = () => {
  storeOpen = '\u0000yeni'
  renderStore()
}
$('#store-clear').onclick = async () => {
  const btn = $<HTMLButtonElement>('#store-clear')
  // Geri alınamaz: ilk tıklama sorar, ikincisi siler
  if (!btn.classList.contains('armed')) {
    btn.classList.add('armed')
    btn.textContent = `${storeItems.length} kaydı sil?`
    setTimeout(() => {
      btn.classList.remove('armed')
      btn.textContent = 'Tümünü sil'
    }, 3000)
    return
  }
  btn.classList.remove('armed')
  btn.textContent = 'Tümünü sil'
  await api.writeStore(storeKind, 'clear')
  await loadStore()
}

// ---------- Sayfa bilgisi ----------

async function openInfo() {
  hidePanels()
  const data = await api.pageInfo() // sayfa gizlenmeden önce okunur
  if (!(await openOverlay(true))) return
  body.classList.add('tool-open')
  const box = $('#info-body')
  $('#info-host').textContent = data?.host ?? ''
  if (!data) {
    box.innerHTML = '<p class="empty">Sayfa bilgisi sadece web sayfalarında çalışır.</p>'
    return placePanel(infoPanel)
  }
  const { og, tags, structure: st, tech, speed, headers } = data
  const len = (s: string) => [...s].length
  const checks: [boolean, string, string][] = [
    [len(tags.title) >= 10 && len(tags.title) <= 60, 'Başlık', tags.title ? `${len(tags.title)} karakter${len(tags.title) > 60 ? ', aramada kesilir' : len(tags.title) < 10 ? ', çok kısa' : ''}` : 'yok'],
    [len(tags.description) >= 50 && len(tags.description) <= 160, 'Açıklama', tags.description ? `${len(tags.description)} karakter${len(tags.description) > 160 ? ', aramada kesilir' : len(tags.description) < 50 ? ', kısa' : ''}` : 'yok'],
    [st.h1.length === 1, 'H1', st.h1.length === 1 ? 'bir tane' : st.h1.length ? `${st.h1.length} tane, bir tane olmalı` : 'yok'],
    [st.noAlt === 0, 'Görsel açıklaması', st.images ? (st.noAlt ? `${st.noAlt} / ${st.images} görselde alt yok` : `${st.images} görselin hepsinde var`) : 'görsel yok'],
    [!!og.image, 'Paylaşım görseli', og.image ? 'var' : 'yok, paylaşınca görsel çıkmaz'],
    [!!tags.canonical, 'Canonical', tags.canonical ? 'var' : 'yok'],
    [!!tags.lang, 'Dil', tags.lang || 'belirtilmemiş'],
    [!!tags.viewport, 'Mobil görünüm', tags.viewport ? 'viewport var' : 'viewport yok'],
    [!/noindex/i.test(tags.robots), 'Arama motoru', /noindex/i.test(tags.robots) ? 'noindex: aramada çıkmaz' : 'dizinlenebilir'],
  ]
  const size = (b: number) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB')
  const server = [headers['server'], headers['x-powered-by']].filter(Boolean).join(' · ')
  const cdn = headers['cf-ray'] ? 'Cloudflare' : headers['x-vercel-id'] ? 'Vercel' : headers['x-nf-request-id'] ? 'Netlify' : ''
  const title = og.title || tags.title
  const desc = og.description || tags.description
  box.innerHTML = `
    <div class="sec">Paylaşım önizlemesi</div>
    <div class="og-card">
      ${og.image ? `<div class="og-img"><img src="${esc(og.image)}" alt="" /></div>` : '<div class="og-img none">Paylaşım görseli yok</div>'}
      <div class="og-text"><span class="og-host">${esc(data.host)}</span><b>${esc(title || '(başlık yok)')}</b><span>${esc(desc || '(açıklama yok)')}</span></div>
    </div>
    <div class="sec">Kontroller <span class="dim">${checks.filter((c) => c[0]).length} / ${checks.length}</span></div>
    <div class="checks">${checks.map(([ok, k, v]) => `<div class="check"><i class="${ok ? 'ok' : 'warn'}"></i><span>${k}</span><span class="dim">${esc(v)}</span></div>`).join('')}</div>
    <div class="sec">Teknolojiler</div>
    <div class="tech">${[...tech.map((t) => `<span><b>${esc(t.name)}</b> ${esc(t.kind)}</span>`), cdn && !tech.some((t) => t.name === cdn) ? `<span><b>${cdn}</b> Ağ</span>` : ''].join('') || '<p class="empty">Tanınan bir iz yok.</p>'}</div>
    ${server ? `<div class="kv"><span>Sunucu</span><span>${esc(server)}</span></div>` : ''}
    ${speed ? `<div class="sec">Yüklenme</div>
    <div class="speed">
      <div><b>${speed.ttfb} ms</b><span>İlk bayt</span></div>
      <div><b>${speed.dom} ms</b><span>Sayfa hazır</span></div>
      <div><b>${speed.load} ms</b><span>Tamamı</span></div>
      <div><b>${speed.requests}</b><span>İstek</span></div>
      <div><b>${size(speed.bytes)}</b><span>Aktarılan</span></div>
    </div>` : ''}
    <div class="sec">Etiketler</div>
    ${[['title', tags.title], ['description', tags.description], ['canonical', tags.canonical], ['og:title', og.title], ['og:type', og.type], ['twitter:card', og.card], ['robots', tags.robots], ['lang', tags.lang], ['charset', tags.charset], ['theme-color', tags.themeColor], ['h1', st.h1[0] ?? ''], ['bağlantı', `${st.links} (dış: ${st.external})`]]
      .filter(([, v]) => v)
      .map(([k, v]) => `<button class="kv" data-copy="${esc(v)}" title="Kopyala"><span>${k}</span><span>${esc(v)}</span></button>`)
      .join('')}`
  box.querySelector<HTMLImageElement>('.og-img img')?.addEventListener('error', (e) => {
    const holder = (e.target as HTMLElement).parentElement!
    holder.classList.add('none')
    holder.textContent = 'Paylaşım görseli yüklenemedi'
  })
  placePanel(infoPanel)
}

infoPanel.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]')
  if (!b) return
  api.copy(b.dataset.copy!)
  showToast('Kopyalandı', undefined, 1800)
})


// ---------- İndirilenler ----------

let dlList: DownloadInfo[] = []

const fmtSize = (b: number) => {
  const n = (v: number, d = 1) => v.toLocaleString('tr-TR', { maximumFractionDigits: d })
  if (b >= 1073741824) return n(b / 1073741824, 2) + ' GB'
  if (b >= 1048576) return n(b / 1048576) + ' MB'
  if (b >= 1024) return n(b / 1024, 0) + ' KB'
  return b + ' B'
}
const fmtTime = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} sa ${Math.round((s % 3600) / 60)} dk` : s >= 60 ? `${Math.floor(s / 60)} dk ${Math.round(s % 60)} sn` : `${Math.max(1, Math.round(s))} sn`)

const DL_ICONS: Record<string, string> = {
  start: '<svg viewBox="0 0 16 16"><path d="M5 3.2v9.6L12.5 8z" /></svg>',
  remove: '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /></svg>',
  pause: '<svg viewBox="0 0 16 16"><path d="M5.5 3.5v9M10.5 3.5v9" /></svg>',
  resume: '<svg viewBox="0 0 16 16"><path d="M5 3.2v9.6L12.5 8z" /></svg>',
  retry: '<svg viewBox="0 0 16 16"><path d="M12.5 8A4.5 4.5 0 1 1 11 4.6M12.5 2.5v3h-3" /></svg>',
  cancel: '<svg viewBox="0 0 16 16"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7" /></svg>',
  show: '<svg viewBox="0 0 16 16"><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" /></svg>',
}

async function openDownloads(auto = false) {
  // Kendiliğinden açılırken kullanıcının açtığı başka paneli kapatma
  if (auto && body.classList.contains('overlay')) return
  hidePanels()
  // Ekrandaki video, sayfa gizlenmeden önce okunmaya başlar
  const run = ++pageRun
  const tab = state?.tabs.find((t) => t.active)?.url ?? ''
  if (!auto) picked = ''
  if (!auto || (pageInfo && pageInfo.page !== tab.split('#')[0])) {
    pageInfo = null
    videoAsked = ''
    pageBusy = !!state?.media.length || /^https:\/\/(www\.)?instagram\.com\//.test(tab)
    api.pageVideos().catch(() => null).then((r) => {
      if (run !== pageRun) return
      pageInfo = r
      pageBusy = false
      if (!dlPanel.hidden) renderDownloads()
    })
  }
  dlList = await api.downloads()
  if (!(await openOverlay())) return
  renderDownloads()
  anchorPanel(dlPanel, $('#dl-btn').hidden ? $('#tools-btn') : $('#dl-btn'))
  dlPanel.hidden = false
  renderGraph()
}

// Dosya türü: simge ve renk (yeni türler "dosya" simgesini alır)
const DL_KINDS: [string, RegExp, string][] = [
  ['video', /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|mpe?g|ogv)$/i, '<rect x="2" y="3" width="12" height="10" rx="1.8" /><path d="M6.800 6v4l3.200-2z" />'],
  ['audio', /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma)$/i, '<circle cx="4.700" cy="11.500" r="1.900" /><circle cx="11.300" cy="10.200" r="1.900" /><path d="M6.600 11.500V4.200l6.600-1.400v7.400" />'],
  ['image', /\.(jpe?g|png|gif|webp|avif|svg|heic|bmp|tiff?|psd)$/i, '<rect x="2" y="3" width="12" height="10" rx="1.800" /><circle cx="5.600" cy="6.300" r="1.100" /><path d="m3 12 3.600-3.400 2.200 2 2-1.800 3 2.700" />'],
  ['doc', /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|txt|csv|epub|rtf|pages|numbers|key)$/i, '<path d="M9.500 2h-5A1.500 1.500 0 0 0 3 3.500v9A1.500 1.500 0 0 0 4.500 14h7a1.500 1.500 0 0 0 1.500-1.500v-7zM9.500 2v3.500H13M5.700 8.500h4.600M5.700 11h3" />'],
  ['zip', /\.(zip|rar|7z|tar|t?gz|bz2|xz|zst)$/i, '<path d="M2.500 6h11v6a1.500 1.500 0 0 1-1.500 1.500H4A1.500 1.500 0 0 1 2.500 12zM2 3h12v3H2zM6.500 8.700h3" />'],
  ['app', /\.(dmg|pkg|exe|msi|deb|rpm|appimage|apk|iso)$/i, '<path d="m8 1.900 5.300 3v6.200L8 14.100l-5.300-3V4.900zM2.900 5 8 8l5.100-3M8 8v6" />'],
]
const DL_FILE = '<path d="M9.500 2h-5A1.500 1.500 0 0 0 3 3.500v9A1.500 1.500 0 0 0 4.500 14h7a1.500 1.500 0 0 0 1.500-1.500v-7zM9.500 2v3.500H13" />'

const overall = (live: DownloadInfo[]) => {
  const total = live.reduce((s, d) => s + d.total, 0)
  return total ? Math.min(1, live.reduce((s, d) => s + (d.total ? d.received : 0), 0) / total) : 0
}

function ago(t: number) {
  const min = Math.floor((Date.now() - t) / 60_000)
  if (min < 1) return 'az önce'
  if (min < 60) return `${min} dk önce`
  if (min < 1440) return `${Math.floor(min / 60)} sa önce`
  return new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' })
}

// Son bir dakikanın toplam hızı; panel kapalıyken de birikir
const SPEED_POINTS = 60
let speeds: number[] = []
setInterval(() => {
  const live = dlList.filter((d) => d.state === 'progress')
  if (!live.length) {
    speeds = []
    return
  }
  speeds = [...speeds, live.reduce((s, d) => s + d.speed, 0)].slice(-SPEED_POINTS)
  if (!dlPanel.hidden) renderGraph()
}, 1000)

function renderGraph() {
  const max = Math.max(1, ...speeds) * 1.15
  // İlk saniyelerde eğri köşede kalmasın: en az 12 saniyelik aralık, dolunca bir dakikaya uzar
  const span = Math.max(12, speeds.length - 1)
  const x = (i: number) => 200 - ((speeds.length - 1 - i) / span) * 200
  const y = (v: number) => 43 - (v / max) * 40
  // Noktalar arası yumuşak eğri: her adımda yatay kontrol noktaları
  const line = speeds.map((v, i) => (i ? `C${(x(i - 1) + x(i)) / 2} ${y(speeds[i - 1])} ${(x(i - 1) + x(i)) / 2} ${y(v)} ${x(i)} ${y(v)}` : `M${x(0)} ${y(v)}`)).join('')
  const graph = $('#dl-graph')
  graph.querySelector('.line')!.setAttribute('d', line)
  graph.querySelector('.fill')!.setAttribute('d', speeds.length > 1 ? `${line}L200 44L${x(0)} 44Z` : '')
}

const DL_RANK: Record<DownloadInfo['state'], number> = { progress: 0, queued: 1, paused: 1, failed: 2, done: 2, canceled: 2 }

function renderDownloads() {
  renderVideo()
  renderMedia()
  const active = dlList.filter((d) => d.state === 'progress')
  const waiting = dlList.filter((d) => d.state === 'queued').length
  const speed = active.reduce((s, d) => s + d.speed, 0)
  const left = active.reduce((s, d) => s + Math.max(0, d.total - d.received), 0)
  $('#dl-sub').textContent = active.length ? `${active.length} dosya iniyor${waiting ? `, ${waiting} sırada` : ''}` : dlList.length ? 'Şu an inen dosya yok' : ''
  $('#dl-live').hidden = !active.length
  $('#dl-speed').textContent = `${fmtSize(speed)}/sn`
  $('#dl-left').textContent = speed && left ? `${fmtTime(left / speed)} kaldı` : ''
  $<HTMLButtonElement>('#dl-clear').disabled = !dlList.some((d) => d.state === 'done' || d.state === 'failed' || d.state === 'canceled')

  const list = $('#dl-list')
  if (!dlList.length) {
    list.innerHTML = '<p class="empty">Henüz bir şey indirmedin. Büyük dosyalar birden çok bağlantıyla parça parça iner, durdurup kaldığın yerden devam edebilirsin.</p>'
    return
  }
  list.querySelector('.empty')?.remove()
  // Satırlar yerinde güncellenir: animasyonlar kesilmez, odak ve imleç kaybolmaz
  const rows = new Map(Array.from(list.querySelectorAll<HTMLElement>('.dl-row')).map((r) => [Number(r.dataset.id), r]))
  const sorted = dlList.slice().sort((a, b) => DL_RANK[a.state] - DL_RANK[b.state])
  sorted.forEach((d, i) => {
    const row = rows.get(d.id) ?? newRow(d)
    rows.delete(d.id)
    updateRow(row, d)
    if (list.children[i] !== row) list.insertBefore(row, list.children[i] ?? null)
  })
  for (const old of rows.values()) old.remove()
}

function newRow(d: DownloadInfo) {
  const row = document.createElement('div')
  row.dataset.id = String(d.id)
  row.className = 'dl-row'
  row.innerHTML = `<span class="dl-ico"><svg class="kind" viewBox="0 0 16 16"></svg><svg class="tick" viewBox="0 0 16 16"><path d="m4 8.400 2.700 2.700L12 5.600" pathLength="1" /></svg></span>
    <div class="dl-main"><div class="dl-top"><button class="dl-name"></button><b class="dl-num"></b></div><div class="dl-map"></div><div class="dl-meta"></div></div>
    <div class="dl-acts"></div>`
  return row
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}

function updateRow(row: HTMLElement, d: DownloadInfo) {
  const part = <T extends HTMLElement = HTMLElement>(q: string) => row.querySelector<T>(q)!
  const before = row.dataset.state
  const name = part<HTMLButtonElement>('.dl-name')
  if (name.textContent !== d.name) {
    name.textContent = d.name
    const kind = DL_KINDS.find(([, re]) => re.test(d.name))
    part('.dl-ico').dataset.kind = kind?.[0] ?? 'file'
    row.querySelector('.kind')!.innerHTML = kind?.[2] ?? DL_FILE
  }
  name.title = d.url
  name.dataset.a = d.state === 'done' && d.exists ? 'open' : ''
  name.tabIndex = name.dataset.a ? 0 : -1

  const pct = d.total ? Math.min(1, d.received / d.total) : 0
  const moving = d.state === 'progress' || d.state === 'paused'
  setText(part('.dl-num'), moving && d.total ? `%${Math.floor(pct * 100)}` : '')

  const size = `${fmtSize(d.received)}${d.total ? ' / ' + fmtSize(d.total) : ''}`
  const host = hostOf(d.url)
  setText(
    part('.dl-meta'),
    {
      progress: () => `${fmtSize(d.speed)}/sn · ${size}${d.speed && d.total ? ` · ${fmtTime((d.total - d.received) / d.speed)} kaldı` : ''}`,
      queued: () => 'Sırada bekliyor',
      paused: () => `Durduruldu · ${size}`,
      done: () => (d.exists ? `${fmtSize(d.total || d.received)} · ${host} · ${ago(d.finished)}` : 'Dosya taşınmış ya da silinmiş'),
      failed: () => `İndirilemedi${d.error ? ' · ' + d.error : ''}`,
      canceled: () => 'İptal edildi',
    }[d.state](),
  )
  row.title = d.state === 'progress' && d.connections > 1 ? `${d.connections} bağlantıyla iniyor` : ''

  // Parça haritası: her bağlantının indirdiği yer. Boyut bilinmiyorsa akan tek çubuk.
  const map = part('.dl-map')
  if (moving) {
    const parts = d.parts.length ? d.parts : [{ from: 0, to: 1, done: d.total ? pct : 1, live: d.state === 'progress' }]
    while (map.children.length > parts.length) map.lastChild!.remove()
    while (map.children.length < parts.length) map.append(Object.assign(document.createElement('span'), { innerHTML: '<i></i>' }))
    parts.forEach((p, i) => {
      const el = map.children[i] as HTMLElement
      el.style.flexGrow = String(Math.max(0.004, p.to - p.from))
      el.className = p.done === 1 ? 'full' : p.live ? 'live' : ''
      ;(el.firstChild as HTMLElement).style.width = (p.done * 100).toFixed(1) + '%'
    })
    map.classList.toggle('unknown', !d.total && d.state === 'progress')
  }

  if (before === d.state) return
  row.dataset.state = d.state
  row.className = `dl-row ${d.state}`
  // Panel açıkken biten dosya: çubuk tamamlanır, simge onay işaretine döner, sonra satır sakinleşir
  if (d.state === 'done' && before === 'progress') {
    map.innerHTML = '<span class="full"><i style="width:100%"></i></span>'
    row.classList.add('just-done')
    setTimeout(() => row.classList.remove('just-done'), 1800)
  }
  const acts: [string, string][] = {
    progress: [['pause', 'Durdur'], ['cancel', 'İptal']],
    queued: [['start', 'Beklemeden başlat'], ['cancel', 'İptal']],
    paused: [['resume', 'Devam et'], ['cancel', 'İptal']],
    done: [['show', 'Klasörde göster'], ['remove', 'Listeden kaldır']],
    failed: [['retry', 'Tekrar dene'], ['remove', 'Listeden kaldır']],
    canceled: [['remove', 'Listeden kaldır']],
  }[d.state] as [string, string][]
  part('.dl-acts').innerHTML = acts.map(([a, label]) => `<button data-a="${a}" title="${label}" aria-label="${esc(d.name)}: ${label}">${DL_ICONS[a]}</button>`).join('')
}

// YouTube videosu: önce araç açılır, sonra kaliteler listelenir
let videoAsked = '' // kaliteleri istenen adres
let videoData: Awaited<ReturnType<typeof api.videoDetails>> | null = null
let videoHtml = ''
let pageInfo: PageVideos | null = null // YouTube dışındaki sayfalarda bulunan videolar
let pageBusy = false
let pageRun = 0
let picked = ''
let quality = { video: '', label: '' } // bu videoda elle seçilen kalite
// Kartta gösterilen video
const currentVideo = () => state?.video || (pageInfo ? picked || pageInfo.tool || pageInfo.list[0]?.url : '') || ''
const needsTool = () => !!state?.video || (!!pageInfo?.tool && currentVideo() === pageInfo.tool)
// Son seçilen kalite hatırlanır; bu videoda yoksa ona en yakın düşük kalite
function chosenVideo(options: VideoChoice[]) {
  const want = localStorage.getItem('video-kalite') ?? '1080p'
  const sound = options.find((o) => o.audio)
  if (want === 'ses' && sound) return sound
  const height = (label: string) => (label === '4K' ? 2160 : parseInt(label))
  const videos = options.filter((o) => !o.audio)
  const own = quality.video === videoAsked && videos.find((o) => o.label === quality.label)
  // Her oynatıcının açmadığı biçimler ancak bilerek seçilince (4K ve 1440p seçimi hatırlanır)
  const exact = videos.find((o) => o.label === want && (!o.note || height(want) > 1080))
  const safe = videos.filter((o) => !o.note)
  const from = safe.length ? safe : videos
  return own || exact || (from.find((o) => height(o.label) <= height(want)) ?? from.at(-1) ?? options[0])
}

// ---------- Kesit ----------

let clip: { url: string; start: number; end: number } | null = null
const videoLength = () => (videoData && !('error' in videoData) ? videoData.duration : 0)
// 65.5 → "1:05,5"
function clipText(s: number) {
  const t = Math.round(s * 10) / 10
  const h = Math.floor(t / 3600)
  const m = Math.floor(t / 60) % 60
  const [whole, tenth] = (t % 60).toFixed(1).split('.')
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${whole.padStart(2, '0')}${tenth === '0' ? '' : ',' + tenth}`
}
// "1:05", "1:02:03,5" ya da "95" → saniye; anlaşılmazsa null
function clipSeconds(text: string) {
  const m = text.trim().replace(',', '.').match(/^(?:(?:(\d+):)?(\d{1,3}):)?(\d{1,5}(?:\.\d+)?)$/)
  if (!m || (m[2] && Number(m[3]) >= 60) || (m[1] && Number(m[2]) >= 60)) return null
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3])
}
async function toggleClip() {
  if (clip) clip = null
  else {
    const url = currentVideo()
    const length = videoLength()
    const at = Math.floor(await api.videoTime())
    if (currentVideo() !== url || !length) return
    const start = at < length - 1 ? at : 0
    clip = { url, start, end: Math.min(length, start + 30) }
  }
  renderVideo()
}
function setClip(which: 'start' | 'end', value: number) {
  if (!clip) return
  const length = videoLength()
  if (which === 'start') {
    clip.start = Math.max(0, Math.min(value, length - 1))
    if (clip.end < clip.start + 1) clip.end = Math.min(length, clip.start + 1)
  } else {
    clip.end = Math.max(1, Math.min(value, length))
    if (clip.start > clip.end - 1) clip.start = Math.max(0, clip.end - 1)
  }
  syncClip()
}
// Değerler yerinde güncellenir; sürüklenen tutamak yeniden çizilip elden kaçmasın
function syncClip() {
  if (!videoData || 'error' in videoData) return
  const o = chosenVideo(videoData.options)
  const box = $('#dl-video')
  const size = box.querySelector<HTMLElement>('.dv-get span')
  if (size) setText(size, clip && o.size ? `yaklaşık ${fmtSize((o.size * (clip.end - clip.start)) / videoLength())}` : o.size ? fmtSize(o.size) : '')
  if (!clip) return
  for (const k of ['start', 'end'] as const) {
    const range = box.querySelector<HTMLInputElement>(`.dv-range [data-r="${k}"]`)
    const field = box.querySelector<HTMLInputElement>(`.dv-times [data-f="${k}"]`)
    if (!range || !field) return
    range.value = String(clip[k])
    range.setAttribute('aria-valuetext', clipText(clip[k]))
    if (document.activeElement !== field) field.value = clipText(clip[k])
  }
  const track = box.querySelector<HTMLElement>('.dv-range')!
  track.style.setProperty('--a', (clip.start / videoLength()) * 100 + '%')
  track.style.setProperty('--b', (clip.end / videoLength()) * 100 + '%')
  const long = Math.round((clip.end - clip.start) * 10) / 10
  setText(box.querySelector('.dv-length')!, long < 60 ? `${String(long).replace('.', ',')} sn` : fmtTime(long))
}
$('#dl-video').addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.r) setClip(el.dataset.r as 'start' | 'end', Number(el.value))
})
$('#dl-video').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement
  const s = el.dataset.f ? clipSeconds(el.value) : null
  if (s !== null) setClip(el.dataset.f as 'start' | 'end', s)
  if (el.dataset.f && clip) el.value = clipText(clip[el.dataset.f as 'start' | 'end'])
})
$('#dl-video').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.target as HTMLElement).dataset.f) (e.target as HTMLElement).blur()
})

async function askVideo(url: string) {
  videoAsked = url
  videoData = null
  renderVideo()
  const d = await api.videoDetails(url)
  if (videoAsked !== url) return
  videoData = d
  if (!dlPanel.hidden) renderVideo()
}
function renderVideo() {
  const url = currentVideo()
  const tool = state?.videoTool
  const box = $('#dl-video')
  const waiting = !url && pageBusy ? 'Sayfadaki videoya bakılıyor' : !url ? (pageInfo?.note ?? '') : ''
  box.hidden = !url && !waiting
  if (waiting) box.innerHTML = videoHtml = `<p>${esc(waiting)}</p>${pageBusy ? '<div class="dv-bar wait"><i style="width:100%"></i></div>' : ''}`
  if (!url || !tool) return
  if (videoAsked && videoAsked !== url) {
    videoAsked = ''
    videoData = null
  }
  if (clip && clip.url !== url) clip = null
  let html = ''
  if (needsTool() && !tool.enabled) html = '<p>Bu videoyu indirmek için açık kaynak yt-dlp aracı gerekiyor. Bir kez iner, istediğinde Ayarlar’dan silebilirsin. Kendi videoların ve indirme iznin olanlar için kullan.</p><button class="chip primary" data-v="on">Aracı kur</button>'
  else if (needsTool() && tool.status === 'downloading') html = `<p>${esc(tool.step)}</p><div class="dv-bar${tool.progress >= 100 ? ' wait' : ''}"><i style="width:${tool.progress}%"></i></div>`
  else if (needsTool() && tool.status === 'error') html = `<p>Araç kurulamadı: ${esc(tool.error)}</p><button class="chip" data-v="on">Tekrar dene</button>`
  else if (!videoAsked) {
    askVideo(url)
    return
  } else if (!videoData) html = '<p>Kaliteler alınıyor</p><div class="dv-bar wait"><i style="width:100%"></i></div>'
  else if ('error' in videoData) html = `<p>${esc(videoData.error)}</p><button class="chip" data-v="retry">Tekrar dene</button>`
  else {
    const { options, title, duration, thumb } = videoData
    const videos = options.filter((o) => !o.audio)
    const o = chosenVideo(options)
    const warning = !o.audio && o.note ? `${o.label} QuickTime’da açılmayabilir, Light ya da VLC ile izle` : ''
    html = `<div class="dv-top">${thumb ? `<img src="${esc(thumb)}" alt="" />` : ''}<div><b title="${esc(title)}">${esc(title)}</b>${duration ? `<span>${fmtTime(duration)}</span>` : ''}</div></div>
      ${options.length > 1 ? `<div class="seg dv-seg" role="group" aria-label="Kalite">${videos.map((v) => `<button data-q="${v.label}" class="${v === o ? 'on' : ''}" aria-pressed="${v === o}">${v.label}</button>`).join('')}${options.some((v) => v.audio) ? `<button data-q="ses" class="${o.audio ? 'on' : ''}" aria-pressed="${o.audio}">Ses</button>` : ''}</div>` : ''}
      ${duration >= 2 ? `<div class="dv-cut">Sadece bir bölümünü indir <button class="switch" data-v="clip" role="switch" aria-checked="${!!clip}" aria-label="Sadece bir bölümünü indir"></button></div>` : ''}
      ${clip ? `<div class="dv-range"><input type="range" data-r="start" min="0" max="${duration}" step="1" aria-label="Başlangıç" /><input type="range" data-r="end" min="0" max="${duration}" step="1" aria-label="Bitiş" /></div>
      <div class="dv-times"><input data-f="start" aria-label="Başlangıç zamanı" spellcheck="false" autocomplete="off" /><span class="dv-length"></span><input data-f="end" aria-label="Bitiş zamanı" spellcheck="false" autocomplete="off" /></div>` : ''}
      <button class="dv-get" data-id="${esc(o.id)}">İndir <span></span></button>
      ${warning ? `<p class="dv-note">${esc(warning)}</p>` : ''}`
  }
  if (html === videoHtml) return syncClip()
  const old = document.activeElement as HTMLElement | null
  const focus = old?.dataset.q ? `[data-q="${old.dataset.q}"]` : old?.dataset.v === 'clip' ? '[data-v="clip"]' : ''
  box.innerHTML = videoHtml = html
  syncClip()
  if (focus) box.querySelector<HTMLElement>(focus)?.focus()
}
$('#dl-video').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button')
  if (!b || !currentVideo()) return
  if (b.dataset.v === 'on') api.tool('video-tool', 'on')
  if (b.dataset.v === 'retry') askVideo(currentVideo())
  if (b.dataset.v === 'clip') toggleClip()
  if (b.dataset.q) {
    localStorage.setItem('video-kalite', b.dataset.q)
    quality = { video: videoAsked, label: b.dataset.q }
    renderVideo()
  }
  if (b.dataset.id) {
    api.downloadVideo(currentVideo(), b.dataset.id, clip ? { start: clip.start, end: clip.end } : undefined)
    $('#dl-list').scrollTop = 0
  }
})

// Sayfadaki diğer videolar: seçilen, yukarıdaki karta geçer
let mediaHtml = ''
function renderMedia() {
  const list = (pageInfo?.list ?? []).filter((m) => m.url !== currentVideo())
  const box = $('#dl-media')
  box.hidden = !list.length || !!state?.video
  const html =
    '<h3>Bu sayfadaki diğerleri</h3>' +
    list
      .map((m) => `<div class="dl-media-row">${m.poster ? `<img class="dl-thumb" src="${esc(m.poster)}" alt="" />` : ''}<div class="dl-main"><div class="dl-name" title="${esc(m.name)}">${esc(m.name.replace(/\.\w{2,4}$/, ''))}</div>${m.size ? `<div class="dl-meta">${fmtSize(m.size)}</div>` : ''}</div><button class="chip" data-pick="${esc(m.url)}" aria-label="${esc(m.name)}: seç">Seç</button></div>`)
      .join('')
  if (html !== mediaHtml) box.innerHTML = mediaHtml = html
}
$('#dl-media').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]')
  if (!b) return
  picked = b.dataset.pick!
  renderVideo()
  renderMedia()
  $('#dl-video').scrollIntoView({ block: 'nearest' })
})

function toggleAddForm(open: boolean) {
  $('#dl-form').hidden = !open
  $('#dl-add').setAttribute('aria-expanded', String(open))
  $('#dl-form-msg').textContent = ''
  if (open) $('#dl-urls').focus()
}
$('#dl-add').onclick = () => toggleAddForm($('#dl-form').hidden)
$('#dl-form').onsubmit = (e) => {
  e.preventDefault()
  const box = $<HTMLTextAreaElement>('#dl-urls')
  const lines = box.value.split(/\s+/).filter(Boolean)
  const good = lines.filter((l) => /^https?:\/\/./i.test(l) && URL.canParse(l))
  const bad = lines.filter((l) => !good.includes(l))
  if (good.length) api.addDownloads(Array.from(new Set(good)), false)
  box.value = bad.join('\n')
  if (lines.length && !bad.length) return toggleAddForm(false)
  $('#dl-form-msg').textContent = lines.length ? `${bad.length} adres geçerli değil, https:// ile başlamalı` : 'Önce bir adres yapıştır'
}
$('#dl-settings').onclick = () => openSettings('downloads')

$('#dl-list').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')
  const row = (e.target as HTMLElement).closest<HTMLElement>('.dl-row')
  if (!b || !row || !b.dataset.a) return
  api.downloadAction(Number(row.dataset.id), b.dataset.a as Parameters<typeof api.downloadAction>[1])
})
$('#dl-folder').onclick = () => api.openDownloadsFolder()
$('#dl-clear').onclick = () => api.clearDownloads()
$('#dl-btn').onclick = () => openDownloads()

let btnTimer = 0
function updateDlButton() {
  const btn = $('#dl-btn')
  const media = state?.media.length ?? 0
  const active = dlList.filter((d) => d.state === 'progress')
  const p = overall(active)
  const video = !!state?.video
  btn.hidden = !dlList.length && !media && !video
  btn.classList.toggle('media', media > 0 || video)
  btn.classList.toggle('busy', active.length > 0)
  btn.classList.toggle('unknown', active.length > 0 && !active.some((d) => d.total))
  const known = active.some((d) => d.total)
  $('#dl-pct').hidden = !known
  setText($('#dl-pct'), known ? `%${Math.floor(p * 100)}` : '')
  btn.title = active.length
    ? `${active.length} dosya iniyor, ${fmtSize(active.reduce((s, d) => s + d.speed, 0))}/sn (⌥⌘L)`
    : video
      ? 'Bu videoyu indir (⌥⌘L)'
    : media
      ? `İndirilenler, bu sayfada ${media} video ya da ses var (⌥⌘L)`
      : 'İndirilenler (⌥⌘L)'
  $('#dl-ring').style.strokeDasharray = `${known ? Math.max(2, p * 100) : 25} 100`
}

// Araç çubuğundaki düğmenin kısa anı: başlarken ok düşer, bitince onay işareti çizilir
function flashDlButton(kind: 'start' | 'finish') {
  const btn = $('#dl-btn')
  btn.classList.remove('start', 'finish')
  void btn.offsetWidth // animasyon baştan başlasın
  btn.classList.add(kind)
  clearTimeout(btnTimer)
  btnTimer = window.setTimeout(() => btn.classList.remove('start', 'finish'), kind === 'finish' ? 2200 : 700)
}

api.onDownloads((list) => {
  const old = new Map(dlList.map((d) => [d.id, d.state]))
  const finished = list.some((d) => d.state === 'done' && old.has(d.id) && old.get(d.id) !== 'done')
  const started = list.some((d) => !old.has(d.id) && (d.state === 'progress' || d.state === 'queued'))
  dlList = list
  updateDlButton()
  if (finished && !list.some((d) => d.state === 'progress')) flashDlButton('finish')
  else if (started) flashDlButton('start')
  if (!dlPanel.hidden) renderDownloads()
})
api.downloads().then((list) => {
  dlList = list
  updateDlButton()
})

// ---------- Bildirim ----------

let toastTimer = 0
function showToast(text: string, action?: { id: string; label: string; run?: () => void }, duration = 4500) {
  const toast = $('#toast')
  $('#toast-text').textContent = text
  const btn = $<HTMLButtonElement>('#toast-action')
  btn.textContent = action?.label ?? ''
  btn.onclick = () => {
    if (action?.run) action.run()
    else if (action) api.toastAction(action.id)
    toast.hidden = true
  }
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.hidden = true), duration)
}
api.onToast(showToast)

// ---------- Ana süreçten gelenler ----------

api.onState(render)
api.onState(() => {
  updateDlButton()
  if (dlPanel.hidden) return
  renderVideo()
  renderMedia()
})
api.onCommand((cmd) => {
  if (cmd.type === 'palette') openPalette(cmd.text, cmd.newTab, false, cmd.at)
  if (cmd.type === 'tools') openTools()
  if (cmd.type === 'settings') openSettings()
  if (cmd.type === 'find') openFind()
  if (cmd.type === 'kalkan') openKalkan()
  if (cmd.type === 'vpn') openVpn()
  if (cmd.type === 'tor') openTor()
  if (cmd.type === 'passwords') openPasswords()
  if (cmd.type === 'import') openImport()
  if (cmd.type === 'picker') openPicker()
  if (cmd.type === 'design') openDesign()
  if (cmd.type === 'convert') openConvert()
  if (cmd.type === 'storage') openStorage()
  if (cmd.type === 'info') openInfo()
  if (cmd.type === 'downloads') openDownloads(cmd.auto)
  if (cmd.type === 'gallery') openGallery(cmd.src)
})

backBtn.onclick = () => api.back()
forwardBtn.onclick = () => api.forward()
reloadBtn.onclick = () => (reloadBtn.classList.contains('loading') ? api.stop() : api.reload())
