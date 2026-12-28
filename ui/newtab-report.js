// Yeni sekme: Kalkan raporu. Adres "#rapor" olur; tarayıcının geri düğmesi sayfaya döndürür.

const TYPES = { script: 'Betikler', image: 'Resimler', subFrame: 'Gömülü çerçeveler', stylesheet: 'Stil dosyaları', media: 'Video ve ses', font: 'Yazı tipleri', xhr: 'Veri istekleri', ping: 'İzleme sinyalleri', webSocket: 'Canlı bağlantılar' }
let period = 7
let metric = METRICS[0]

const dayDate = (day) => new Date(day + 'T12:00')
const fmt = (day, opts) => dayDate(day).toLocaleDateString('tr-TR', opts)

// Uzun dönemde günler aylara toplanır; yüzlerce ince çubuk okunmaz.
function buckets() {
  const all = data.stats.days
  if (period) return all.slice(-period).map((d) => ({ ...d, label: fmt(d.day, { day: 'numeric', month: 'long', weekday: 'long' }), tick: period === 7 ? fmt(d.day, { weekday: 'short' }) : fmt(d.day, { day: 'numeric', month: 'short' }) }))
  const start = Math.max(0, all.findIndex((d) => d.n))
  const days = all.slice(Math.min(start, all.length - 7))
  if (days.length <= 60) return days.map((d) => ({ ...d, label: fmt(d.day, { day: 'numeric', month: 'long' }), tick: fmt(d.day, { day: 'numeric', month: 'short' }) }))
  const months = new Map()
  for (const d of days) {
    const key = d.day.slice(0, 7)
    const m = months.get(key) ?? { n: 0, b: 0, p: 0, label: fmt(d.day, { month: 'long', year: 'numeric' }), tick: fmt(d.day, { month: 'short' }) }
    m.n += d.n
    m.b += d.b
    m.p += d.p
    months.set(key, m)
  }
  return [...months.values()]
}

// Eksenin üst sınırı: 1, 2, 5 × 10ⁿ. Veri birimleri 1024'lük basamakta yuvarlanır.
function niceMax(v, key) {
  if (v <= 0) return 1
  let unit = 1
  if (key === 'b') while (v / unit >= 1024) unit *= 1024
  if (key === 't') unit = v < 60_000 ? 1000 : v < 3_600_000 ? 60_000 : 3_600_000
  const x = v / unit
  const pow = 10 ** Math.floor(Math.log10(x))
  const step = [1, 2, 4, 5, 10].find((s) => s * pow >= x)
  const top = step * pow * unit
  return key === 'n' || key === 'p' ? Math.max(2, top) : top
}

function renderReport() {
  if ($('report').hidden || !data) return
  const list = buckets()
  for (const b of $('period').children) b.setAttribute('aria-checked', String(Number(b.dataset.days) === period))
  $('report-range').textContent = period ? `Son ${period} gün` : `${new Date(data.stats.since).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })} tarihinden beri`

  $('kpis').replaceChildren(
    ...METRICS.map((m) => {
      const b = el('button', 'kpi')
      b.setAttribute('role', 'tab')
      b.setAttribute('aria-selected', String(m === metric))
      b.dataset.key = m.key
      b.append(el('span', 'name', m.name), el('b', '', m.show(total(list, m))), el('small', '', m.guess ? 'tahmini' : 'sayıldı'))
      b.onclick = () => {
        metric = m
        renderReport()
        document.querySelector(`.kpi[data-key="${m.key}"]`).focus()
      }
      return b
    }),
  )
  renderChart(list)
  renderTable(list)
  renderBars('top-sites', data.stats.sites, 'Henüz kayıt yok. Gezdikçe burada en çok reklam engellenen siteler sıralanır.')
  renderBars('top-hosts', data.stats.hosts, 'Henüz kayıt yok.')
  renderBars('top-types', data.stats.types.map((t) => ({ ...t, name: TYPES[t.name] ?? 'Diğer' })).reduce((out, t) => {
    const same = out.find((x) => x.name === t.name)
    if (same) same.count += t.count
    else out.push({ ...t })
    return out
  }, []), 'Henüz kayıt yok.')

  const { tabsSlept, memoryFreed } = data.stats
  $('sleep-stats').replaceChildren(
    ...[[nf.format(tabsSlept), 'kez sekme uyutuldu'], [bytes(memoryFreed), 'bellek boşaltıldı']].map(([v, t]) => {
      const f = el('div')
      f.append(el('b', '', v), el('span', '', t))
      return f
    }),
  )
}

