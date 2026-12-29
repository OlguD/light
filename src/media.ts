// Sayfada oynayan video ve sesleri yakalar: düz dosyalar, HLS/DASH yayınları ve Instagram/Facebook parçaları.
// İndirme paneli açılınca bunların kaliteleri ve süresi okunur; ekrandaki video öne alınır.

import { Session, WebContents, webContents } from 'electron'
import { referrerFor } from './downloads'
import { instagramPage, instagramVideos } from './instagram'
import { describeFile, describeStream, MediaDetails, MediaOption, Net, Protected } from './stream'

const MIN_SIZE = 300 * 1024 // daha küçükleri arayüz sesi, reklam vb.
const MIN_GROUP = 100 * 1024
const WAIT = 9000
type Caught = MediaInfo & { page: string } // hangi adresteyken yakalandı (sayfa yenilenmeden gezilen siteler)
const found = new Map<number, Caught[]>()
let changed: (wcId: number) => void = () => {}

// Instagram ve Facebook: aynı videonun parçaları, kaliteleri ve sesi tek kayıtta toplanır
interface Group {
  reps: Map<string, { url: string; p: number; rate: number; codecs: string }>
  audio: string
  duration: number
  bytes: number // gelen miktar; sadece başlığı yüklenmiş komşu videolar listelenmez
}
const groups = new Map<number, Map<string, Group>>()
// Panelde gösterilen videolar ve indirme bilgileri
interface Source {
  info: MediaInfo
  details: MediaDetails
}
const sources = new Map<number, Map<string, Source>>()

const pageOf = (wc: WebContents | undefined) => wc?.getURL().split('#')[0] ?? ''
const isAudio = (name: string) => /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus)$/i.test(name)
// Sayfa yenilenmeden başka videoya geçildiyse eskiler ayıklanır
function caughtOn(wcId: number) {
  const all = found.get(wcId) ?? []
  const here = all.filter((m) => m.page === pageOf(webContents.fromId(wcId)))
  return here.length ? here : all
}
const groupsOf = (wcId: number) => [...(groups.get(wcId)?.values() ?? [])].filter((g) => g.reps.size && g.bytes >= MIN_GROUP).reverse()
const best = (g: Group) => [...g.reps.values()].sort((a, b) => b.rate - a.rate)[0]
function videoTitle(wcId: number) {
  const title = cleanTitle(webContents.fromId(wcId)?.getTitle() ?? '')
  const user = /^https:\/\/www\.tiktok\.com\/(@[\w.]+)/.exec(webContents.fromId(wcId)?.getURL() ?? '')?.[1]
  if (user && /^TikTok\b/.test(title)) return `TikTok ${user}`
  return /^(Instagram|Facebook)?$/.test(title) ? `${title || 'Sayfadaki'} video` : title
}

// Ağdan yakalananlar: araç çubuğundaki nokta ve galeri için
export function mediaOf(wcId: number): MediaInfo[] {
  return [
    ...groupsOf(wcId).slice(0, 3).map((g) => ({ url: best(g).url, name: `${videoTitle(wcId)}.mp4`, size: Math.round((best(g).rate * g.duration) / 8) })),
    ...caughtOn(wcId).map(({ page: _p, ...m }) => m),
  ]
}
export const sourceOf = (wcId: number, url: string) => sources.get(wcId)?.get(url)

