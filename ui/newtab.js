// Yeni sekme sayfası: saat, arama, kısayollar ve Kalkan özeti.
// Veri ve tercihler window.light köprüsünden gelir (src/newtab-preload.ts); gizli pencerede köprü yoktur.
// Özelleştirme paneli newtab-custom.js, rapor newtab-report.js içinde.

if (location.search.includes('incognito')) document.documentElement.classList.add('incognito')
if (location.search.includes('tor')) document.documentElement.classList.add('tor')
if (!navigator.platform.startsWith('Mac')) document.getElementById('mod').textContent = 'Ctrl'

const $ = (id) => document.getElementById(id)
const nf = new Intl.NumberFormat('tr-TR')
let data = null // { prefs, photo, sites, stats, kalkan }

function tick() {
  const now = new Date()
  $('time').textContent = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
  $('date').textContent = now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' })
  const h = now.getHours()
  $('greet').textContent = data?.prefs.name ? `${h < 5 ? 'İyi geceler' : h < 12 ? 'Günaydın' : h < 18 ? 'İyi günler' : 'İyi akşamlar'}, ${data.prefs.name}` : ''
  if (!data || data.prefs.background === 'gun') sky(h + now.getMinutes() / 60)
}

// Saate göre ışığın rengi ve yeri. Renkler saatler arasında yumuşakça karışır.
const SKY = [[0, '#3f4fb5'], [5, '#5a4bb0'], [7, '#d0705a'], [9, '#d3a062'], [12, '#5f9ad0'], [16, '#74a0c4'], [18, '#dd8a45'], [20, '#b4516f'], [22, '#5a4bb0'], [24, '#3f4fb5']]
function sky(h) {
  const i = SKY.findIndex(([at]) => at > h)
  const [a, from] = SKY[i - 1]
  const [b, to] = SKY[i]
  const day = h >= 5 && h < 22
  const root = document.documentElement.style
  root.setProperty('--sky', `color-mix(in oklab, ${to} ${Math.round(((h - a) / (b - a)) * 100)}%, ${from})`)
  root.setProperty('--sun-x', day ? `${Math.round(8 + ((h - 5) / 17) * 84)}%` : '50%')
}

// Arama kutusu: tarayıcıya kutunun yerini bildirir, öneri listesi tam üstünde açılır.
$('search').onclick = () => {
  const r = $('search').getBoundingClientRect()
  location.replace(`#ara=${[r.left, r.top, r.width].map(Math.round).join(',')}`)
  history.replaceState(null, '', location.pathname + location.search)
}

function hue(host) {
  let h = 0
  for (const c of host) h = (h * 31 + c.charCodeAt(0)) % 360
  return h
}

// 1536000 → "1,5 MB"
function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${nf.format(n >= 100 || i === 0 ? Math.round(n) : Math.round(n * 10) / 10)} ${units[i]}`
}

// Sitenin kısa adı: "www.github.com" → "github", "localhost:3000" olduğu gibi.
function siteName(url) {
  const u = new URL(url)
  if (u.hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return u.host
  // "tr.wikipedia.org" → wikipedia, "hurriyet.com.tr" → hurriyet
  const parts = u.hostname.split('.')
  if (parts.length < 2) return u.hostname
  parts.pop()
  if (parts.length > 1 && /^(com|co|org|net|gov|edu|gen|ac|bel|k12)$/.test(parts.at(-1))) parts.pop()
  return parts.at(-1)
}

// Hızlı ve kısa süre yazımı: 6400 → "6,4 sn", 754000 → "12 dk 34 sn"
function duration(ms) {
  const sec = ms / 1000
  if (sec < 60) return `${nf.format(Math.round(sec * 10) / 10)} sn`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m} dk ${Math.floor(sec % 60)} sn`
  return `${nf.format(Math.floor(m / 60))} sa ${m % 60} dk`
}

const MS_PER_REQUEST = 50
const METRICS = [
  { key: 'n', name: 'Engellenen istek', of: (d) => d.n, show: (v) => nf.format(v) },
  { key: 'b', name: 'Tasarruf edilen veri', of: (d) => d.b, show: (v) => bytes(v), guess: true },
  { key: 't', name: 'Kazanılan süre', of: (d) => d.n * MS_PER_REQUEST, show: (v) => duration(v), guess: true },
  { key: 'p', name: 'Hızlanan sayfa', of: (d) => d.p, show: (v) => nf.format(v) },
]
const total = (days, m) => days.reduce((sum, d) => sum + m.of(d), 0)

