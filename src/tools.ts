// Sekmeler için yardımcı araçlar: site rengi, site verisini temizleme,
// tam sayfa ekran görüntüsü, JSON görüntüleyici ve kaydırma çubuğu stili.

import { nativeImage, Session, WebContents } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

// ---------- Site rengi (ortam ışığı için) ----------

// Hostname'den sabit bir renk: ikon okunamazsa her site yine kendi rengini alsın.
export function hostColor(host: string): string {
  let h = 0
  for (const c of host) h = (h * 31 + c.charCodeAt(0)) % 360
  return `hsl(${h}, 70%, 55%)`
}

export interface Icon {
  buffer: Buffer
  type: string
}

// İkonu sekmenin kendi oturumundan (gizli, VPN ya da Tor) indirir.
export async function fetchIcon(ses: Session, url: string): Promise<Icon | null> {
  try {
    const data = url.match(/^data:([^;,]*)[^,]*?(;base64)?,(.*)$/s)
    if (data) return { type: data[1], buffer: data[2] ? Buffer.from(data[3], 'base64') : Buffer.from(decodeURIComponent(data[3])) }
    const res = await ses.fetch(url)
    if (!res.ok) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim()
    return { type: type || (/\.svg(\?|$)/.test(url) ? 'image/svg+xml' : 'image/x-icon'), buffer: Buffer.from(await res.arrayBuffer()) }
  } catch {
    return null
  }
}

export function iconDataURL(icon: Icon): string | null {
  if (!icon.type.startsWith('image/') || icon.buffer.length > 300_000) return null
  return `data:${icon.type};base64,${icon.buffer.toString('base64')}`
}

// İkonun en canlı ortalama rengini bulur.
export function faviconColor({ buffer, type }: Icon): string | null {
  try {
    // SVG ikonlar resim olarak okunamıyor; içindeki ilk canlı rengi al.
    if (/svg/.test(type)) {
      const hexes = buffer.toString('utf8').match(/#[0-9a-f]{6}\b/gi) ?? []
      return hexes.find((h) => {
        const n = parseInt(h.slice(1), 16)
        const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
        return Math.max(r, g, b) - Math.min(r, g, b) > 50
      }) ?? null
    }

    const img = nativeImage.createFromBuffer(buffer)
    if (img.isEmpty()) return null
    const px = img.resize({ width: 12, height: 12, quality: 'good' }).toBitmap() // BGRA
    let r = 0, g = 0, b = 0, weight = 0
    for (let i = 0; i < px.length; i += 4) {
      const [pb, pg, pr, pa] = [px[i], px[i + 1], px[i + 2], px[i + 3]]
      if (pa < 128) continue
      const sat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb) // gri pikseller az sayılsın
      const w = 1 + sat * 4
      r += pr * w; g += pg * w; b += pb * w; weight += w
    }
    if (!weight) return null
    return `rgb(${Math.round(r / weight)}, ${Math.round(g / weight)}, ${Math.round(b / weight)})`
  } catch {
    return null
  }
}

// ---------- Site verisini temizle ----------

export async function clearSiteData(wc: WebContents) {
  const url = new URL(wc.getURL())
  const ses = wc.session
  await ses.clearStorageData({
    origin: url.origin,
    storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'shadercache'],
  })
  // Alt alan adlarına yazılmış çerezler (ör. .example.com) de gitsin.
  const host = url.hostname
  for (const cookie of await ses.cookies.get({})) {
    const domain = (cookie.domain ?? '').replace(/^\./, '')
    if (domain && (host === domain || host.endsWith('.' + domain))) {
      const cookieUrl = `${cookie.secure ? 'https' : 'http'}://${domain}${cookie.path ?? '/'}`
      await ses.cookies.remove(cookieUrl, cookie.name)
    }
  }
  wc.reloadIgnoringCache()
  return host
}

// ---------- Tam sayfa ekran görüntüsü ----------

export async function fullPageScreenshot(wc: WebContents): Promise<Electron.NativeImage> {
  const dbg = wc.debugger
  const attachedHere = !dbg.isAttached()
  if (attachedHere) dbg.attach('1.3')
  try {
    const metrics = await dbg.sendCommand('Page.getLayoutMetrics')
    const size = metrics.cssContentSize ?? metrics.contentSize
    const width = Math.ceil(size.width)
    const height = Math.min(Math.ceil(size.height), 16000) // çok uzun sayfalarda sınır
    const shot = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    })
    return nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'))
  } finally {
    if (attachedHere) dbg.detach()
  }
}

// ---------- Sayfaya eklenenler ----------

const ui = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8')
let jsonViewerCode: string | null = null

// İnce, oksuz kaydırma çubuğu. Mac'te sistemin kendi çubukları zaten böyle, dokunmuyoruz.
const SCROLLBAR_CSS = `
::-webkit-scrollbar{width:10px;height:10px;background:transparent}
::-webkit-scrollbar-button{display:none}
::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(128,134,146,.42);border-radius:8px;border:3px solid transparent;background-clip:content-box;min-height:40px}
::-webkit-scrollbar-thumb:hover{background-color:rgba(128,134,146,.7)}
`

export function decoratePage(wc: WebContents) {
  if (process.platform !== 'darwin') {
    wc.on('dom-ready', () => wc.insertCSS(SCROLLBAR_CSS).catch(() => {}))
  }

  // JSON yanıtlarını okunur hale getir. Ayrı bir "dünyada" çalışır, sayfanın koduna dokunmaz.
  wc.on('did-finish-load', async () => {
    try {
      const isJson = await wc.executeJavaScriptInIsolatedWorld(1001, [
        { code: `/json/.test(document.contentType) && !!document.body` },
      ])
      if (!isJson) return
      jsonViewerCode ??= ui('json-viewer.js')
      await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: jsonViewerCode }])
    } catch {}
  })
}

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