function renderChart(list) {
  const plot = $('plot')
  $('tip').hidden = true
  plot.setAttribute('role', 'img')
  plot.setAttribute('aria-label', `${metric.name}: toplam ${metric.show(total(list, metric))}. Değerler tabloda.`)
  if (!total(list, metric)) {
    plot.replaceChildren(el('p', 'no-data', metric.key === 'p' && total(list, METRICS[0]) ? 'Hızlanan sayfalar bu sürümle birlikte sayılmaya başladı.' : 'Bu dönemde henüz bir şey engellenmedi.'))
    return
  }
  const max = niceMax(Math.max(...list.map(metric.of)), metric.key)
  const grid = [1, 0.5, 0].map((f) => {
    const g = el('div', 'grid')
    g.style.bottom = f * 100 + '%'
    g.append(el('span', '', f || metric.key === 'n' || metric.key === 'p' ? metric.show(max * f) : '0'))
    return g
  })
  const bars = el('div', 'bars')
  const every = Math.ceil(list.length / 10)
  list.forEach((d, i) => {
    const v = metric.of(d)
    const col = el('div', 'col')
    const bar = el('i')
    bar.style.height = v ? `max(3px, ${(v / max) * 100}%)` : '0'
    col.append(bar)
    // Etiketler sondan geriye seyreltilir ki son gün hep yazsın
    if ((list.length - 1 - i) % every === 0) col.append(el('span', '', d.tick))
    col.onpointerenter = () => {
      const tip = $('tip')
      tip.replaceChildren(el('b', '', metric.show(v)), el('span', '', d.label))
      tip.hidden = false
      const box = $('chart').getBoundingClientRect()
      const c = col.getBoundingClientRect()
      const half = tip.offsetWidth / 2
      tip.style.left = Math.min(box.width - half, Math.max(half, c.left - box.left + c.width / 2)) + 'px'
      tip.style.top = Math.max(0, bar.getBoundingClientRect().top - box.top - tip.offsetHeight - 8) + 'px'
    }
    bars.append(col)
  })
  bars.onpointerleave = () => ($('tip').hidden = true)
  const area = el('div', 'area')
  area.append(...grid, bars)
  plot.replaceChildren(area)
}

function renderTable(list) {
  const table = el('table')
  const row = (cells, tag) => {
    const tr = el('tr')
    tr.append(...cells.map((c) => el(tag, '', c)))
    return tr
  }
  table.append(row(['Tarih', ...METRICS.map((m) => m.name)], 'th'), ...[...list].reverse().map((d) => row([d.label, ...METRICS.map((m) => m.show(m.of(d)))], 'td')))
  $('table').lastElementChild.replaceChildren(table)
}

function renderBars(id, list, none) {
  const max = Math.max(1, ...list.map((x) => x.count))
  $(id).replaceChildren(
    ...(list.length
      ? list.map((x) => {
          const li = el('li')
          const bar = el('i')
          bar.style.width = (x.count / max) * 100 + '%'
          const name = el('span', '', x.name)
          name.title = x.name
          li.append(name, el('b', '', nf.format(x.count)), bar)
          return li
        })
      : [el('li', 'none', none)]),
  )
}

function route() {
  const on = location.hash === '#rapor'
  $('report').hidden = !on
  document.documentElement.classList.toggle('reporting', on)
  if (!on) return
  closeDrawer()
  $('report').scrollTop = 0
  renderReport()
}

$('open-report').onclick = () => (location.hash = 'rapor')
$('report-back').onclick = () => history.back()
for (const b of $('period').children) b.onclick = () => {
  period = Number(b.dataset.days)
  renderReport()
}
$('reset').onclick = async () => setData(await light.resetStats())
addEventListener('hashchange', route)
document.addEventListener('light-data', renderReport)
document.addEventListener('light-data', route, { once: true })