function el(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function badgeFor(s) {
  const host = new URL(s.url).host.replace(/^www\./, '')
  const badge = el('div', 'badge')
  badge.style.setProperty('--hue', hue(host))
  const letter = () => {
    badge.className = 'badge letter'
    badge.textContent = (s.own && s.title ? s.title : host)[0].toLocaleUpperCase('tr')
  }
  if (!s.icon) letter()
  else {
    const img = el('img')
    img.src = s.icon
    img.alt = ''
    img.onerror = letter
    badge.append(img)
  }
  return badge
}

// Kendi kısayolları: aynı sitenin ikonu geçmişte varsa kullanılır.
function shownSites() {
  const { sites, own } = data.prefs
  if (sites === 'off') return []
  if (sites === 'auto') return data.sites
  const icons = new Map(data.sites.map((s) => [new URL(s.url).origin, s.icon]))
  return own.map((s) => ({ ...s, own: true, icon: icons.get(new URL(s.url).origin) ?? null }))
}

function renderSites() {
  const box = $('sites')
  const list = shownSites()
  box.hidden = data.prefs.sites === 'off'
  if (!list.length) {
    box.replaceChildren(el('div', 'no-sites', data.prefs.sites === 'own' ? 'Henüz kısayol eklemedin. Özelleştir panelinden ekleyebilirsin.' : 'Sık girdiğin siteler gezdikçe burada belirecek.'))
    return
  }
  box.replaceChildren(
    ...list.map((s) => {
      const a = el('a', 'site')
      a.href = s.url
      a.title = s.title ? `${s.title}\n${new URL(s.url).host}` : new URL(s.url).host
      a.append(badgeFor(s), el('span', '', s.own && s.title ? s.title : siteName(s.url)))
      const wrap = el('div', 'site-wrap')
      const x = el('button', 'site-x', '×')
      x.title = 'Kısayolu kaldır'
      x.setAttribute('aria-label', `${a.lastChild.textContent} kısayolunu kaldır`)
      x.onclick = () =>
        s.own
          ? savePrefs({ own: data.prefs.own.filter((o) => o.url !== s.url) })
          : savePrefs({ hidden: [...data.prefs.hidden, new URL(s.url).origin] })
      wrap.append(a, x)
      return wrap
    }),
  )
}

// Alttaki özet: son 7 günün dört rakamı; tıklayınca rapor açılır.
function renderSummary() {
  $('summary').hidden = !data.prefs.stats
  const week = data.stats.days.slice(-7)
  const box = $('open-report')
  if (!total(week, METRICS[0])) {
    box.className = 'quiet'
    box.replaceChildren(el('span', '', data.kalkan ? 'Kalkan açık. Engellenen reklam ve izleyiciler burada görünecek.' : 'Kalkan kapalı, reklamlar ve izleyiciler engellenmiyor.'), el('span', 'more', 'Rapor'))
    return
  }
  box.className = ''
  box.replaceChildren(
    ...METRICS.map((m) => {
      const f = el('span', 'fig')
      f.append(el('b', '', (m.guess ? '≈ ' : '') + m.show(total(week, m))), el('span', '', m.name))
      return f
    }),
    el('span', 'more', 'Son 7 gün'),
  )
}

function applyLook() {
  const p = data.prefs
  const root = document.documentElement
  root.dataset.bg = p.background === 'foto' && !data.photo ? 'gun' : p.background
  root.style.setProperty('--photo', data.photo ? `url("${data.photo}")` : 'none')
  root.style.setProperty('--dim', p.dim + '%')
  if (p.background !== 'gun') {
    root.style.removeProperty('--sky')
    root.style.removeProperty('--sun-x')
  }
  $('time').hidden = $('date').hidden = !p.clock
  $('greet').hidden = !p.name
  $('greet').className = p.clock ? '' : 'big'
  tick()
}

function setData(next) {
  if (!next) return
  data = next
  applyLook()
  renderSites()
  renderSummary()
  document.dispatchEvent(new Event('light-data'))
  document.documentElement.classList.add('ready')
}

async function savePrefs(patch) {
  setData(await window.light.save(patch))
}

// Tor penceresi: bağlanma durumu
const names = new Intl.DisplayNames(['tr'], { type: 'region' })
document.addEventListener('light-tor', () => {
  let t
  try {
    t = JSON.parse(document.documentElement.dataset.tor || '{}')
  } catch {
    return
  }
  const box = $('tor-status')
  box.className = t.status || ''
  const exit = t.circuit && t.circuit[2]
  $('tor-status-text').textContent =
    t.status === 'on'
      ? exit && exit.country
        ? `Bağlı · ${names.of(exit.country)} üzerinden çıkıyorsun`
        : 'Bağlı'
      : t.status === 'starting'
        ? `Tor ağına bağlanılıyor · %${t.progress} · ${t.step}`
        : t.status === 'downloading'
          ? t.step
          : t.status === 'error'
            ? `Bağlanamadı: ${t.error}`
            : 'Tor başlatılıyor'
})
tick()
if (window.light) {
  light.onData(setData)
  light.load().then(setData)
}
setInterval(tick, 1000)
