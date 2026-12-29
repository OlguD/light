// Arayüz: ekran görüntüsü düzenleyici. Çizimler ayrı nesneler olarak durur, kaydederken görüntüye işlenir.
// Bulanıklaştırma sayfanın piksellerini kullanmaz: tek bir ortalama renkten rastgele kareler üretir,
// bu yüzden altındaki yazı hiçbir yöntemle geri çıkarılamaz.

type ShotTool = 'move' | 'arrow' | 'box' | 'text' | 'blur' | 'crop'
interface Shape {
  k: 'arrow' | 'box' | 'text' | 'blur'
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  size: number // 0, 1, 2
  text?: string
  seed?: number
}
interface Area {
  x: number
  y: number
  w: number
  h: number
}
interface ShotDoc {
  shapes: Shape[]
  crop: Area | null
}

const SHOT_COLORS = ['#ff4d4f', '#ffc53d', '#3ecf8e', '#4c8dff', '#ffffff', '#15171c']
const EMPTY: ShotDoc = { shapes: [], crop: null }
let shotId = ''
let shotImg: HTMLImageElement | null = null
let shotHistory: ShotDoc[] = [EMPTY]
let shotAt = 0
let shotTool: ShotTool = 'arrow'
let shotColor = SHOT_COLORS[0]
let shotSize = 1
let shotPicked = -1 // taşınan ya da silinecek çizim
let shotDraft: ShotDoc | null = null // sürüklerken görünen hâl
let shotSaving = false

const shotView = $('#shot-view')
const shotPage = $('#shot-page')
const ink = $<HTMLCanvasElement>('#shot-ink')
const shotDoc = () => shotDraft ?? shotHistory[shotAt]
const shotUnit = () => Math.max(0.7, (shotImg?.naturalWidth ?? 1300) / 1300)
const shotScale = () => shotPage.clientWidth / (shotImg?.naturalWidth || 1)
const lineOf = (s: Shape) => [3, 5, 9][s.size] * shotUnit()
const fontOf = (s: Shape) => [18, 28, 44][s.size] * shotUnit()

async function openShot() {
  hidePanels()
  const shot = await api.readShot()
  if (!shot) return showToast('Düzenlenecek görüntü yok, önce ekran görüntüsü al')
  if (!(await openOverlay())) return
  const img = new Image()
  img.src = URL.createObjectURL(new Blob([shot.data as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
  const ok = await img.decode().then(() => true, () => false)
  if (!body.classList.contains('overlay')) return URL.revokeObjectURL(img.src)
  if (!ok) {
    URL.revokeObjectURL(img.src)
    closeOverlay()
    return showToast('Görüntü açılamadı')
  }
  // Aynı görüntü yeniden açılırsa çizimler kaldığı yerden sürer
  if (shot.id !== shotId) resetShot(shot.id)
  shotImg = img
  shotPicked = -1
  $('#shot-name').textContent = shot.name
  $('#shot-info').textContent = `${img.naturalWidth} × ${img.naturalHeight}`
  shotPage.querySelector('img')?.remove()
  shotPage.prepend(img)
  shotPanel.hidden = false
  fitShot()
  shotView.scrollTop = 0
  renderShotTools()
  shotPanel.querySelector<HTMLElement>('[data-t].on')?.focus()
}

function resetShot(id: string) {
  shotId = id
  shotHistory = [EMPTY]
  shotAt = 0
  shotPicked = -1
}

// Panel kapanınca büyük görüntü bellekten çıkar; çizimler durur
function closeShot() {
  finishText()
  if (shotImg) URL.revokeObjectURL(shotImg.src)
  shotImg?.remove()
  shotImg = null
  shotDraft = null
  ink.width = ink.height = 0
  if (shotAt && !shotSaving) showToast('Görüntü düzenlemen kaydedilmedi', { id: '', label: 'Devam et', run: openShot }, 7000)
}

// Görüntü pencereye sığar; uzun sayfalar genişliğe göre açılır ve kaydırılır
function fitShot() {
  if (!shotImg) return
  const w = shotImg.naturalWidth
  const h = shotImg.naturalHeight
  const byWidth = Math.min(1 / devicePixelRatio, (shotView.clientWidth - 48) / w)
  const whole = Math.min(byWidth, (shotView.clientHeight - 32) / h)
  const scale = whole < byWidth * 0.45 ? byWidth : whole
  Object.assign(shotPage.style, { width: Math.round(w * scale) + 'px', height: Math.round(h * scale) + 'px' })
  paintShot()
}

// ---------- Çizim ----------

const rectOf = (s: { x1: number; y1: number; x2: number; y2: number }): Area => ({ x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) })
const isDark = (hex: string) => parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.59 + parseInt(hex.slice(5, 7), 16) * 0.11 < 175

function drawShapes(ctx: CanvasRenderingContext2D, shapes: Shape[]) {
  // Örtülen yerler hep altta: üstüne yazı ya da ok konabilsin
  for (const s of shapes) if (s.k === 'blur') drawBlur(ctx, s)
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const s of shapes) {
    ctx.strokeStyle = ctx.fillStyle = s.color
    ctx.lineWidth = lineOf(s)
    if (s.k === 'box') {
      const r = rectOf(s)
      ctx.beginPath()
      ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(lineOf(s) * 1.5, r.w / 2, r.h / 2))
      ctx.stroke()
    }
    if (s.k === 'arrow') drawArrow(ctx, s)
    if (s.k === 'text') {
      const f = fontOf(s)
      ctx.font = `600 ${f}px 'Space Grotesk', system-ui, sans-serif`
      ctx.textBaseline = 'top'
      ctx.lineWidth = f / 5
      ctx.strokeStyle = isDark(s.color) ? '#fff' : 'rgba(10,12,16,.85)'
      s.text!.split('\n').forEach((line, i) => {
        ctx.strokeText(line, s.x1, s.y1 + i * f * 1.25)
        ctx.fillText(line, s.x1, s.y1 + i * f * 1.25)
      })
    }
  }
}

