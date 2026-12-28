// Sayfa bilgisi: meta ve paylaşım etiketleri, başlık yapısı, teknolojiler ve yüklenme süreleri.
// Ayrı bir dünyada çalışır, sadece okur ve sonucu döndürür.
;(() => {
  const meta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || ''
  const abs = (u) => {
    try {
      return u ? new URL(u, location.href).href : ''
    } catch {
      return ''
    }
  }

  const og = {
    title: meta('meta[property="og:title"]') || meta('meta[name="twitter:title"]'),
    description: meta('meta[property="og:description"]') || meta('meta[name="twitter:description"]'),
    image: abs(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]')),
    site: meta('meta[property="og:site_name"]'),
    type: meta('meta[property="og:type"]'),
    card: meta('meta[name="twitter:card"]'),
  }

  const tags = {
    title: document.title.trim(),
    description: meta('meta[name="description"]'),
    canonical: abs(document.querySelector('link[rel="canonical"]')?.getAttribute('href')),
    lang: document.documentElement.lang || '',
    robots: meta('meta[name="robots"]'),
    viewport: meta('meta[name="viewport"]'),
    charset: document.characterSet,
    themeColor: meta('meta[name="theme-color"]'),
  }

  const h1 = [...document.querySelectorAll('h1')].map((h) => (h.innerText || h.textContent).trim().replace(/\s+/g, ' ')).filter(Boolean)
  const imgs = [...document.images]
  const links = [...document.querySelectorAll('a[href]')]
  const external = links.filter((a) => {
    try {
      return new URL(a.href).host !== location.host
    } catch {
      return false
    }
  }).length
  const structure = {
    h1,
    h2: document.querySelectorAll('h2').length,
    h3: document.querySelectorAll('h3').length,
    images: imgs.length,
    noAlt: imgs.filter((i) => !i.hasAttribute('alt')).length,
    links: links.length,
    external,
    forms: document.forms.length,
  }

  // Teknolojiler: sayfanın koduna dokunmadan, DOM'da bıraktıkları izlerden
  const html = document.documentElement.outerHTML.slice(0, 400000)
  const scripts = [...document.scripts].map((s) => s.src).join(' ')
  const has = (sel) => {
    try {
      return !!document.querySelector(sel)
    } catch {
      return false
    }
  }
  const tech = []
  const add = (name, kind, ok) => ok && tech.push({ name, kind })
  add('Next.js', 'Çatı', has('#__next') || /\/_next\//.test(scripts))
  add('Nuxt', 'Çatı', has('#__nuxt') || /\/_nuxt\//.test(scripts))
  add('Gatsby', 'Çatı', has('#___gatsby'))
  add('Astro', 'Çatı', has('astro-island') || /astro-/.test(html.slice(0, 50000)))
  add('Remix', 'Çatı', /__remixContext/.test(html))
  add('SvelteKit', 'Çatı', /__sveltekit/.test(html))
  add('React', 'Arayüz', has('[data-reactroot]') || has('#__next') || /react(-dom)?(\.production)?(\.min)?\.js/.test(scripts) || /__reactContainer|_reactListening/.test(html))
  add('Vue', 'Arayüz', has('[data-v-app]') || /\sdata-v-[0-9a-f]{6,}/.test(html) || has('#__nuxt'))
  add('Angular', 'Arayüz', has('[ng-version]'))
  add('Svelte', 'Arayüz', /\ssvelte-[a-z0-9]{5,}/.test(html))
  add('Alpine.js', 'Arayüz', has('[x-data]'))
  add('Livewire', 'Arayüz', /wire:id=/.test(html))
  add('Inertia', 'Arayüz', has('#app[data-page]'))
  add('jQuery', 'Kütüphane', /jquery[.-]/i.test(scripts))
  add('Laravel', 'Sunucu', has('meta[name="csrf-token"]') && /XSRF-TOKEN|laravel_session/.test(document.cookie + ' ' + html.slice(0, 20000)) || /laravel/i.test(html.slice(0, 20000)))
  add('WordPress', 'İçerik', /wp-content|wp-includes/.test(html))
  add('Shopify', 'İçerik', /cdn\.shopify\.com/.test(html))
  add('Webflow', 'İçerik', has('html[data-wf-page]'))
  add('Wix', 'İçerik', /static\.wixstatic\.com/.test(html))
  add('Vite', 'Derleme', /\/@vite\/client|\/assets\/index-[\w-]{8}\.js/.test(scripts))
  add('Tailwind CSS', 'Stil', (html.match(/class="[^"]*\b(px|py|mt|mb|flex|grid|text|bg)-[a-z0-9]+/g) || []).length > 20)
  add('Bootstrap', 'Stil', /bootstrap(\.min)?\.(css|js)/.test(html) || has('.container .row .col, .navbar-expand-lg'))
  add('Google Analytics', 'Analiz', /googletagmanager\.com|google-analytics\.com/.test(html))
  add('Cloudflare', 'Ağ', /cdn-cgi\//.test(html))
  add('Sentry', 'İzleme', /sentry(-cdn)?\.|browser\.sentry/.test(scripts))
  add('Service Worker', 'Özellik', !!navigator.serviceWorker?.controller)

  // Yüklenme süreleri
  const nav = performance.getEntriesByType('navigation')[0]
  const res = performance.getEntriesByType('resource')
  const speed = nav
    ? {
        ttfb: Math.round(nav.responseStart - nav.startTime),
        dom: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
        load: Math.round((nav.loadEventEnd || performance.now()) - nav.startTime),
        requests: res.length + 1,
        bytes: Math.round(res.reduce((s, r) => s + (r.transferSize || 0), nav.transferSize || 0)),
      }
    : null

  return { url: location.href, host: location.host, og, tags, structure, tech, speed }
})()
