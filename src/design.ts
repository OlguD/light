// Tasarım araçları: İncele (font, renk, CSS, ölçü), renk damlalığı için sayfa görüntüsü
// ve sayfanın renk/yazı tipi/görsel özeti. Sayfaya eklenen kodlar ui/design-*.js dosyalarında.

import { clipboard, WebContents } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const WORLD = 1005
const ui = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8')

// Sayfaya eklenen kod panoya doğrudan yazamaz; ana sürece konsol üzerinden mesaj atar.
// Sayfanın kendi kodu bu mesajı taklit edemesin diye her açılışta rastgele bir anahtar kullanılır.
const KEY = '__light_copy_' + crypto.randomBytes(12).toString('hex') + '__'
let inspectCode: string | null = null
let summaryCode: string | null = null

export function listenForCopies(wc: WebContents, toast: (text: string) => void) {
  wc.on('console-message', (...args: unknown[]) => {
    // Electron 45: (event) içinde message; eski imza: (event, level, message)
    const e = args[0] as { message?: string }
    const message = typeof e?.message === 'string' ? e.message : String(args[2] ?? '')
    if (!message.startsWith(KEY)) return
    try {
      const { text, label } = JSON.parse(message.slice(KEY.length)) as { text: string; label: string }
      clipboard.writeText(text)
      toast(`${label} kopyalandı`)
    } catch {}
  })
}

export async function toggleInspect(wc: WebContents) {
  inspectCode ??= ui('design-inspect.js').replace('__NONCE__', KEY)
  await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: inspectCode }])
  wc.focus()
}

export interface PageSummary {
  url: string
  host: string
  colors: { hex: string; kinds: string[] }[]
  fonts: { family: string; stack: string; weights: number[]; sizes: number[]; web: boolean }[]
  images: { src: string; w: number; h: number; kind: string }[]
}

export interface PageMedia {
  url: string
  host: string
  items: { kind: 'image' | 'video' | 'audio'; src: string; w: number; h: number; text: string; poster: string }[]
}

let mediaCode: string | null = null
export async function pageMedia(wc: WebContents): Promise<PageMedia | null> {
  mediaCode ??= ui('media-scan.js')
  try {
    return (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: mediaCode }])) as PageMedia
  } catch {
    return null
  }
}

export async function pageSummary(wc: WebContents): Promise<PageSummary | null> {
  summaryCode ??= ui('design-summary.js')
  try {
    return (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: summaryCode }])) as PageSummary
  } catch {
    return null
  }
}

// ---------- Depolama: çerezler, localStorage, sessionStorage ----------

export type StoreKind = 'cookies' | 'local' | 'session'
export interface StoreItem {
  key: string
  value: string
  meta?: string // çerezlerde alan adı, yol, süre ve bayraklar
}

const storeName = (kind: StoreKind) => (kind === 'local' ? 'localStorage' : 'sessionStorage')

export async function readStore(wc: WebContents, kind: StoreKind): Promise<StoreItem[] | null> {
  const url = wc.getURL()
  if (!/^https?:/.test(url)) return null
  try {
    if (kind === 'cookies') {
      const list = await wc.session.cookies.get({ url })
      return list.map((c) => {
        const flags = [c.httpOnly && 'HttpOnly', c.secure && 'Secure', c.sameSite && c.sameSite !== 'unspecified' && `SameSite=${c.sameSite}`].filter(Boolean)
        const until = c.session || !c.expirationDate ? 'oturum boyunca' : new Date(c.expirationDate * 1000).toLocaleDateString('tr-TR')
        return { key: c.name, value: c.value, meta: [c.domain, c.path, until, ...flags].join(' · ') }
      })
    }
    const code = `(() => { const s = ${storeName(kind)}; return Array.from({ length: s.length }, (_, i) => { const k = s.key(i); return { key: k, value: s.getItem(k) } }) })()`
    return (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])) as StoreItem[]
  } catch {
    return null
  }
}

export async function writeStore(wc: WebContents, kind: StoreKind, action: 'set' | 'remove' | 'clear', key = '', value = '') {
  const url = wc.getURL()
  if (!/^https?:/.test(url)) return
  if (kind === 'cookies') {
    const ses = wc.session.cookies
    if (action === 'set') {
      // Var olan çerezin alanını, yolunu ve süresini koru; sadece değeri değişsin
      const old = (await ses.get({ url, name: key }))[0]
      await ses.set({
        url,
        name: key,
        value,
        path: old?.path ?? '/',
        domain: old && old.domain?.startsWith('.') ? old.domain : undefined,
        secure: old?.secure,
        httpOnly: old?.httpOnly,
        sameSite: old?.sameSite,
        expirationDate: old?.expirationDate,
      })
    }
    if (action === 'remove') await ses.remove(url, key)
    if (action === 'clear') for (const c of await ses.get({ url })) await ses.remove(url, c.name)
    return
  }
  const s = storeName(kind)
  const code =
    action === 'set' ? `${s}.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`
    : action === 'remove' ? `${s}.removeItem(${JSON.stringify(key)})`
    : `${s}.clear()`
  await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])
}

// ---------- Sayfa bilgisi ----------

let infoCode: string | null = null

export async function pageInfo(wc: WebContents) {
  const url = wc.getURL()
  if (!/^https?:/.test(url)) return null
  infoCode ??= ui('page-info.js')
  try {
    const info = (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: infoCode }])) as Record<string, unknown>
    // Sunucunun yanıt başlıkları: sayfanın kendi oturumundan, aynı adrese hafif bir HEAD isteği
    const headers: Record<string, string> = {}
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 4000)
      const res = await wc.session.fetch(url, { method: 'HEAD', signal: ctrl.signal, cache: 'no-store' } as RequestInit)
      clearTimeout(timer)
      for (const k of ['server', 'x-powered-by', 'content-type', 'cache-control', 'content-encoding', 'strict-transport-security', 'content-security-policy', 'cf-ray', 'x-vercel-id', 'x-nf-request-id', 'via']) {
        const v = res.headers.get(k)
        if (v) headers[k] = v
      }
    } catch {}
    return { ...info, headers }
  } catch {
    return null
  }
}