function drawArrow(ctx: CanvasRenderingContext2D, s: Shape) {
  const length = Math.hypot(s.x2 - s.x1, s.y2 - s.y1)
  const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
  const head = Math.min(lineOf(s) * 4.2, length)
  const at = (d: number, side: number): [number, number] => [s.x2 - Math.cos(angle) * d - Math.sin(angle) * side, s.y2 - Math.sin(angle) * d + Math.cos(angle) * side]
  ctx.beginPath()
  ctx.moveTo(s.x1, s.y1)
  ctx.lineTo(...at(head * 0.8, 0))
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(s.x2, s.y2)
  ctx.lineTo(...at(head, head * 0.52))
  ctx.lineTo(...at(head * 0.8, 0))
  ctx.lineTo(...at(head, -head * 0.52))
  ctx.closePath()
  ctx.lineWidth = lineOf(s) * 0.5
  ctx.stroke()
  ctx.fill()
}

function drawBlur(ctx: CanvasRenderingContext2D, s: Shape) {
  const r = rectOf(s)
  const x0 = Math.floor(r.x)
  const y0 = Math.floor(r.y)
  const x1 = Math.ceil(r.x + r.w)
  const y1 = Math.ceil(r.y + r.h)
  const cell = Math.max(6, Math.round(9 * shotUnit()))
  // Bembeyaz ya da simsiyah yerde de örtüldüğü belli olsun
  const base = [1, 3, 5].map((i) => Math.max(45, Math.min(205, parseInt(s.color.slice(i, i + 2), 16))))
  // Küçültülmüş görünümde karelerin arasından alttaki sızmasın
  ctx.fillStyle = `rgb(${base.join(',')})`
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
  let n = s.seed!
  for (let y = y0; y < y1; y += cell)
    for (let x = x0; x < x1; x += cell) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0
      const d = ((n >>> 16) % 45) - 22
      ctx.fillStyle = `rgb(${base.map((c) => Math.max(0, Math.min(255, c + d))).join(',')})`
      ctx.fillRect(x, y, Math.min(cell, x1 - x), Math.min(cell, y1 - y))
    }
}

// Seçilen yerin ortalama rengi: bölge tek piksele indirilir
function averageColor(r: Area) {
  const c = document.createElement('canvas')
  c.width = c.height = 1
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(shotImg!, r.x, r.y, r.w, r.h, 0, 0, 1, 1)
  return '#' + Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) => v.toString(16).padStart(2, '0')).join('')
}

