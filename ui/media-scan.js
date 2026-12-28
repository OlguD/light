// Sayfadaki resimler ve videolar. Ayrı bir dünyada çalışır, sonucu döndürür; sayfaya hiçbir şey eklemez.
;(() => {
  const MAX = 400
  const items = new Map()
  const abs = (u) => {
    try {
      return new URL(u, document.baseURI).href
    } catch {
      return ''
    }
  }
  const add = (kind, src, w, h, text, poster) => {
    if (items.size >= MAX) return
    if (src && !/^(https?:|data:image\/)/i.test(src)) return
    if (src.startsWith('data:') && src.length > 300000) return
    const key = src || `yayin-${items.size}`
    const old = items.get(key)
    if (old) {
      old.w = Math.max(old.w, Math.round(w) || 0)
      old.h = Math.max(old.h, Math.round(h) || 0)
      return
    }
    items.set(key, { kind, src, w: Math.round(w) || 0, h: Math.round(h) || 0, text: String(text || '').trim().slice(0, 160), poster: poster ? abs(poster) : '' })
  }
  // srcset içindeki en büyük aday
  const biggest = (set) => {
    let best = null
    for (const m of (set || '').matchAll(/(\S+)\s+([\d.]+)([wx])\s*(?:,|$)/g)) if (!best || +m[2] > best.n) best = { url: abs(m[1]), n: +m[2], unit: m[3] }
    return best
  }
  const FILE = /\.(jpe?g|png|gif|webp|avif|svg|bmp)$/i
  const image = (el) => {
    const shown = el.currentSrc || el.src || el.dataset.src || el.dataset.original || ''
    let src = shown && abs(shown)
    let w = el.naturalWidth || el.width
    let h = el.naturalHeight || el.height
    const sets = [el.srcset, el.dataset.srcset]
    const big = sets.map(biggest).filter(Boolean).sort((a, b) => b.n - a.n)[0]
    if (big && (big.unit === 'x' ? big.url !== src : big.n > w)) {
      if (big.unit === 'w' && w) {
        h = (h * big.n) / w
        w = big.n
      }
      src = big.url
    }
    // Küçük resim büyüğüne bağlıysa büyüğünü göster
    const link = el.closest('a[href]')
    if (link) {
      const href = abs(link.getAttribute('href'))
      if (/^https?:/.test(href) && FILE.test(new URL(href).pathname)) {
        if (href !== src) w = h = 0
        src = href
      }
    }
    if (src) add('image', src, w, h, el.alt || el.title)
  }
  let seen = 0
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (++seen > 15000 || items.size >= MAX) return
      const tag = el.tagName
      if (tag === 'IMG') image(el)
      else if (tag === 'VIDEO' || tag === 'AUDIO') {
        const src = el.currentSrc || el.src || el.querySelector('source')?.src || ''
        const kind = tag === 'VIDEO' ? 'video' : 'audio'
        if (/^https?:/.test(src)) add(kind, src, el.videoWidth, el.videoHeight, el.title || el.getAttribute('aria-label'), el.poster)
        else if (tag === 'VIDEO' && (src || el.poster)) add(kind, '', el.videoWidth, el.videoHeight, el.title || document.title, el.poster)
      } else if (tag === 'image' && el.href?.baseVal) add('image', abs(el.href.baseVal), 0, 0, '')
      else if (!(el instanceof SVGElement)) {
        const bg = getComputedStyle(el).backgroundImage
        if (bg && bg !== 'none') {
          const r = el.getBoundingClientRect()
          for (const m of bg.matchAll(/url\(["']?([^"')]+)["']?\)/g)) add('image', abs(m[1]), r.width, r.height, el.getAttribute('aria-label'))
        }
      }
      if (el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  const og = document.querySelector('meta[property="og:image"]')?.content
  if (og) add('image', abs(og), 0, 0, 'Paylaşım görseli')
  return { url: location.href, host: location.hostname, items: [...items.values()] }
})()
