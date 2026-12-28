// İncele: üzerine gelinen öğenin fontunu, renklerini, kontrastını ve boşluklarını gösterir.
// Tıklayınca öğenin temiz CSS'i kopyalanır. Öğe seçiliyken ⌥ basılı tutup başka öğeye gelince
// aradaki mesafe çizilir. Esc ya da araç yeniden seçilince kapanır.
// Sayfanın kodundan ayrı bir dünyada çalışır; panoya yazmak için ana sürece gizli bir anahtarla mesaj atar.
;(() => {
  const KEY = '__NONCE__'

  if (window.__lightInspect) {
    window.__lightInspect.stop()
    return
  }

  const send = (text, label) => console.log(KEY + JSON.stringify({ text, label }))

  // ---------- Renk yardımcıları ----------

  const parse = (c) => {
    const m = c && c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
  }
  const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0')
  const hex = (c) => {
    const p = typeof c === 'string' ? parse(c) : c
    if (!p) return c
    const base = '#' + hex2(p.r) + hex2(p.g) + hex2(p.b)
    return (p.a < 1 ? base + hex2(p.a * 255) : base).toUpperCase()
  }
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
    return (x + 0.05) / (y + 0.05)
  }
  // Yarı saydam katmanları üst üste koyarak gerçekte görünen arka planı bulur.
  const backdrop = (el) => {
    const layers = []
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor)
      if (c && c.a > 0) {
        layers.push(c)
        if (c.a >= 1) break
      }
    }
    let out = { r: 255, g: 255, b: 255, a: 1 }
    for (const c of layers.reverse()) {
      out = { r: c.r * c.a + out.r * (1 - c.a), g: c.g * c.a + out.g * (1 - c.a), b: c.b * c.a + out.b * (1 - c.a), a: 1 }
    }
    return out
  }
  const hasText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())

  // ---------- Katman ----------

  const host = document.createElement('light-inspect')
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none'
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>
    *{box-sizing:border-box}
    .box{position:fixed;pointer-events:none}
    .m{background:rgba(246,178,107,.32)} .p{background:rgba(147,196,125,.38)} .c{background:rgba(111,168,220,.38)}
    .sel{position:fixed;outline:2px solid #8b7bff;outline-offset:0;pointer-events:none}
    .card{position:fixed;min-width:236px;max-width:320px;padding:10px 12px;border-radius:8px;background:#16171c;color:#ecedf1;
      font:12px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35),0 0 0 1px rgba(255,255,255,.08)}
    .card b{font-weight:600;color:#fff}
    .head{display:flex;justify-content:space-between;gap:12px;margin-bottom:6px}
    .tag{color:#b9a8ff;font-family:ui-monospace,Menlo,monospace;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dim{color:#9a9ca7}
    .row{display:grid;grid-template-columns:74px 1fr;gap:8px;padding:2px 0}
    .sw{display:inline-block;width:11px;height:11px;border-radius:3px;vertical-align:-1px;margin-right:6px;box-shadow:0 0 0 1px rgba(255,255,255,.25)}
    .badge{display:inline-block;margin-left:6px;padding:0 5px;border-radius:4px;font-size:10.5px;font-weight:600}
    .ok{background:#1f6f43;color:#fff} .bad{background:#8a2a2a;color:#fff}
    .hint{margin-top:7px;padding-top:7px;border-top:1px solid rgba(255,255,255,.08);color:#9a9ca7;font-size:11px}
    .flash{color:#7ee2a8}
    .line{position:fixed;background:#ff4d8d;pointer-events:none}
    .lab{position:fixed;padding:1px 5px;border-radius:4px;background:#ff4d8d;color:#fff;font:600 11px system-ui,sans-serif;pointer-events:none;transform:translate(-50%,-50%)}
  </style>
  <div class="box m"></div><div class="box p"></div><div class="box c"></div>
  <div class="sel" hidden></div><div class="dist"></div><div class="card" hidden></div>`
  document.documentElement.append(host)

  const [mBox, pBox, cBox] = root.querySelectorAll('.box')
  const selBox = root.querySelector('.sel')
  const dist = root.querySelector('.dist')
  const card = root.querySelector('.card')

  let hovered = null
  let selected = null
  let alt = false
  let mouse = { x: 0, y: 0 }
  let flash = ''

  const px = (v) => Math.round(parseFloat(v) || 0)
  const four = (s, k) => {
    const v = ['Top', 'Right', 'Bottom', 'Left'].map((d) => px(s[k + d]))
    if (v.every((x) => x === v[0])) return `${v[0]}`
    if (v[0] === v[2] && v[1] === v[3]) return `${v[0]} ${v[1]}`
    return v.join(' ')
  }
  const setBox = (el, x, y, w, h) => Object.assign(el.style, { left: x + 'px', top: y + 'px', width: Math.max(0, w) + 'px', height: Math.max(0, h) + 'px' })
  const label = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += '#' + el.id
    else if (typeof el.className === 'string' && el.className.trim()) s += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
    return s
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  function drawBoxes(el) {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    const m = ['Top', 'Right', 'Bottom', 'Left'].map((d) => parseFloat(s['margin' + d]) || 0)
    const p = ['Top', 'Right', 'Bottom', 'Left'].map((d) => (parseFloat(s['padding' + d]) || 0) + (parseFloat(s['border' + d + 'Width']) || 0))
    setBox(mBox, r.left - m[3], r.top - m[0], r.width + m[1] + m[3], r.height + m[0] + m[2])
    setBox(pBox, r.left, r.top, r.width, r.height)
    setBox(cBox, r.left + p[3], r.top + p[0], r.width - p[1] - p[3], r.height - p[0] - p[2])
    // Kenar boşluğu katmanı içteki katmanları örtmesin: dış katmanın ortasını boşalt
    mBox.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${m[3]}px ${m[0]}px, ${m[3]}px calc(100% - ${m[2]}px), calc(100% - ${m[1]}px) calc(100% - ${m[2]}px), calc(100% - ${m[1]}px) ${m[0]}px, ${m[3]}px ${m[0]}px)`
    pBox.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${p[3]}px ${p[0]}px, ${p[3]}px calc(100% - ${p[2]}px), calc(100% - ${p[1]}px) calc(100% - ${p[2]}px), calc(100% - ${p[1]}px) ${p[0]}px, ${p[3]}px ${p[0]}px)`
  }

  function drawCard(el) {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    const fg = parse(s.color)
    const bg = backdrop(el)
    const family = s.fontFamily.split(',')[0].replace(/["']/g, '').trim()
    const rows = [
      ['Yazı tipi', `<b>${esc(family)}</b> <span class="dim">${px(s.fontSize)}/${s.lineHeight === 'normal' ? 'normal' : px(s.lineHeight)} · ${s.fontWeight}</span>`],
      ['Renk', `<span class="sw" style="background:${s.color}"></span>${hex(s.color)}`],
      ['Arka plan', `<span class="sw" style="background:${hex(bg)}"></span>${hex(bg)}`],
    ]
    if (hasText(el) && fg) {
      const blended = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) }
      const k = ratio(blended, bg)
      const large = px(s.fontSize) >= 24 || (px(s.fontSize) >= 19 && Number(s.fontWeight) >= 700)
      const need = large ? 3 : 4.5
      const grade = k >= (large ? 4.5 : 7) ? 'AAA' : k >= need ? 'AA' : 'Düşük'
      rows.push(['Kontrast', `${k.toFixed(2)}:1<span class="badge ${k >= need ? 'ok' : 'bad'}">${grade}</span>`])
    }
    rows.push(['İç boşluk', four(s, 'padding')], ['Dış boşluk', four(s, 'margin')])
    if (parseFloat(s.borderTopLeftRadius)) rows.push(['Köşe', s.borderRadius])
    const hint = flash
      ? `<span class="flash">${esc(flash)}</span>`
      : selected
        ? 'Tıkla: CSS’i kopyala · ⌥: seçiliye mesafe · Esc: çık'
        : 'Tıkla: CSS’i kopyala · Esc: çık'
    card.innerHTML = `<div class="head"><span class="tag">${esc(label(el))}</span><span class="dim">${Math.round(r.width)} × ${Math.round(r.height)}</span></div>
      ${rows.map(([k, v]) => `<div class="row"><span class="dim">${k}</span><span>${v}</span></div>`).join('')}
      <div class="hint">${hint}</div>`
    card.hidden = false
    // İmlecin yanına koy; ekrandan taşacaksa öbür tarafa geç
    const w = card.offsetWidth, h = card.offsetHeight
    let x = mouse.x + 16, y = mouse.y + 18
    if (x + w > innerWidth - 8) x = mouse.x - w - 16
    if (y + h > innerHeight - 8) y = mouse.y - h - 18
    Object.assign(card.style, { left: Math.max(8, x) + 'px', top: Math.max(8, y) + 'px' })
  }

  // Seçili öğe ile üzerine gelinen öğe arasındaki mesafeler
  function drawDistance() {
    dist.replaceChildren()
    if (!alt || !selected || !hovered || hovered === selected) return
    const a = selected.getBoundingClientRect()
    const b = hovered.getBoundingClientRect()
    const line = (x1, y1, x2, y2) => {
      const len = Math.round(Math.abs(x2 - x1) + Math.abs(y2 - y1))
      if (len < 1) return
      const l = document.createElement('div')
      l.className = 'line'
      Object.assign(l.style, { left: Math.min(x1, x2) + 'px', top: Math.min(y1, y2) + 'px', width: Math.max(1, Math.abs(x2 - x1)) + 'px', height: Math.max(1, Math.abs(y2 - y1)) + 'px' })
      const t = document.createElement('div')
      t.className = 'lab'
      t.textContent = len
      Object.assign(t.style, { left: (x1 + x2) / 2 + 'px', top: (y1 + y2) / 2 + 'px' })
      dist.append(l, t)
    }
    const midY = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2
    const midX = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2
    const yAt = Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom) ? midY : b.top + b.height / 2
    const xAt = Math.max(a.left, b.left) < Math.min(a.right, b.right) ? midX : b.left + b.width / 2
    // Yatay
    if (b.left >= a.right) line(a.right, yAt, b.left, yAt)
    else if (b.right <= a.left) line(b.right, yAt, a.left, yAt)
    else {
      line(Math.min(a.left, b.left), yAt, Math.max(a.left, b.left), yAt)
      line(Math.min(a.right, b.right), yAt, Math.max(a.right, b.right), yAt)
    }
    // Dikey
    if (b.top >= a.bottom) line(xAt, a.bottom, xAt, b.top)
    else if (b.bottom <= a.top) line(xAt, b.bottom, xAt, a.top)
    else {
      line(xAt, Math.min(a.top, b.top), xAt, Math.max(a.top, b.top))
      line(xAt, Math.min(a.bottom, b.bottom), xAt, Math.max(a.bottom, b.bottom))
    }
  }

  function draw() {
    if (selected) {
      const r = selected.getBoundingClientRect()
      setBox(selBox, r.left, r.top, r.width, r.height)
      selBox.hidden = false
    } else selBox.hidden = true
    if (!hovered) return
    drawBoxes(hovered)
    drawCard(hovered)
    drawDistance()
  }

  // ---------- Temiz CSS ----------

  // Aynı etiketin tarayıcıdaki varsayılan stili; sadece farklı olan değerler yazılır.
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  let defaults = {}
  function defaultsFor(tag) {
    if (defaults[tag]) return defaults[tag]
    try {
      if (!frame.isConnected) document.documentElement.append(frame)
      const d = frame.contentDocument
      const el = d.createElement(tag)
      d.body.append(el)
      const s = d.defaultView.getComputedStyle(el)
      const out = {}
      for (const p of PROPS) out[p] = s.getPropertyValue(p)
      el.remove()
      return (defaults[tag] = out)
    } catch {
      return (defaults[tag] = {})
    }
  }
  const PROPS = [
    'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index',
    'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content', 'row-gap', 'column-gap',
    'grid-template-columns', 'grid-template-rows', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-self',
    'overflow-x', 'overflow-y',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'text-decoration-line', 'white-space',
    'color', 'background-color', 'background-image', 'opacity', 'box-shadow', 'transform', 'filter', 'backdrop-filter',
  ]

  function cleanCss(el) {
    const s = getComputedStyle(el)
    const base = defaultsFor(el.tagName.toLowerCase())
    const out = []
    const add = (k, v) => out.push(`  ${k}: ${v};`)
    const colorish = (v) => v.replace(/rgba?\([^)]+\)/g, (c) => hex(c))
    const r = el.getBoundingClientRect()

    // Yazı içeren öğede tipografi her zaman yazılır; tasarımcının ilk baktığı yer
    const TYPE = ['font-family', 'font-size', 'font-weight', 'line-height', 'color']
    const text = hasText(el)
    for (const p of PROPS) {
      let v = s.getPropertyValue(p)
      if (!v || (v === base[p] && !(text && TYPE.includes(p)))) continue
      if (['top', 'right', 'bottom', 'left', 'z-index'].includes(p) && s.position === 'static') continue
      if (p === 'z-index' && v === 'auto') continue
      if (/^(flex-|align-self)/.test(p) && !/flex|grid/.test(getComputedStyle(el.parentElement || el).display)) continue
      if (/^(flex-direction|flex-wrap|justify-content|align-items|align-content|row-gap|column-gap|grid-template)/.test(p) && !/flex|grid/.test(s.display)) continue
      if (/^(row-gap|column-gap)$/.test(p) && v === 'normal') continue
      if (p === 'background-image' && v === 'none') continue
      if ((p === 'box-shadow' || p === 'transform' || p === 'filter' || p === 'backdrop-filter') && v === 'none') continue
      if (p === 'background-color' && parse(v)?.a === 0) continue
      add(p, colorish(v))
    }
    if (s.display !== 'inline') {
      add('width', Math.round(r.width) + 'px')
      add('height', Math.round(r.height) + 'px')
    }
    const pad = four(s, 'padding'), mar = four(s, 'margin')
    if (pad !== '0') add('padding', pad.split(' ').map((x) => x + (x === '0' ? '' : 'px')).join(' '))
    if (mar !== '0') add('margin', mar.split(' ').map((x) => x + (x === '0' ? '' : 'px')).join(' '))
    // Kenarlık: dört kenar aynıysa tek satır
    const sides = ['top', 'right', 'bottom', 'left'].map((d) => [px(s.getPropertyValue(`border-${d}-width`)), s.getPropertyValue(`border-${d}-style`), hex(s.getPropertyValue(`border-${d}-color`))])
    const shown = sides.filter(([w, st]) => w > 0 && st !== 'none')
    if (shown.length === 4 && sides.every((x) => x.join() === sides[0].join())) add('border', `${sides[0][0]}px ${sides[0][1]} ${sides[0][2]}`)
    else ['top', 'right', 'bottom', 'left'].forEach((d, i) => sides[i][0] > 0 && sides[i][1] !== 'none' && add(`border-${d}`, `${sides[i][0]}px ${sides[i][1]} ${sides[i][2]}`))
    if (parseFloat(s.borderTopLeftRadius) || parseFloat(s.borderBottomRightRadius)) add('border-radius', s.borderRadius)

    let sel = el.tagName.toLowerCase()
    if (el.id) sel = '#' + el.id
    else if (typeof el.className === 'string' && el.className.trim()) sel = '.' + el.className.trim().split(/\s+/)[0]
    return `${sel} {\n${out.join('\n')}\n}`
  }

  // ---------- Olaylar ----------

  const target = (e) => {
    const t = e.composedPath ? e.composedPath()[0] : e.target
    return t && t.nodeType === 1 && t !== host ? t : null
  }
  const onMove = (e) => {
    mouse = { x: e.clientX, y: e.clientY }
    alt = e.altKey
    const t = target(e)
    if (t && t !== hovered) {
      hovered = t
      flash = ''
    }
    draw()
  }
  const block = (e) => {
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
  }
  const onClick = (e) => {
    block(e)
    const t = target(e)
    if (!t) return
    selected = t
    send(cleanCss(t), 'CSS')
    flash = 'CSS kopyalandı'
    draw()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') {
      block(e)
      stop()
      return
    }
    if (e.key === 'Alt') {
      alt = e.type === 'keydown'
      draw()
    }
  }
  const onScroll = () => draw()

  const opts = { capture: true, passive: false }
  addEventListener('mousemove', onMove, opts)
  addEventListener('click', onClick, opts)
  for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick', 'contextmenu']) addEventListener(t, block, opts)
  addEventListener('keydown', onKey, opts)
  addEventListener('keyup', onKey, opts)
  addEventListener('scroll', onScroll, true)
  addEventListener('resize', onScroll)
  const cursor = document.createElement('style')
  cursor.textContent = '*{cursor:crosshair!important}'
  document.documentElement.append(cursor)

  function stop() {
    removeEventListener('mousemove', onMove, opts)
    removeEventListener('click', onClick, opts)
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'dblclick', 'contextmenu']) removeEventListener(t, block, opts)
    removeEventListener('keydown', onKey, opts)
    removeEventListener('keyup', onKey, opts)
    removeEventListener('scroll', onScroll, true)
    removeEventListener('resize', onScroll)
    host.remove()
    frame.remove()
    cursor.remove()
    delete window.__lightInspect
  }
  window.__lightInspect = { stop }
})()