let inkFrame = 0
function paintShot() {
  cancelAnimationFrame(inkFrame)
  inkFrame = requestAnimationFrame(() => {
    if (!shotImg || shotPanel.hidden) return
    const dpr = devicePixelRatio
    const w = shotView.clientWidth
    const h = shotView.clientHeight
    if (ink.width !== Math.round(w * dpr) || ink.height !== Math.round(h * dpr)) {
      ink.width = Math.round(w * dpr)
      ink.height = Math.round(h * dpr)
      Object.assign(ink.style, { width: w + 'px', height: h + 'px' })
    }
    const ctx = ink.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, ink.width, ink.height)
    const view = shotView.getBoundingClientRect()
    const page = shotPage.getBoundingClientRect()
    const scale = shotScale()
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, (page.left - view.left) * dpr, (page.top - view.top) * dpr)
    ctx.beginPath()
    ctx.rect(0, 0, shotImg.naturalWidth, shotImg.naturalHeight)
    ctx.clip()
    const doc = shotDoc()
    drawShapes(ctx, doc.shapes)
    if (doc.crop) {
      const c = doc.crop
      ctx.beginPath()
      ctx.rect(0, 0, shotImg.naturalWidth, shotImg.naturalHeight)
      ctx.rect(c.x, c.y, c.w, c.h)
      ctx.fillStyle = 'rgba(8,9,12,.68)'
      ctx.fill('evenodd')
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.5 / scale
      ctx.strokeRect(c.x, c.y, c.w, c.h)
    }
    const picked = doc.shapes[shotPicked]
    if (picked) {
      const b = bounds(picked)
      const pad = 6 / scale
      ctx.setLineDash([5 / scale, 4 / scale])
      ctx.strokeStyle = '#9db0ff'
      ctx.lineWidth = 1.5 / scale
      ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2)
      ctx.setLineDash([])
    }
  })
}

const measure = document.createElement('canvas').getContext('2d')!
function bounds(s: Shape): Area {
  if (s.k !== 'text') return rectOf(s)
  const f = fontOf(s)
  measure.font = `600 ${f}px 'Space Grotesk', system-ui, sans-serif`
  const lines = s.text!.split('\n')
  return { x: s.x1, y: s.y1, w: Math.max(...lines.map((l) => measure.measureText(l).width)), h: lines.length * f * 1.25 }
}

// İşaretçinin altındaki en üstteki çizim
function hitShape(x: number, y: number) {
  const near = 9 / shotScale()
  const shapes = shotDoc().shapes
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]
    if (s.k === 'arrow') {
      const dx = s.x2 - s.x1
      const dy = s.y2 - s.y1
      const t = Math.max(0, Math.min(1, ((x - s.x1) * dx + (y - s.y1) * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(x - s.x1 - t * dx, y - s.y1 - t * dy) < near + lineOf(s)) return i
      continue
    }
    const b = bounds(s)
    if (x < b.x - near || y < b.y - near || x > b.x + b.w + near || y > b.y + b.h + near) continue
    // Kutunun içi boştur, sadece kenarından tutulur
    if (s.k === 'box' && x > b.x + near && y > b.y + near && x < b.x + b.w - near && y < b.y + b.h - near) continue
    return i
  }
  return -1
}

// ---------- Geçmiş ----------

function commitShot(doc: ShotDoc) {
  shotDraft = null
  shotHistory = [...shotHistory.slice(0, shotAt + 1), doc]
  shotAt = shotHistory.length - 1
  renderShotTools()
}
function stepShot(by: number) {
  finishText()
  const next = shotAt + by
  if (next < 0 || next >= shotHistory.length) return
  shotAt = next
  shotPicked = -1
  renderShotTools()
}
function removePicked() {
  const doc = shotDoc()
  if (!doc.shapes[shotPicked]) return
  const shapes = doc.shapes.filter((_, i) => i !== shotPicked)
  shotPicked = -1
  commitShot({ ...doc, shapes })
}

function renderShotTools() {
  shotPanel.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => {
    const on = b.dataset.t === shotTool
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
  })
  shotPanel.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === shotColor)))
  shotPanel.querySelectorAll<HTMLElement>('[data-size]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === shotSize)))
  shotPanel.dataset.mode = shotTool
  $<HTMLButtonElement>('#shot-undo').disabled = !shotAt
  $<HTMLButtonElement>('#shot-redo').disabled = shotAt >= shotHistory.length - 1
  $<HTMLButtonElement>('#shot-save').disabled = !shotAt || shotSaving
  $('#shot-save').textContent = shotSaving ? 'Kaydediliyor' : 'Kaydet'
  $('#shot-tip').textContent = {
    move: shotPicked >= 0 ? 'Sürükleyerek taşı, silmek için ⌫' : 'Taşımak ya da silmek için bir çizime tıkla',
    arrow: 'Oku göstermek istediğin yere doğru sürükle',
    box: 'Çerçeve içine almak için sürükle',
    text: 'Yazmak istediğin yere tıkla',
    blur: 'Gizlemek istediğin yeri seç. Kaydedince altındaki geri getirilemez',
    crop: 'Kalmasını istediğin alanı seç, vazgeçmek için boş yere tıkla',
  }[shotTool]
  paintShot()
}

