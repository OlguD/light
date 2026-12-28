// Arayüzde gösterilen sayfa görselleri ve videoları. Arayüz bunları kendisi yüklese kendi oturumunu
// kullanırdı: Tor ve gizli pencerede site gerçek IP'yi ve normal çerezleri görürdü. Bunun yerine
// light-onizleme:// adresi, dosyayı sayfanın kendi oturumu ve kaynak adresiyle getirir.

import { protocol, Session } from 'electron'
import crypto from 'node:crypto'
import { referrerFor } from './downloads'

const SCHEME = 'light-onizleme'
interface Batch {
  ses: Session
  page: string
  urls: string[]
}
const batches = new Map<string, Batch>()

// Uygulama hazır olmadan önce çağrılmalı
export function registerPreviewScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true } }])
}

// Tahmin edilemeyen anahtar: web sayfaları bu adresleri kuramaz. Son birkaç liste tutulur.
export function previewUrls(ses: Session, page: string, urls: string[]): string[] {
  const token = crypto.randomBytes(16).toString('hex')
  batches.set(token, { ses, page, urls })
  while (batches.size > 6) batches.delete(batches.keys().next().value!)
  return urls.map((u, i) => (/^data:image\//i.test(u) ? u : /^https?:/i.test(u) ? `${SCHEME}://${token}/${i}` : ''))
}

export function forgetPreviews(ses: Session) {
  for (const [k, b] of batches) if (b.ses === ses) batches.delete(k)
}

export function servePreviews(ui: Session) {
  ui.protocol.handle(SCHEME, async (req) => {
    const u = new URL(req.url)
    const batch = batches.get(u.hostname)
    const url = batch?.urls[Number(u.pathname.slice(1))]
    if (!batch || !url || !/^https?:/i.test(url)) return new Response(null, { status: 404 })
    const range = req.headers.get('range')
    const referrer = referrerFor(batch.page, url)
    try {
      const res = await batch.ses.fetch(url, {
        headers: { ...(range && { Range: range }), ...(referrer && { Referer: referrer }) },
        credentials: 'include',
        signal: req.signal,
      } as RequestInit)
      const type = res.headers.get('content-type') ?? ''
      if (!res.ok || /^text\/|json|javascript/i.test(type)) {
        res.body?.cancel().catch(() => {})
        return new Response(null, { status: 415 })
      }
      const headers = new Headers()
      for (const h of ['content-type', 'content-range', 'accept-ranges']) if (res.headers.get(h)) headers.set(h, res.headers.get(h)!)
      // Sıkıştırılmış yanıtta (SVG) uzunluk açılmış hâline uymaz
      if (!res.headers.get('content-encoding') && res.headers.get('content-length')) headers.set('content-length', res.headers.get('content-length')!)
      return new Response(res.body, { status: res.status, headers })
    } catch {
      return new Response(null, { status: 502 })
    }
  })
}
