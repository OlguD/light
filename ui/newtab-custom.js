// Yeni sekme: özelleştirme paneli. Her değişiklik hemen kaydedilir ve sayfada görünür.

const drawer = $('drawer')

function openDrawer() {
  if (!data) return
  drawer.hidden = false
  document.documentElement.classList.add('customizing')
  renderDrawer()
  $('drawer-close').focus()
}

function closeDrawer() {
  if (drawer.hidden) return
  drawer.hidden = true
  document.documentElement.classList.remove('customizing')
  $('customize').focus()
}

function renderDrawer() {
  if (drawer.hidden) return
  const p = data.prefs
  for (const b of drawer.querySelectorAll('[data-bg]')) b.setAttribute('aria-checked', String(b.dataset.bg === p.background))
  $('photo').textContent = p.background === 'foto' ? 'Fotoğrafı değiştir' : data.photo ? 'Fotoğrafını kullan' : 'Fotoğraf seç'
  $('dim-row').hidden = p.background !== 'foto'
  if (document.activeElement !== $('dim')) $('dim').value = p.dim
  if (document.activeElement !== $('name')) $('name').value = p.name
  for (const i of drawer.querySelectorAll('[data-pref]')) i.checked = p[i.dataset.pref]
  for (const b of drawer.querySelectorAll('[data-sites]')) b.setAttribute('aria-checked', String(b.dataset.sites === p.sites))

  const help = $('sites-help')
  help.replaceChildren()
  if (p.sites === 'auto') {
    help.append('Bir siteyi listeden çıkarmak için üzerine gelip × düğmesine bas. ')
    if (p.hidden.length) {
      const b = el('button', 'link', `Çıkarılan ${p.hidden.length} siteyi geri getir`)
      b.onclick = () => savePrefs({ hidden: [] })
      help.append(b)
    }
  }
  $('own').hidden = p.sites !== 'own'
  $('own-list').replaceChildren(...p.own.map(ownRow))
  $('own-form').hidden = p.own.length >= 16
}

let dragged = -1
function ownRow(s, i) {
  const li = el('li')
  const name = el('span', 'own-name', s.title || siteName(s.url))
  name.append(el('small', '', new URL(s.url).host))
  const move = (to) => {
    const own = [...data.prefs.own]
    own.splice(to, 0, ...own.splice(i, 1))
    return savePrefs({ own })
  }
  const button = (label, text, off, run) => {
    const b = el('button', 'x', text)
    b.title = label
    b.setAttribute('aria-label', `${s.title || siteName(s.url)}: ${label}`)
    b.disabled = off
    b.onclick = run
    return b
  }
  li.append(
    name,
    button('Yukarı taşı', '↑', i === 0, () => move(i - 1)),
    button('Aşağı taşı', '↓', i === data.prefs.own.length - 1, () => move(i + 1)),
    button('Kaldır', '×', false, () => savePrefs({ own: data.prefs.own.filter((_, k) => k !== i) })),
  )
  li.draggable = true
  li.ondragstart = () => (dragged = i)
  li.ondragover = (e) => {
    e.preventDefault()
    li.classList.add('over')
  }
  li.ondragleave = () => li.classList.remove('over')
  li.ondrop = (e) => {
    e.preventDefault()
    if (dragged < 0) return
    const own = [...data.prefs.own]
    own.splice(i, 0, ...own.splice(dragged, 1))
    dragged = -1
    savePrefs({ own })
  }
  return li
}

$('customize').onclick = () => (drawer.hidden ? openDrawer() : closeDrawer())
$('drawer-close').onclick = closeDrawer
for (const b of drawer.querySelectorAll('[data-bg]')) b.onclick = () => savePrefs({ background: b.dataset.bg })
$('photo').onclick = async () => {
  if (data.photo && data.prefs.background !== 'foto') return savePrefs({ background: 'foto' })
  setData(await light.pickPhoto())
}
$('dim').oninput = () => document.documentElement.style.setProperty('--dim', $('dim').value + '%')
$('dim').onchange = () => savePrefs({ dim: Number($('dim').value) })

let nameTimer = 0
$('name').oninput = () => {
  clearTimeout(nameTimer)
  nameTimer = setTimeout(() => savePrefs({ name: $('name').value }), 250)
}
for (const i of drawer.querySelectorAll('[data-pref]')) i.onchange = () => savePrefs({ [i.dataset.pref]: i.checked })
for (const b of drawer.querySelectorAll('[data-sites]'))
  b.onclick = () => {
    const patch = { sites: b.dataset.sites }
    // İlk kez kendi listesine geçince boş başlamasın: şu an görünen siteler kopyalanır
    if (patch.sites === 'own' && !data.prefs.own.length) patch.own = data.sites.map((s) => ({ url: s.url, title: siteName(s.url) }))
    savePrefs(patch)
  }

$('own-form').onsubmit = (e) => {
  e.preventDefault()
  let url = $('own-url').value.trim()
  if (url && !/^https?:\/\//i.test(url)) url = (/^(localhost|\d+(\.\d+){3})(:|\/|$)/.test(url) ? 'http://' : 'https://') + url
  const ok = url && !/\s/.test(url) && URL.canParse(url)
  const twice = ok && data.prefs.own.some((s) => new URL(s.url).href === new URL(url).href)
  $('own-error').textContent = !ok ? 'Geçerli bir adres yaz, örneğin github.com' : twice ? 'Bu adres listede zaten var' : ''
  if (!ok || twice) return $('own-url').focus()
  savePrefs({ own: [...data.prefs.own, { url: new URL(url).href, title: $('own-title').value.trim() }] })
  $('own-form').reset()
  $('own-url').focus()
}

document.addEventListener('keydown', (e) => e.key === 'Escape' && closeDrawer())
document.addEventListener('light-data', renderDrawer)
document.addEventListener(
  'light-data',
  () => {
    if (location.hash !== '#ozellestir') return
    history.replaceState(null, '', location.pathname)
    openDrawer()
  },
  { once: true },
)
