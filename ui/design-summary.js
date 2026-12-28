// Sayfanın özeti: kullanılan renkler, yazı tipleri ve görseller.
// Ayrı bir dünyada çalışır, sonucu döndürür; sayfaya hiçbir şey eklemez.
;(() => {
  const parse = (c) => {
    const m = c && c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
  }
  const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0')
  const hex = (p) => ('#' + hex2(p.r) + hex2(p.g) + hex2(p.b)).toUpperCase()

  const colors = new Map() // hex -> { score, text, bg, border }
  const addColor = (value, kind, weight) => {
    const p = parse(value)
    if (!p || p.a < 0.2) return
    const h = hex(p)
    const c = colors.get(h) ?? { hex: h, score: 0, kinds: new Set() }
    c.score += weight
    c.kinds.add(kind)
    colors.set(h, c)
  }

  const fonts = new Map() // family -> { weights, sizes, chars }
  const loaded = new Set()
  try {
    for (const f of document.fonts) if (f.status === 'loaded') loaded.add(f.family.replace(/["']/g, '').trim().toLowerCase())
  } catch {}

  const images = new Map()
  const addImage = (src, w, h, kind) => {
    if (!src || images.has(src) || images.size >= 60) return
    if (src.startsWith('data:') && src.length > 200000) return
    images.set(src, { src, w: Math.round(w) || 0, h: Math.round(h) || 0, kind })
  }

  const all = document.body ? document.body.querySelectorAll('*') : []
  let seen = 0
  for (const el of all) {
    if (++seen > 6000) break
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    const s = getComputedStyle(el)
    if (s.visibility === 'hidden' || s.display === 'none') continue
    const area = Math.min(r.width * r.height, innerWidth * innerHeight)

    addColor(s.backgroundColor, 'bg', Math.sqrt(area))
    for (const d of ['Top', 'Right', 'Bottom', 'Left']) {
      if (parseFloat(s['border' + d + 'Width']) > 0 && s['border' + d + 'Style'] !== 'none') addColor(s['border' + d + 'Color'], 'border', 4)
    }
    if (el instanceof SVGElement) {
      if (s.fill && s.fill !== 'none') addColor(s.fill, 'svg', Math.sqrt(area) / 2)
    }

    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('')
    if (text) {
      addColor(s.color, 'text', Math.min(text.length, 400))
      const family = s.fontFamily.split(',')[0].replace(/["']/g, '').trim()
      const f = fonts.get(family) ?? { family, stack: s.fontFamily, weights: new Set(), sizes: new Set(), chars: 0 }
      f.weights.add(s.fontWeight)
      f.sizes.add(Math.round(parseFloat(s.fontSize)))
      f.chars += text.length
      fonts.set(family, f)
    }

    if (el.tagName === 'IMG' && (el.currentSrc || el.src)) addImage(el.currentSrc || el.src, el.naturalWidth, el.naturalHeight, 'img')
    const bgImg = s.backgroundImage
    if (bgImg && bgImg !== 'none') {
      for (const m of bgImg.matchAll(/url\(["']?([^"')]+)["']?\)/g)) addImage(new URL(m[1], location.href).href, r.width, r.height, 'css')
    }
    if (el.tagName.toLowerCase() === 'svg' && !el.closest('svg svg') && images.size < 60) {
      const markup = new XMLSerializer().serializeToString(el)
      if (markup.length < 60000) addImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup), r.width, r.height, 'svg')
    }
  }
  for (const l of document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')) addImage(l.href, 0, 0, 'icon')

  return {
    url: location.href,
    host: location.hostname,
    colors: [...colors.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 24)
      .map((c) => ({ hex: c.hex, kinds: [...c.kinds] })),
    fonts: [...fonts.values()]
      .sort((a, b) => b.chars - a.chars)
      .slice(0, 12)
      .map((f) => ({
        family: f.family,
        stack: f.stack,
        weights: [...f.weights].map(Number).sort((a, b) => a - b),
        sizes: [...f.sizes].sort((a, b) => a - b),
        web: loaded.has(f.family.toLowerCase()),
      })),
    images: [...images.values()],
  }
})()