// ---------- İşaretçi ----------

const shotPoint = (e: PointerEvent) => {
  const r = shotPage.getBoundingClientRect()
  const scale = shotScale()
  const fit = (v: number, max: number) => Math.max(0, Math.min(max, v))
  return { x: fit((e.clientX - r.left) / scale, shotImg!.naturalWidth), y: fit((e.clientY - r.top) / scale, shotImg!.naturalHeight) }
}

shotPage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !shotImg || (e.target as HTMLElement).tagName === 'TEXTAREA') return
  e.preventDefault()
  if (finishText()) return
  const from = shotPoint(e)
  const doc = shotHistory[shotAt]
  const small = 6 / shotScale()
  if (shotTool === 'text') return startText(from.x, from.y)
  shotPicked = shotTool === 'move' ? hitShape(from.x, from.y) : -1
  const held = doc.shapes[shotPicked]
  renderShotTools()
  if (shotTool === 'move' && !held) return
  let made: ShotDoc | null = null
  const seed = (Math.random() * 2 ** 32) >>> 0
  const move = (ev: PointerEvent) => {
    const to = shotPoint(ev)
    let dx = to.x - from.x
    let dy = to.y - from.y
    made = null
    if (held) {
      if (Math.hypot(dx, dy) >= small / 3) made = { ...doc, shapes: doc.shapes.map((s) => (s === held ? { ...s, x1: s.x1 + dx, x2: s.x2 + dx, y1: s.y1 + dy, y2: s.y2 + dy } : s)) }
    } else if (shotTool === 'crop') {
      if (Math.min(Math.abs(dx), Math.abs(dy)) >= small * 2) {
        const r = rectOf({ x1: from.x, y1: from.y, x2: to.x, y2: to.y })
        made = { ...doc, crop: { x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) } }
      }
    } else {
      // Shift: ok 45 derecelik açılara, kutu kareye oturur
      if (ev.shiftKey && shotTool === 'arrow') {
        const a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4
        const l = Math.hypot(dx, dy)
        dx = Math.cos(a) * l
        dy = Math.sin(a) * l
      } else if (ev.shiftKey) {
        const m = Math.max(Math.abs(dx), Math.abs(dy))
        dx = m * (Math.sign(dx) || 1)
        dy = m * (Math.sign(dy) || 1)
      }
      const shape: Shape = { k: shotTool as Shape['k'], x1: from.x, y1: from.y, x2: from.x + dx, y2: from.y + dy, color: shotColor, size: shotSize }
      const r = rectOf(shape)
      if (Math.hypot(dx, dy) >= small && (shotTool === 'arrow' || Math.min(r.w, r.h) >= small / 2)) {
        if (shotTool === 'blur') Object.assign(shape, { seed, color: averageColor(r) })
        made = { ...doc, shapes: [...doc.shapes, shape] }
      }
    }
    shotDraft = made
    paintShot()
  }
  shotPage.setPointerCapture(e.pointerId)
  shotPage.addEventListener('pointermove', move)
  const end = (ev: PointerEvent) => {
    shotPage.removeEventListener('pointermove', move)
    shotPage.removeEventListener('pointerup', end)
    shotPage.removeEventListener('pointercancel', end)
    shotDraft = null
    if (ev.type === 'pointerup' && made) commitShot(made)
    else if (ev.type === 'pointerup' && shotTool === 'crop' && doc.crop) commitShot({ ...doc, crop: null })
    else paintShot()
  }
  shotPage.addEventListener('pointerup', end)
  shotPage.addEventListener('pointercancel', end)
})
shotPage.addEventListener('dblclick', (e) => {
  const at = shotPoint(e as PointerEvent)
  const i = hitShape(at.x, at.y)
  const s = shotDoc().shapes[i]
  if (shotTool === 'move' && s?.k === 'text') startText(s.x1, s.y1, i)
})

// ---------- Yazı ----------

let textBox: HTMLTextAreaElement | null = null
let textDone: (() => void) | null = null

