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
  return u.hostname.replace(/^www\./, '').split('.')[0]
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
    : 'Kalkan açık, reklamlar ve izleyiciler engelleniyor'

  const parts = []
  if (s.bytesSaved) parts.push(`yaklaşık ${bytes(s.bytesSaved)} veri indirilmedi`)
  if (s.memoryFreed) parts.push(`uyuyan sekmeler ${bytes(s.memoryFreed)} bellek boşalttı`)
  const text = parts.join(', ')
  $('line2').textContent = text ? text[0].toUpperCase() + text.slice(1) : 'Bu hafta henüz bir şey engellenmedi.'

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
  document.querySelector('main').classList.add('ready')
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
