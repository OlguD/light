// Arayüz: odak modu paneli, araç çubuğundaki sayaç ve örtülen sitenin yerinde duran ekran.
// ui.ts ile aynı sayfada çalışır, onun yardımcılarını kullanır.

const FOCUS_SUGGESTED = ['youtube.com', 'instagram.com', 'x.com', 'tiktok.com', 'reddit.com', 'facebook.com', 'netflix.com', 'twitch.tv']
let focusMinutes = 0 // panelde seçili süre
let focusTick = 0
let focusStopAt = 0 // erken bitirme düğmesinin açılacağı an; 0: istenmedi

const focusLeft = () => Math.max(0, (state?.focus.until ?? 0) - Date.now())
const countdown = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  const h = Math.floor(s / 3600)
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`
}

async function openFocus() {
  hidePanels()
  if (!(await openOverlay())) return
  focusStopAt = 0
  focusMinutes = state!.focus.minutes
  $('#focus-msg').textContent = ''
  renderFocusPanel()
  anchorPanel(focusPanel, state!.focus.active ? $('#focus-btn') : $('#tools-btn'))
  focusPanel.hidden = false
}

function renderFocusPanel() {
  const f = state!.focus
  focusPanel.classList.toggle('running', f.active)
  $('#focus-sub').textContent = f.active ? `${new Date(f.until).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })} olunca biter` : 'Dikkatini dağıtan siteleri bir süre kapat'
  $('#focus-times').innerHTML = [15, 25, 50, 90].map((m) => `<button data-m="${m}" class="${m === focusMinutes ? 'on' : ''}" aria-pressed="${m === focusMinutes}">${m} dk</button>`).join('')
  const all = f.active ? f.sites : [...f.sites, ...FOCUS_SUGGESTED.filter((s) => !f.sites.includes(s))]
  $('#focus-sites').innerHTML = all
    .map((s) => (f.active ? `<span class="fsite on">${esc(s)}</span>` : `<button class="fsite${f.sites.includes(s) ? ' on' : ''}" data-s="${esc(s)}" aria-pressed="${f.sites.includes(s)}">${esc(s)}</button>`))
    .join('')
  const go = $<HTMLButtonElement>('#focus-go')
  go.disabled = !f.sites.length
  go.textContent = f.sites.length ? `${focusMinutes} dakika odaklan` : 'Önce bir site seç'
  tickFocus()
}

function tickFocus() {
  const f = state?.focus
  if (!f) return
  const left = focusLeft()
  const text = countdown(left)
  const part = f.active ? left / Math.max(1, f.until - f.started) : 0
  setText($('#focus-label'), text)
  setText($('#focus-left'), text)
  $('#focus-bar').style.width = part * 100 + '%'
  document.querySelectorAll<HTMLElement>('.cover-time').forEach((el) => setText(el, text))
  document.querySelectorAll<SVGElement>('.cover-ring .left').forEach((el) => (el.style.strokeDasharray = `${part * 100} 100`))
  const stop = $<HTMLButtonElement>('#focus-stop')
  const wait = Math.ceil((focusStopAt - Date.now()) / 1000)
  stop.disabled = focusStopAt > 0 && wait > 0
  setText(stop, !focusStopAt ? 'Erken bitir' : wait > 0 ? `Emin misin? ${wait}` : 'Evet, odağı bitir')
}

let coversHtml = ''
function renderFocus(s: UIState) {
  const f = s.focus
  $('#focus-btn').hidden = !f.active
  setText($('#tools-focus'), f.active ? 'Açık' : '')
  const html = s.covered
    .map(
      (c, i) => `<section class="cover" data-i="${i}">
      <div class="cover-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" /><circle class="left" cx="60" cy="60" r="56" pathLength="100" /></svg><b class="cover-time"></b></div>
      <h1>${esc(c.site)} odak bitene kadar kapalı</h1>
      <p>Açık sayfan olduğu gibi duruyor. Süre bitince bıraktığın yerden devam edersin.</p>
      <div><button class="chip primary" data-c="go">Başka bir adrese git</button><button class="chip" data-c="focus">Odak modu</button></div>
    </section>`,
    )
    .join('')
  const box = $('#covers')
  if (html !== coversHtml) box.innerHTML = coversHtml = html
  s.covered.forEach((c, i) => place(box.children[i] as HTMLElement, c.rect))
  clearInterval(focusTick)
  if (f.active) focusTick = window.setInterval(tickFocus, 1000)
  tickFocus()
  if (!focusPanel.hidden) renderFocusPanel()
}

$('#covers').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-c]')
  if (b?.dataset.c === 'go') openPalette('', false)
  if (b?.dataset.c === 'focus') openFocus()
})
$('#focus-btn').onclick = openFocus
$('#focus-times').addEventListener('click', (e) => {
  const m = Number((e.target as HTMLElement).closest<HTMLElement>('[data-m]')?.dataset.m)
  if (!m) return
  focusMinutes = m
  renderFocusPanel()
})
$('#focus-sites').addEventListener('click', (e) => {
  const s = (e.target as HTMLElement).closest<HTMLElement>('[data-s]')?.dataset.s
  if (!s) return
  const sites = state!.focus.sites
  api.focusSites(sites.includes(s) ? sites.filter((x) => x !== s) : [...sites, s])
})
$('#focus-form').onsubmit = (e) => {
  e.preventDefault()
  const input = $<HTMLInputElement>('#focus-add')
  const text = input.value.trim()
  const good = /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+/i.test(text)
  $('#focus-msg').textContent = good ? '' : 'Site adresi yaz, örneğin haberler.com'
  if (!good) return
  api.focusSites([...state!.focus.sites, text])
  input.value = ''
}
$('#focus-go').onclick = () => {
  closeOverlay()
  api.tool('focus-start', focusMinutes)
}
// Bir anlık hevesle bitirilmesin: düğme on saniye sonra açılır
$('#focus-stop').onclick = () => {
  if (!focusStopAt) {
    focusStopAt = Date.now() + 10_000
    return tickFocus()
  }
  closeOverlay()
  api.tool('focus-stop')
}
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('[data-open="focus"]')) openFocus()
})
api.onCommand((cmd) => cmd.type === 'focus' && openFocus())
api.onState(renderFocus)
if (state) renderFocus(state)