// Ekranda en çok yer kaplayan video; gömülü oynatıcılar için alt çerçevelere de bakılır
const SCAN = `(() => {
  let top = null
  const all = []
  const walk = (root) => {
    all.push(...root.querySelectorAll('video'))
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot)
  }
  walk(document)
  for (const v of all) {
    const r = v.getBoundingClientRect()
    const area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
    if (area > 20000 && (!top || area > top.area)) top = { area, duration: v.duration, time: v.currentTime, src: v.currentSrc, poster: v.poster }
  }
  return top && { ...top, live: top.duration === Infinity, duration: Number.isFinite(top.duration) ? top.duration : 0 }
})()`
interface Seen {
  area: number
  duration: number
  time: number
  src: string
  poster: string
  live: boolean
}
export async function visibleVideo(wc: WebContents): Promise<Seen | null> {
  const wait = new Promise<null>((r) => setTimeout(() => r(null), 1200))
  const all = await Promise.all(wc.mainFrame.framesInSubtree.slice(0, 30).map((f) => Promise.race([f.executeJavaScript(SCAN).catch(() => null) as Promise<Seen | null>, wait])))
  const ok = all.filter((x): x is Seen => !!x && typeof x === 'object' && Number.isFinite(x.area) && Number.isFinite(x.duration) && Number.isFinite(x.time))
  const top = ok.sort((a, b) => b.area - a.area)[0]
  return top ? { ...top, src: String(top.src ?? ''), poster: String(top.poster ?? '') } : null
}

const near = (all: Group[], seen: Seen | null) => {
  const same = all.filter((g) => seen?.duration && Math.abs(g.duration - seen.duration) <= 1.5)
  return same.length ? same.slice(0, 2) : all.slice(0, 3)
}

function groupOptions(g: Group): MediaOption[] {
  const list = [...g.reps.values()].sort((a, b) => b.rate - a.rate)
  const shown = list.filter((r, i) => list.findIndex((x) => x.p === r.p) === i && (r.p >= 360 || list.length === 1)).slice(0, 6)
  const audio = g.audio ? [{ type: 'mp4' as const, url: g.audio, kind: 'soun' as const }] : []
  const options = (shown.length ? shown : list.slice(0, 1)).map((r): MediaOption => ({
    id: r.url, label: r.p ? (r.p >= 2160 ? '4K' : `${r.p}p`) : 'Video', size: Math.round((r.rate * g.duration) / 8), audio: false,
    note: /vp0?9/i.test(r.codecs) ? 'VP9' : /av0?1/i.test(r.codecs) ? 'AV1' : '', parts: [{ type: 'mp4', url: r.url, kind: 'vide' }, ...audio],
  }))
  if (audio.length) options.push({ id: 'ses', label: 'Ses', size: Math.round((g.duration * 64000) / 8), audio: true, note: '', parts: audio })
  return options
}