function startText(x: number, y: number, edit = -1) {
  const doc = shotHistory[shotAt]
  const old = doc.shapes[edit]
  const style = { color: old?.color ?? shotColor, size: old?.size ?? shotSize }
  const box = document.createElement('textarea')
  const probe: Shape = { k: 'text', x1: x, y1: y, x2: x, y2: y, ...style, text: old?.text ?? '' }
  const f = fontOf(probe) * shotScale()
  box.value = probe.text!
  box.setAttribute('aria-label', 'Görüntüye yazı')
  Object.assign(box.style, { left: x * shotScale() + 'px', top: y * shotScale() + 'px', color: style.color, font: `600 ${f}px/1.25 'Space Grotesk', system-ui, sans-serif` })
  const grow = () => {
    const b = bounds({ ...probe, text: box.value || ' ' })
    Object.assign(box.style, { width: Math.max(40, b.w * shotScale() + f) + 'px', height: b.h * shotScale() + 4 + 'px' })
  }
  box.oninput = grow
  grow()
  if (old) {
    // Düzenlenirken eskisi altta görünmesin
    shotDraft = { ...doc, shapes: doc.shapes.filter((s) => s !== old) }
    shotPicked = -1
    paintShot()
  }
  shotPage.append(box)
  textBox = box
  textDone = () => {
    const text = box.value.replace(/\s+$/, '')
    box.remove()
    textBox = textDone = null
    shotDraft = null
    if (text === (old?.text ?? '')) return paintShot()
    const rest = old ? doc.shapes.filter((s) => s !== old) : doc.shapes
    commitShot({ ...doc, shapes: text ? [...rest, { ...probe, text }] : rest })
  }
  box.focus()
}
function finishText() {
  if (!textDone) return false
  textDone()
  return true
}

// ---------- Kaydetme ----------

async function exportShot(): Promise<Uint8Array | null> {
  const doc = shotHistory[shotAt]
  const img = shotImg!
  const area = doc.crop ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }
  const c = document.createElement('canvas')
  c.width = area.w
  c.height = area.h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.translate(-area.x, -area.y)
  ctx.drawImage(img, 0, 0)
  drawShapes(ctx, doc.shapes)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  c.width = c.height = 0
  return blob && new Uint8Array(await blob.arrayBuffer())
}

async function saveShot() {
  finishText()
  if (!shotAt || shotSaving) return
  shotSaving = true
  renderShotTools()
  const data = await exportShot().catch(() => null)
  const ok = !!data && (await api.saveShot(shotId, data).catch(() => false))
  if (ok) {
    resetShot('') // dosya artık düzenlenmiş hâli; yeniden açılırsa oradan sürer
    if (!shotPanel.hidden) closeOverlay()
  }
  shotSaving = false
  if (ok) return
  if (!data) showToast('Görüntü çok büyük, kaydedilemedi. Kırpıp yeniden dene')
  renderShotTools()
}

$('#shot-colors').innerHTML = SHOT_COLORS.map((c, i) => `<button data-color="${c}" style="--c:${c}" aria-label="${['Kırmızı', 'Sarı', 'Yeşil', 'Mavi', 'Beyaz', 'Siyah'][i]}"></button>`).join('')
shotPanel.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button')
  if (!b) return
  if (b.dataset.t) {
    finishText()
    shotTool = b.dataset.t as ShotTool
    shotPicked = -1
  }
  if (b.dataset.color) shotColor = b.dataset.color
  if (b.dataset.size) shotSize = Number(b.dataset.size)
  // Seçili çizimin rengi ve kalınlığı da değişir
  const doc = shotDoc()
  const s = doc.shapes[shotPicked]
  if (s && s.k !== 'blur' && (b.dataset.color || b.dataset.size)) return commitShot({ ...doc, shapes: doc.shapes.map((x) => (x === s ? { ...s, color: shotColor, size: shotSize } : x)) })
  renderShotTools()
})
$('#shot-undo').onclick = () => stepShot(-1)
$('#shot-redo').onclick = () => stepShot(1)
$('#shot-save').onclick = saveShot
$('#shot-close').onclick = closeOverlay
shotView.addEventListener('scroll', paintShot)
new ResizeObserver(() => {
  if (shotPanel.hidden || !shotImg) return
  finishText()
  fitShot()
}).observe(shotView)

window.addEventListener(
  'keydown',
  (e) => {
    if (shotPanel.hidden) return
    const cmd = e.metaKey || e.ctrlKey
    const stop = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    if (textBox) {
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
        stop()
        finishText()
      }
      return
    }
    if (cmd && e.key.toLowerCase() === 'z') {
      stop()
      stepShot(e.shiftKey ? 1 : -1)
    } else if (cmd && e.key.toLowerCase() === 's' && !e.shiftKey && !e.altKey) {
      stop()
      saveShot()
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && shotPicked >= 0) {
      stop()
      removePicked()
    } else if (e.key === 'Escape' && shotPicked >= 0) {
      stop()
      shotPicked = -1
      renderShotTools()
    }
  },
  true,
)
api.onCommand((cmd) => cmd.type === 'shot' && openShot())
