// Instagram videoyu parça parça, görüntü ve sesi ayrı yollar. Sayfanın verisinde ise sesli, her yerde açılan
// tek dosya da vardır. İndirme paneli açılınca o an izlenen gönderinin verisi okunur; arka planda istek atılmaz.

import { nativeImage, Session, WebContents } from 'electron'

const WORLD = 1002
const WAIT = 6000

export interface PostVideo extends MediaInfo {
  code: string
  asset: string // sayfanın oynattığı kalitelerle eşleştirmek için
}

const isInstagram = (url: string) => URL.canParse(url) && /^(www\.)?instagram\.com$/.test(new URL(url).hostname)
export const instagramPage = isInstagram

// Adresteki gönderi; akışta ekranda en çok yer kaplayan videonun gönderisi
const FIND = `(() => {
  const code = (s) => /\\/(?:reels?|p|tv)\\/([\\w-]{8,})(?:[/?#]|$)/.exec(s)?.[1] || ''
  let id = code(location.pathname)
  if (!id) {
    const seen = (v) => { const r = v.getBoundingClientRect(); return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) }
    let el = [...document.querySelectorAll('video')].map((v) => [seen(v), v]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0])[0]?.[1]
    for (let i = 0; el && i < 40 && !id; i++, el = el.parentElement)
      for (const a of el.querySelectorAll('a[href]')) if ((id = code(a.getAttribute('href')))) break
  }
  const data = id ? [...document.querySelectorAll('script[type="application/json"]')].map((s) => s.textContent).filter((t) => t.includes('video_versions') && t.includes(id)) : []
  return { id, data }
})()`

// Akışta adres gönderiyi göstermeyebilir; ekrandaki oynatıcının bileşeni videonun numarasını taşır
const PLAYING = `(() => {
  const seen = (v) => { const r = v.getBoundingClientRect(); return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) }
  const v = [...document.querySelectorAll('video')].map((v) => [seen(v), v]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0])[0]?.[1]
  let f = v && v[Object.keys(v).find((k) => k.startsWith('__reactFiber'))]
  for (let i = 0; f && i < 60; i++, f = f.return) {
    const id = f.memoizedProps?.coreVideoPlayerMetaData?.videoFBID
    if (id) return String(id)
  }
  return ''
})()`
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
async function playingCode(wc: WebContents) {
  const id = /^\d{15,22}(?=_|$)/.exec(String(await wc.executeJavaScript(PLAYING).catch(() => '')))?.[0]
  let code = ''
  for (let n = BigInt(id ?? 0); n > 0n; n /= 64n) code = LETTERS[Number(n % 64n)] + code
  return code
}

type Node = Record<string, any>

function findPost(o: unknown, code: string, depth = 0): Node | null {
  if (!o || typeof o !== 'object' || depth > 80) return null
  const n = o as Node
  if (n.code === code && (n.video_versions || n.carousel_media)) return n
  for (const v of Object.values(n)) {
    const hit = findPost(v, code, depth + 1)
    if (hit) return hit
  }
  return null
}

function fromData(texts: string[], code: string): Node | null {
  for (const t of texts) {
    try {
      const hit = findPost(JSON.parse(t), code)
      if (hit) return hit
    } catch {}
  }
  return null
}

const web = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u) && URL.canParse(u)

async function thumb(ses: Session, url: unknown, signal: AbortSignal) {
  if (!web(url)) return ''
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(await (await ses.fetch(url, { signal } as RequestInit)).arrayBuffer()))
    return img.isEmpty() ? '' : `data:image/jpeg;base64,${img.resize({ width: 96, quality: 'good' }).toJPEG(80).toString('base64')}`
  } catch {
    return ''
  }
}

async function sizeOf(ses: Session, url: string, signal: AbortSignal) {
  try {
    const res = await ses.fetch(url, { headers: { Range: 'bytes=0-0' }, signal } as RequestInit)
    res.body?.cancel().catch(() => {})
    return Number(res.headers.get('content-range')?.split('/')[1]) || 0
  } catch {
    return 0
  }
}

// Ekrandaki gönderinin videoları; bulunamazsa boş
export async function instagramVideos(wc: WebContents, ses: Session): Promise<PostVideo[]> {
  if (!isInstagram(wc.getURL())) return []
  const signal = AbortSignal.timeout(WAIT)
  try {
    const find = () => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: FIND }]) as Promise<{ id: string; data: string[] }>
    let { id, data } = await find()
    if (!id) id = await playingCode(wc)
    // Reels akışı adresini videodan biraz sonra günceller
    for (let i = 0; !id && i < 6 && /^\/reels\/?$/.test(new URL(wc.getURL()).pathname); i++) {
      await new Promise((r) => setTimeout(r, 400))
      ;({ id, data } = await find())
    }
    if (!/^[\w-]{8,}$/.test(id)) return []
    let post = fromData(data, id)
    if (!post) {
      const res = await ses.fetch(`https://www.instagram.com/p/${id}/`, { headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, credentials: 'include', signal } as RequestInit)
      const html = await res.text()
      post = fromData([...html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((t) => t.includes('video_versions')), id)
    }
    if (!post) return []
    const parts = ((post.carousel_media ?? [post]) as Node[]).filter((p) => web(p?.video_versions?.[0]?.url)).slice(0, 20)
    const user = String(post.user?.username ?? 'Instagram')
    const line = String(post.caption?.text ?? '').split('\n')[0].replace(/#\S+/g, '').replace(/\s+/g, ' ').trim()
    const title = line ? `${user} - ${[...line].slice(0, 70).join('').trim()}` : `${user} - ${id}`
    return await Promise.all(
      parts.map(async (p, i) => {
        const url = p.video_versions[0].url as string
        const [size, poster] = await Promise.all([sizeOf(ses, url, signal), thumb(ses, p.image_versions2?.candidates?.at(-1)?.url, signal)])
        let asset = ''
        try {
          asset = String(JSON.parse(Buffer.from(new URL(url).searchParams.get('efg') ?? '', 'base64').toString()).xpv_asset_id ?? '')
        } catch {}
        return { code: id, asset, url, name: `${title}${parts.length > 1 ? ` (${i + 1})` : ''}.mp4`, size, poster }
      }),
    )
  } catch {
    return []
  }
}
