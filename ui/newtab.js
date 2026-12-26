// Yeni sekme sayfası: saat, sık girdiğin siteler ve Kalkan'ın haftalık özeti.
// Veriyi tarayıcı yükleme bittiğinde <html data-stats> içine koyar ve "light-stats" olayını yollar.

if (location.search.includes('incognito')) document.documentElement.classList.add('incognito')
if (location.search.includes('tor')) document.documentElement.classList.add('tor')
if (!navigator.platform.startsWith('Mac')) document.getElementById('mod').textContent = 'Ctrl'

const $ = (id) => document.getElementById(id)
const nf = new Intl.NumberFormat('tr-TR')

function tick() {
  const now = new Date()
  $('time').textContent = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
  $('date').textContent = now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' })
  sky(now.getHours() + now.getMinutes() / 60)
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

function renderSites(sites) {
  const box = $('sites')
  if (!sites.length) {
    box.innerHTML = '<div class="no-sites">Sık girdiğin siteler gezdikçe burada belirecek.</div>'
    return
  }
  box.replaceChildren(
    ...sites.map((s) => {
      const host = new URL(s.url).host
      const a = document.createElement('a')
      a.className = 'site'
      a.href = s.url
      a.title = s.title ? `${s.title}\n${host}` : host
      const badge = document.createElement('div')
      badge.className = 'badge'
      badge.style.setProperty('--hue', hue(host))
      if (s.icon) {
        const img = document.createElement('img')
        img.src = s.icon
        img.alt = ''
        img.onerror = () => {
          badge.className = 'badge letter'
          badge.textContent = host.replace(/^www\./, '')[0].toUpperCase()
        }
        badge.append(img)
      } else {
        badge.className = 'badge letter'
        badge.textContent = host.replace(/^www\./, '')[0].toUpperCase()
      }
      const label = document.createElement('span')
      label.textContent = siteName(s.url)
      a.append(badge, label)
      return a
    }),
  )
}

function renderShield(s) {
  const week = s.days.slice(-7)
  const total = week.reduce((sum, d) => sum + d.count, 0)

  $('line1').innerHTML = total
    ? `Bu hafta <b>${nf.format(total)}</b> reklam ve izleyici engellendi`
    : s.kalkan === false
      ? 'Kalkan kapalı, reklamlar ve izleyiciler engellenmiyor'
      : 'Kalkan açık, reklamlar ve izleyiciler engelleniyor'

  const parts = []
  if (s.bytesSaved) parts.push(`yaklaşık ${bytes(s.bytesSaved)} veri indirilmedi`)
  if (s.memoryFreed) parts.push(`uyuyan sekmeler ${bytes(s.memoryFreed)} bellek boşalttı`)
  const text = parts.join(', ')
  $('line2').textContent = text ? text[0].toUpperCase() + text.slice(1) : ''

  $('week').style.display = total ? '' : 'none'
  const max = Math.max(1, ...week.map((d) => d.count))
  $('week').replaceChildren(
    ...week.map((d) => {
      const bar = document.createElement('i')
      bar.style.height = Math.round((d.count / max) * 100) + '%'
      bar.title = `${new Date(d.day + 'T12:00').toLocaleDateString('tr-TR', { weekday: 'long' })}: ${nf.format(d.count)}`
      return bar
    }),
  )
}

function render() {
  const raw = document.documentElement.dataset.stats
  if (!raw) return
  const s = JSON.parse(raw)
  renderSites(s.sites ?? [])
  renderShield(s)
  document.documentElement.classList.add('ready')
}

document.addEventListener('light-stats', render)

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
render()
tick()
setInterval(tick, 1000)