// Panel açılırken: sayfadaki videolar, ekrandaki önde. `tool`: ekrandaki video tanınmadı, yt-dlp denenebilir.
export async function readPage(wc: WebContents, ses: Session): Promise<PageVideos> {
  const id = wc.id
  const page = pageOf(wc)
  const none: PageVideos = { page, list: [], tool: '', note: '' }
  if (!/^https?:/.test(page)) return none
  const signal = AbortSignal.timeout(WAIT)
  const net = (url: string): Net => ({ ses, signal, referrer: referrerFor(page, url) })
  let list: Source[] = []
  let note = ''
  const seen = await visibleVideo(wc)
  if (instagramPage(page)) {
    const post = await instagramVideos(wc, ses)
    list = await Promise.all(post.map(async ({ code: _c, asset, ...info }) => {
      const details = await describeFile(net(info.url), info.url, info.size)
      // Sayfanın oynattığı daha yüksek kaliteler de seçilebilir
      const g = groups.get(id)?.get(asset)
      const top = Math.max(0, ...details.options.map((o) => parseInt(o.label) || 0))
      const more = g ? groupOptions(g).filter((o) => !o.audio && (o.label === '4K' || parseInt(o.label) > top)) : []
      return { info, details: { ...details, options: [...more, ...details.options] } }
    }))
  }
  if (!list.length) {
    const title = `${videoTitle(id)}.mp4`
    const caught = caughtOn(id)
    const bare = (u: string) => u.split(/[?#]/)[0]
    const inner = new Set<string>()
    const masters = new Set<string>() // kaliteleri sıralayan ana listeler
    const streams = await Promise.all(caught.filter((m) => m.stream).slice(-30).map(async (m): Promise<Source | null> => {
      try {
        const d = await describeStream(net(m.url), m.url)
        d?.inner.forEach((u) => inner.add(bare(u)))
        if (d?.inner.length) masters.add(m.url)
        return d && { info: { url: m.url, name: title, size: d.options[0].size }, details: d }
      } catch (err) {
        if (err instanceof Protected || /^Canlı/.test((err as Error).message)) note = (err as Error).message
        return null
      }
    }))
    const good = streams.filter((s): s is Source => !!s && (masters.has(s.info.url) || !inner.has(bare(s.info.url))))
      .filter((s, _i, all) => masters.has(s.info.url) || !all.some((x) => masters.has(x.info.url)))
    // Yayın varsa yakalanan küçük dosyalar onun dilimleridir
    const files = caught.filter((m) => !m.stream && (!good.length || m.url === seen?.src)).slice(-6)
    list = [
      // Akışta komşu videolar da yüklenir: ekrandakinin süresini tutan, yoksa son yüklenenler
      ...near(groupsOf(id), seen).map((g) => {
        const options = groupOptions(g)
        return { info: { url: options[0].id, name: title, size: options[0].size }, details: { duration: g.duration, options } }
      }),
      ...good,
      ...(await Promise.all(files.map(async ({ page: _p, ...info }) => {
        const details = await describeFile(net(info.url), info.url, info.size)
        if (isAudio(info.name)) details.options.forEach((o) => Object.assign(o, { label: 'Ses', audio: true }))
        return { info, details }
      }))).filter((s) => s.details.duration || !seen?.src.startsWith('blob:')), // süresiz dosya, yayının bir dilimidir
    ]
  }
  if (wc.isDestroyed() || (pageOf(wc) !== page && !instagramPage(page))) return none
  const matches = (s: Source) => s.info.url === seen?.src || (!!seen?.duration && Math.abs(s.details.duration - seen.duration) <= 2)
  // Komşu videoların süresi birbirine yakın olabilir: en yakını ekrandakidir
  const far = (s: Source) => (s.info.url === seen?.src ? 0 : matches(s) ? Math.abs(s.details.duration - seen!.duration) : 1e9)
  list.sort((a, b) => far(a) - far(b) || (instagramPage(page) ? 0 : b.details.duration - a.details.duration))
  list = list.slice(0, 20)
  if (seen && /^https?:/.test(seen.poster) && list[0] && !list[0].info.poster) list[0].info.poster = seen.poster
  sources.set(id, new Map(list.map((s) => [s.info.url, s])))
  // Ekranda uzun bir video oynuyor ama yakalananlar arasında yok
  const missing = !!seen && !seen.live && !list.some((s) => matches(s) || s.details.duration >= seen.duration - 2 || (!seen.duration && s.details.duration))
  if (seen?.live && !list.length) note = 'Canlı yayın bitmeden indirilemez'
  return { page, list: list.map((s) => s.info), tool: missing && !note ? page : '', note: list.length ? '' : note }
}
export function onMediaChange(cb: (wcId: number) => void) {
  changed = cb
}

const header = (h: Record<string, string[]> | undefined, name: string) => Object.entries(h ?? {}).find(([k]) => k.toLowerCase() === name)?.[1]?.[0] ?? ''

const cleanTitle = (t: string) => t.replace(/^\(\d+\+?\)\s*/, '').replace(/ \/ X$| - video Dailymotion$| on Vimeo$/, '').trim().slice(0, 100)
// "AQOuBvDS-_rZd6YbUmxQShg5JKF…" gibi adlar kimseye bir şey anlatmaz
const isRandom = (name: string) =>
  name.length > 120 || name.replace(/\.\w+$/, '').split(/[-_. ]/).some((w) => /^[0-9a-f]{24,}$/i.test(w) || (w.length >= 18 && /\d/.test(w) && /[a-z]/.test(w) && /[A-Z]/.test(w)))

function fileName(url: string, type: string, title: string): string {
  let name = ''
  try {
    name = decodeURIComponent(new URL(url).pathname).split('/').pop() ?? ''
  } catch {}
  if (!isRandom(name) && /^[^.].*\.(mp4|m4v|webm|mov|mkv|mp3|m4a|aac|ogg|oga|ogv|opus|flac|wav)$/i.test(name)) return name
  const ext = { 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/webm': 'webm' }[type] ?? (type.startsWith('audio/') ? 'mp3' : 'mp4')
  return `${cleanTitle(title) || 'video'}.${ext}`
}

// Parça adresi (bytestart/byteend) ise videonun kaydına ekler
function addPiece(id: number, url: URL): boolean {
  const from = Number(url.searchParams.get('bytestart') ?? NaN)
  const to = Number(url.searchParams.get('byteend') ?? NaN)
  if (!/(^|\.)(fbcdn\.net|cdninstagram\.com)$/.test(url.hostname) || !(to >= from)) return false
  let tag: { vencode_tag?: string; xpv_asset_id?: number; bitrate?: number; duration_s?: number } = {}
  try {
    tag = JSON.parse(Buffer.from(url.searchParams.get('efg') ?? '', 'base64').toString()) ?? {}
  } catch {}
  url.searchParams.delete('bytestart')
  url.searchParams.delete('byteend')
  const all = groups.get(id) ?? new Map<string, Group>()
  const key = String(tag.xpv_asset_id ?? url.pathname)
  const g = all.get(key) ?? { reps: new Map(), audio: '', duration: 0, bytes: 0 }
  const shown = g.bytes >= MIN_GROUP
  const name = tag.vencode_tag ?? ''
  g.duration = Number(tag.duration_s) || g.duration
  if (/audio/i.test(name)) g.audio = url.href
  else {
    g.reps.set(url.pathname, { url: url.href, rate: Number(tag.bitrate) || 0, p: Number(/_(\d{3,4})p/.exec(name)?.[1]) || 0, codecs: name })
    g.bytes += to - from + 1
  }
  all.delete(key) // en son izlenen sonda durur
  all.set(key, g)
  while (all.size > 30) all.delete(all.keys().next().value!)
  groups.set(id, all)
  if (!shown && g.bytes >= MIN_GROUP) changed(id)
  return true
}

function add(id: number, m: MediaInfo) {
  const list = found.get(id) ?? []
  if (list.some((x) => x.url === m.url)) return
  found.set(id, [...list, { ...m, page: pageOf(webContents.fromId(id)) }].slice(-40))
  changed(id)
}

export function watchMedia(ses: Session) {
  ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (d) => {
    const id = d.webContentsId
    if (id === undefined) return
    if (d.resourceType === 'mainFrame') {
      for (const m of [found, groups, sources]) for (const old of m.keys()) if (!webContents.fromId(old)) m.delete(old) // kapanan sekmeler
      const had = [found, groups, sources].map((m) => m.delete(id))
      if (had.some(Boolean)) changed(id)
      return
    }
    const type = header(d.responseHeaders, 'content-type').split(';')[0].trim().toLowerCase()
    const target = new URL(d.url)
    if (/mpegurl|dash\+xml/.test(type) || /\.(m3u8|mpd)$/i.test(target.pathname)) {
      if (d.statusCode < 200 || d.statusCode > 206 || /(^|\.)(youtube|googlevideo)\.com$/.test(target.hostname)) return
      add(id, { url: d.url, name: 'yayin', size: 0, stream: true })
      return
    }
    if (!/^(video|audio)\//.test(type) || /mp2t|mpegurl|iso\.segment/.test(type) || (d.statusCode !== 200 && d.statusCode !== 206)) return
    const url = new URL(d.url)
    if (/\.(ts|m4s|m3u8|mpd)$/i.test(url.pathname) || /(^|\.)googlevideo\.com$/.test(url.hostname)) return
    if (addPiece(id, new URL(d.url))) return
    const size = Number(header(d.responseHeaders, 'content-range').split('/')[1]) || Number(header(d.responseHeaders, 'content-length')) || 0
    if (size && size < MIN_SIZE) return
    add(id, { url: d.url, name: fileName(d.url, type, webContents.fromId(id)?.getTitle() ?? ''), size })
  })
}
