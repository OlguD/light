// Sayfada oynayan videonun kaynağını tanır (düz MP4, HLS, DASH), kalitelerini çıkarır ve tamamını ya da sadece
// istenen saniyeleri indirir. Kopya korumalı (DRM) yayınlara dokunulmaz.

import type { Session } from 'electron'
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { allowDownload } from './adblock'
import { ClipRange, planClip } from './clip'
import { clipBytes, describeMoov, MergeSource } from './mp4'

export interface Part {
  type: 'mp4' | 'hls' | 'dash'
  url: string
  rep?: string // DASH: gösterimin adı
  kind: 'vide' | 'soun' | 'both'
}
export interface MediaOption extends VideoChoice {
  parts: Part[]
  plain?: boolean // olduğu gibi inen tek dosya
}
export interface MediaDetails {
  duration: number
  options: MediaOption[]
}
interface Seg {
  url: string
  from?: number
  to?: number
  key?: { url: string; iv: Buffer }
  time: number
  length: number
}
interface Plan {
  init: Seg | null
  list: Seg[]
  zero?: number
}

export class Protected extends Error {}
const LIVE = 'Canlı yayın bitmeden indirilemez'
const STALE = 'Videonun adresi eskimiş, sayfayı yenileyip tekrar dene'

export type Net = { ses: Session; referrer: string; signal: AbortSignal }
async function get(net: Net, url: string, range = '') {
  allowDownload(new URL(url).href)
  const res = await net.ses.fetch(url, {
    headers: { ...(range && { Range: `bytes=${range}` }), ...(net.referrer && { Referer: net.referrer }) },
    credentials: 'include', cache: 'no-store', signal: net.signal,
  } as RequestInit)
  if (!res.ok) {
    res.body?.cancel().catch(() => {})
    throw new Error([401, 403, 404, 410].includes(res.status) ? STALE : `Sunucu ${res.status} döndü`)
  }
  return res
}
const text = async (net: Net, url: string) => {
  const t = await (await get(net, url)).text()
  if (t.length > 20_000_000) throw new Error('Yayın listesi çok büyük')
  return t
}
const abs = (u: string, base: string) => {
  const url = new URL(u, base)
  if (!/^https?:$/.test(url.protocol)) throw new Protected('Bu video kopya korumalı')
  return url.href
}

const labelOf = (p: number) => (p >= 2160 ? '4K' : `${p}p`)
const noteOf = (codecs: string) => (/vp0?9/i.test(codecs) ? 'VP9' : /av01/i.test(codecs) ? 'AV1' : '')

// Aynı kalitenin en iyisi; H.264 her yerde açıldığı için öne geçer
export function pick<T extends { p: number; rate: number; codecs: string }>(all: T[]) {
  const best = new Map<number, T>()
  for (const v of all) {
    const old = best.get(v.p)
    const rank = (x: T) => (noteOf(x.codecs) ? 0 : 1e12) + x.rate
    if (!old || rank(v) > rank(old)) best.set(v.p, v)
  }
  const list = [...best.values()].sort((a, b) => b.p - a.p)
  const good = list.filter((v) => v.p >= 360)
  return (good.length ? good : list).slice(0, 6)
}

// ---------- HLS ----------

function attrs(line: string) {
  const out: Record<string, string> = {}
  for (const m of line.slice(line.indexOf(':') + 1).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) out[m[1]] = m[2].replace(/^"|"$/g, '')
  return out
}

export function parseHls(source: string, base: string) {
  if (!/^\uFEFF?\s*#EXTM3U/.test(source)) throw new Error('Yayın listesi okunamadı')
  const lines = source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const variants: { url: string; p: number; rate: number; codecs: string; audio: string }[] = []
  const audios: { url: string; group: string; first: boolean }[] = []
  const list: (Seg & { init: Seg | null })[] = []
  let init: Seg | null = null
  let key: Seg['key'] | null = null
  let keyIv: Buffer | null = null
  let time = 0
  let length = 0
  let range = ''
  let end = false
  let sequence = 0
  let next = 0
  const spans = (r: string, after: number) => {
    const [n, o] = r.split('@').map(Number)
    const from = Number.isFinite(o) ? o : after
    return { from, to: from + n - 1 }
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.startsWith('#EXT-X-STREAM-INF')) {
      const a = attrs(l)
      const [w, h] = (a.RESOLUTION ?? '').split('x').map(Number)
      while (lines[i + 1]?.startsWith('#')) i++
      if (lines[i + 1]) variants.push({ url: abs(lines[++i], base), p: Math.min(w || 0, h || 0), rate: Number(a['AVERAGE-BANDWIDTH'] ?? a.BANDWIDTH) || 0, codecs: a.CODECS ?? '', audio: a.AUDIO ?? '' })
    } else if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(l)
      if (a.TYPE === 'AUDIO' && a.URI) audios.push({ url: abs(a.URI, base), group: a['GROUP-ID'] ?? '', first: a.DEFAULT === 'YES' })
    } else if (l.startsWith('#EXT-X-KEY') || l.startsWith('#EXT-X-SESSION-KEY')) {
      const a = attrs(l)
      if (a.METHOD === 'NONE') key = null
      else if (a.METHOD !== 'AES-128' || (a.KEYFORMAT && a.KEYFORMAT !== 'identity')) throw new Protected('Bu video kopya korumalı')
      else if (l.startsWith('#EXT-X-KEY')) {
        keyIv = a.IV ? Buffer.from(a.IV.slice(2).padStart(32, '0'), 'hex') : null
        key = { url: abs(a.URI, base), iv: Buffer.alloc(16) }
      }
    } else if (l.startsWith('#EXT-X-MAP')) {
      const a = attrs(l)
      init = { url: abs(a.URI, base), time: 0, length: 0, ...(a.BYTERANGE && spans(a.BYTERANGE, 0)), ...(key && { key: { url: key.url, iv: keyIv ?? Buffer.alloc(16) } }) }
    } else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE')) sequence = Number(l.split(':')[1]) || 0
    else if (l.startsWith('#EXTINF')) length = parseFloat(l.slice(8)) || 0
    else if (l.startsWith('#EXT-X-BYTERANGE')) range = l.split(':')[1]
    else if (l === '#EXT-X-ENDLIST') end = true
    else if (!l.startsWith('#')) {
      const seg: Seg & { init: Seg | null } = { url: abs(l, base), time, length, init }
      if (range) {
        Object.assign(seg, spans(range, next))
        next = seg.to! + 1
        range = ''
      }
      if (key) {
        const iv = keyIv ?? Buffer.alloc(16)
        if (!keyIv) iv.writeUInt32BE(sequence >>> 0, 12)
        seg.key = { url: key.url, iv }
      }
      list.push(seg)
      sequence++
      time += length
    }
  }
  return { variants, audios, list, duration: time, end }
}

// Araya giren reklamın başlığı farklıdır; en uzun bölümün parçaları kalır
function hlsPlan(source: string, base: string): Plan {
  const { list, end } = parseHls(source, base)
  if (!list.length) throw new Error('Yayın listesi boş')
  if (!end) throw new Error(LIVE)
  const id = (s: Seg | null) => (s ? `${s.url}#${s.from ?? ''}` : '')
  const long = new Map<string, number>()
  for (const s of list) long.set(id(s.init), (long.get(id(s.init)) ?? 0) + s.length)
  const main = [...long].sort((a, b) => b[1] - a[1])[0][0]
  const keep = list.filter((s) => id(s.init) === main)
  return { init: keep[0].init, list: keep }
}

async function describeHls(net: Net, url: string): Promise<(MediaDetails & { inner: string[] }) | null> {
  const master = parseHls(await text(net, url), url)
  if (!master.variants.length) {
    if (!master.list.length) return null
    if (!master.end) throw new Error(LIVE)
    return { duration: master.duration, inner: [], options: withAudio([{ id: url, label: 'Video', size: 0, audio: false, note: '', parts: [{ type: 'hls', url, kind: 'both' }] }], 0) }
  }
  const inner = [...master.variants.map((v) => v.url), ...master.audios.map((a) => a.url)]
  const seen = master.variants.filter((v) => !v.codecs || /avc|hvc|hev|vp0?9|av01|dvh/i.test(v.codecs))
  const videos = pick(seen)
  if (!videos.length) return null
  const media = parseHls(await text(net, videos[0].url), videos[0].url)
  if (!media.end) throw new Error(LIVE)
  const audioFor = (group: string) => (master.audios.filter((a) => a.group === group).sort((a, b) => Number(b.first) - Number(a.first))[0] ?? null)
  const options = videos.map((v): MediaOption => {
    const audio = audioFor(v.audio)
    return {
      id: v.url, label: v.p ? labelOf(v.p) : 'Video', size: Math.round((v.rate * media.duration) / 8), audio: false, note: noteOf(v.codecs),
      parts: audio ? [{ type: 'hls', url: v.url, kind: 'vide' }, { type: 'hls', url: audio.url, kind: 'soun' }] : [{ type: 'hls', url: v.url, kind: 'both' }],
    }
  })
  return { duration: media.duration, inner, options: withAudio(options, media.duration) }
}

// "Ses" seçeneği: ayrı ses varsa o, yoksa en küçük videodan ayıklanır
function withAudio(options: MediaOption[], duration: number): MediaOption[] {
  const last = options.at(-1)!
  const own = last.parts.find((p) => p.kind === 'soun')
  const from = own ?? last.parts.find((p) => p.kind === 'both')
  if (!from) return options
  return [...options, { id: 'ses', label: 'Ses', size: own ? Math.round((duration * 128000) / 8) : last.size, audio: true, note: '', parts: [{ ...from, kind: 'soun' }] }]
}

// ---------- DASH ----------

interface Xml {
  tag: string
  a: Record<string, string>
  kids: Xml[]
  text: string
}
function parseXml(s: string): Xml {
  const top: Xml = { tag: '', a: {}, kids: [], text: '' }
  const stack = [top]
  const plain = (t: string) => t.replace(/&(amp|lt|gt|quot|apos);/g, (_m, k: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[k]!)
  for (const m of s.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, '').matchAll(/<(\/)?([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>([^<]*)/g)) {
    if (m[1]) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const node: Xml = { tag: m[2].replace(/^.*:/, ''), a: {}, kids: [], text: plain(m[5]).trim() }
    for (const x of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.a[x[1]] = plain(x[2] ?? x[3])
    stack.at(-1)!.kids.push(node)
    if (!m[4]) stack.push(node)
  }
  return top
}
const child = (x: Xml | undefined, tag: string) => x?.kids.find((k) => k.tag === tag)
const seconds = (t = '') => {
  const m = t.match(/^P(?:(\d+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/)
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) : 0
}

interface Rep {
  id: string
  kind: 'vide' | 'soun'
  p: number
  rate: number
  codecs: string
  plan: () => Plan | string // tek dosyaysa adresi
}
export function parseDash(source: string, base: string): { duration: number; reps: Rep[] } {
  const mpd = child(parseXml(source), 'MPD')
  if (!mpd) throw new Error('Yayın listesi okunamadı')
  if (mpd.a.type === 'dynamic') throw new Error(LIVE)
  const periods = mpd.kids.filter((k) => k.tag === 'Period')
  const total = seconds(mpd.a.mediaPresentationDuration)
  const lengthOf = (p: Xml) => seconds(p.a.duration) || (periods.length === 1 ? total : 0)
  const period = periods.sort((a, b) => lengthOf(b) - lengthOf(a))[0]
  if (!period) throw new Error('Yayın listesi boş')
  const duration = lengthOf(period) || total
  const join = (b: string, x?: Xml) => {
    const u = child(x, 'BaseURL')?.text
    return u ? abs(u, b) : b
  }
  const root = join(join(base, mpd), period)
  const reps: Rep[] = []
  let locked = false
  for (const set of period.kids.filter((k) => k.tag === 'AdaptationSet')) {
    for (const r of set.kids.filter((k) => k.tag === 'Representation')) {
      const type = r.a.mimeType ?? set.a.mimeType ?? set.a.contentType ?? ''
      const kind = /^video/.test(type) ? 'vide' : /^audio/.test(type) ? 'soun' : null
      if (!kind || /webm/.test(type)) continue
      if (child(set, 'ContentProtection') || child(r, 'ContentProtection')) {
        locked = true
        continue
      }
      const here = join(join(root, set), r)
      const n = reps.length
      reps.push({
        id: `${r.a.id ?? ''}#${n}`, kind, rate: Number(r.a.bandwidth) || 0, codecs: r.a.codecs ?? set.a.codecs ?? '',
        p: Math.min(Number(r.a.width ?? set.a.width) || 0, Number(r.a.height ?? set.a.height) || 0),
        plan: () => {
          const levels = [r, set, period]
          const find = (tag: string) => levels.map((x) => child(x, tag)).filter((x): x is Xml => !!x)
          const templates = find('SegmentTemplate')
          const lists = find('SegmentList')
          const from = templates.length ? templates : lists
          if (!from.length) return here
          const a = Object.assign({}, ...from.map((x) => x.a).reverse()) as Record<string, string>
          const scale = Number(a.timescale) || 1
          const offset = Number(a.presentationTimeOffset) || 0
          const timeline = from.map((x) => child(x, 'SegmentTimeline')).find(Boolean)
          const times: [number, number][] = []
          const step = Number(a.duration) || 0
          if (timeline) {
            let t = 0
            timeline.kids.filter((k) => k.tag === 'S').forEach((s, i, all) => {
              if (s.a.t) t = Number(s.a.t)
              const d = Number(s.a.d)
              const until = all[i + 1]?.a.t ? Number(all[i + 1].a.t) : offset + duration * scale
              let repeat = Number(s.a.r) || 0
              if (repeat < 0) repeat = Math.ceil((until - t) / d) - 1
              for (; repeat >= 0 && times.length < 100000; repeat--, t += d) times.push([t, d])
            })
          } else if (step) for (let i = 0; i < Math.min(100000, Math.ceil((duration * scale) / step - 1e-6)); i++) times.push([offset + i * step, step])
          const seg = (url: string, t = 0, d = 0): Seg => ({ url: abs(url, here), time: (t - offset) / scale, length: d / scale })
          const zero = offset / scale
          if (templates.length) {
            const fill = (s: string, num: number, t: number) =>
              s.replace(/\$(?:(RepresentationID|Number|Bandwidth|Time)(?:%0(\d+)d)?)?\$/g, (_m, k?: string, w?: string) => (!k ? '$' : { RepresentationID: r.a.id ?? '', Number: String(num), Bandwidth: r.a.bandwidth ?? '', Time: String(t) }[k]!.padStart(Number(w) || 0, '0')))
            const start = Number(a.startNumber ?? 1)
            return { zero, init: a.initialization ? seg(fill(a.initialization, start, 0)) : null, list: times.map(([t, d], i) => seg(fill(a.media, start + i, t), t, d)) }
          }
          const range = (s: Seg, r?: string): Seg => (r ? { ...s, from: Number(r.split('-')[0]), to: Number(r.split('-')[1]) } : s)
          const urls = lists.flatMap((x) => x.kids.filter((k) => k.tag === 'SegmentURL'))
          const init = lists.map((x) => child(x, 'Initialization')).find(Boolean)
          return {
            zero, init: init ? range(seg(init.a.sourceURL ?? here), init.a.range) : null,
            list: urls.map((u, i) => range(seg(u.a.media ?? here, times[i]?.[0] ?? offset + i * step, times[i]?.[1] ?? step), u.a.mediaRange)),
          }
        },
      })
    }
  }
  if (!reps.length && locked) throw new Protected('Bu video kopya korumalı')
  return { duration, reps }
}

export function dashOptions(source: string, url: string): MediaDetails {
  const { duration, reps } = parseDash(source, url)
  const audio = reps.filter((r) => r.kind === 'soun' && /mp4a|^$/.test(r.codecs)).sort((a, b) => b.rate - a.rate)[0]
  const options = pick(reps.filter((r) => r.kind === 'vide')).map((v): MediaOption => ({
    id: v.id, label: v.p ? labelOf(v.p) : 'Video', size: Math.round(((v.rate + (audio?.rate ?? 0)) * duration) / 8), audio: false, note: noteOf(v.codecs),
    parts: [{ type: 'dash', url, rep: v.id, kind: 'vide' }, ...(audio ? [{ type: 'dash' as const, url, rep: audio.id, kind: 'soun' as const }] : [])],
  }))
  if (audio) options.push({ id: 'ses', label: 'Ses', size: Math.round((audio.rate * duration) / 8), audio: true, note: '', parts: [{ type: 'dash', url, rep: audio.id, kind: 'soun' }] })
  return { duration, options }
}

export async function describeStream(net: Net, url: string): Promise<(MediaDetails & { inner: string[] }) | null> {
  const isDash = /\.mpd$/i.test(new URL(url).pathname)
  if (!isDash) return describeHls(net, url)
  return { ...dashOptions(await text(net, url), url), inner: [] }
}

// ---------- Düz MP4 ----------

interface Remote {
  total: number
  heads: { at: number; data: Buffer }[] // kutu başlıkları ve dizin
  moov: Buffer
  indexed: boolean // parçalı ve başında dizini (sidx) var
  fragmented: boolean
}
async function readRemote(net: Net, url: string): Promise<Remote | null> {
  let block = Buffer.alloc(0)
  let at = 0
  let total = 0
  const need = async (from: number, size: number) => {
    if (from < at || from + size > at + block.length) {
      const res = await get(net, url, `${from}-${from + Math.max(size, 65536) - 1}`)
      total = Number(res.headers.get('content-range')?.split('/')[1]) || 0
      if (res.status !== 206 || !total) {
        res.body?.cancel().catch(() => {})
        return null
      }
      block = Buffer.from(await res.arrayBuffer())
      at = from
    }
    return block.subarray(from - at, Math.min(block.length, from - at + size))
  }
  const heads: Remote['heads'] = []
  let moov: Buffer | null = null
  let indexed = false
  for (let p = 0, i = 0; i < 40 && (!total || p + 8 <= total); i++) {
    const h = await need(p, 16)
    if (!h || h.length < 8) return null
    const type = h.toString('latin1', 4, 8)
    if (!p && !/^(ftyp|styp|moov|free|wide|mdat|skip)$/.test(type)) return null
    let size = h.readUInt32BE(0)
    if (size === 1) size = Number(h.readBigUInt64BE(8))
    if (!size) size = total - p
    if (size < 8) return null
    if (type === 'moof') return moov ? { total, heads, moov, indexed, fragmented: true } : null
    if (type === 'sidx') indexed = true
    const whole = type === 'moov' || type === 'ftyp'
    if (whole && size > 40_000_000) return null
    const data = await need(p, whole ? size : 16)
    if (!data) return null
    heads.push({ at: p, data: Buffer.from(data) })
    if (type === 'moov') moov = heads.at(-1)!.data
    p += size
    if (indexed && moov) return { total, heads, moov, indexed, fragmented: true }
  }
  return moov ? { total, heads, moov, indexed, fragmented: false } : null
}

export async function describeFile(net: Net, url: string, size: number): Promise<MediaDetails> {
  const plain = (label: string, audio: boolean): MediaDetails => ({ duration: 0, options: [{ id: url, label, size, audio, note: '', plain: true, parts: [] }] })
  const r = await readRemote(net, url).catch(() => null)
  if (!r) return plain('Video', false)
  const d = describeMoov(r.moov)
  const p = Math.min(d.width, d.height)
  const file: MediaOption = { id: url, label: p ? labelOf(p) : 'Video', size: r.total, audio: false, note: '', plain: true, parts: [{ type: 'mp4', url, kind: d.audio ? 'both' : 'vide' }] }
  if (!d.video) return { duration: d.duration, options: [{ ...file, label: 'Ses', audio: true, parts: [{ type: 'mp4', url, kind: 'soun' }] }] }
  return { duration: d.duration, options: d.audio ? withAudio([file], d.duration) : [file] }
}

// ---------- İndirme ----------

type Progress = (received: number, total: number) => void
type Throttle = (bytes: number, signal: AbortSignal) => Promise<void>

async function retry<T>(net: Net, fn: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await fn()
    } catch (err) {
      if (net.signal.aborted || tries > 4 || (err as Error).message === STALE) throw err
      await new Promise((r) => setTimeout(r, 700 * tries))
    }
  }
}

// Bir bayt aralığını dosyadaki yerine yazar; `skip` kadarı zaten inmiştir
async function copyRange(net: Net, url: string, from: number, to: number, fh: fsp.FileHandle, at: number, throttle: Throttle, onBytes: (n: number) => void) {
  let done = 0
  await retry(net, async () => {
    if (from + done > to) return
    const res = await get(net, url, `${from + done}-${to}`)
    if (res.status !== 206) throw new Error('Sunucu dosyayı parça parça vermiyor')
    const reader = res.body!.getReader()
    for (;;) {
      const { done: end, value } = await reader.read()
      if (end) break
      for (let i = 0; i < value.length; i += 65536) {
        const part = value.subarray(i, i + 65536)
        await throttle(part.length, net.signal)
        if (net.signal.aborted) throw new Error('Durduruldu')
        await fh.write(part, 0, part.length, at + done)
        done += part.length
        onBytes(part.length)
      }
    }
    if (from + done <= to) throw new Error('Bağlantı kesildi')
  })
}

const exists = (f: string) => fsp.stat(f).then((s) => s.size, () => -1)

async function fetchMp4(net: Net, url: string, kinds: ('vide' | 'soun')[], clip: ClipRange | undefined, file: string, progress: Progress, throttle: Throttle) {
  const r = clip ? await readRemote(net, url).catch(() => null) : null
  const fh = await fsp.open(file, (await exists(file)) > 0 && !clip ? 'r+' : 'w')
  try {
    let got = 0
    if (clip && r && r.fragmented && r.indexed) {
      const net2 = async (n: number) => Buffer.from(await (await get(net, url, `0-${n - 1}`)).arrayBuffer())
      let plan = planClip(await net2(262144), clip)
      if ('need' in plan) plan = planClip(await net2(plan.need), clip)
      if ('need' in plan) throw new Error('Bu videodan kesit alınamıyor')
      const { head, from, to } = plan
      await fh.write(head, 0, head.length, 0)
      const total = head.length + to - from + 1
      got = head.length
      await copyRange(net, url, from, to, fh, head.length, throttle, (n) => progress((got += n), total))
    } else if (clip && r && !r.fragmented) {
      // Dosya boş yerleriyle aynı boyda kurulur, sadece kesitin baytları iner
      await fh.truncate(r.total)
      for (const h of r.heads) await fh.write(h.data, 0, h.data.length, h.at)
      const parts = await clipBytes(file, kinds, clip)
      const total = parts.reduce((s, [a, b]) => s + b - a, 0)
      for (const [a, b] of parts) await copyRange(net, url, a, b - 1, fh, a, throttle, (n) => progress((got += n), total))
    } else {
      const have = Math.max(0, await exists(file))
      const from = Math.max(0, have - 1)
      const res = await get(net, url, `${from}-`)
      const total = Number(res.headers.get('content-range')?.split('/')[1]) || 0
      if (res.status === 206 && total) {
        res.body?.cancel().catch(() => {})
        got = from
        await copyRange(net, url, from, total - 1, fh, from, throttle, (n) => progress((got += n), total))
      } else {
        const size = Number(res.headers.get('content-length')) || 0
        const reader = res.body!.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          await throttle(value.length, net.signal)
          await fh.write(value, 0, value.length, got)
          progress((got += value.length), size)
        }
        await fh.truncate(got)
      }
    }
  } finally {
    await fh.close()
  }
}

async function fetchSegments(net: Net, plan: Plan, clip: ClipRange | undefined, dir: string, file: string, parallel: number, progress: Progress, throttle: Throttle): Promise<number> {
  const list = clip ? plan.list.filter((s) => s.time < clip.end + 0.5 && s.time + s.length > clip.start - 0.5) : plan.list
  if (!list.length) throw new Error('Seçilen yer videonun dışında')
  await fsp.mkdir(dir, { recursive: true })
  const all = [...(plan.init ? [plan.init] : []), ...list]
  const keys = new Map<string, Promise<Buffer>>()
  const sizes = new Map<number, number>()
  const report = () => {
    const sum = [...sizes.values()].reduce((a, b) => a + b, 0)
    progress(sum, Math.round((sum / Math.max(1, sizes.size)) * all.length))
  }
  let next = 0
  const inner = new AbortController()
  const own: Net = { ...net, signal: AbortSignal.any([net.signal, inner.signal]) }
  const one = async (i: number) => {
    const s = all[i]
    const to = path.join(dir, String(i))
    const old = await exists(to)
    if (old > 0) return void sizes.set(i, old)
    await retry(own, async () => {
      const res = await get(own, s.url, s.to !== undefined ? `${s.from}-${s.to}` : '')
      let data: Buffer = Buffer.from(await res.arrayBuffer())
      if (s.to !== undefined && res.status === 200) data = data.subarray(s.from, s.to + 1)
      await throttle(data.length, own.signal)
      if (own.signal.aborted) throw new Error('Durduruldu')
      if (s.key) {
        const { url, iv } = s.key
        if (!keys.has(url)) keys.set(url, get(own, url).then(async (r) => Buffer.from(await r.arrayBuffer())))
        const key = await keys.get(url)!.catch((err) => {
          keys.delete(url)
          throw err
        })
        const d = crypto.createDecipheriv('aes-128-cbc', key, iv)
        data = Buffer.concat([d.update(data), d.final()])
      }
      await fsp.writeFile(to + '.yarim', data)
      await fsp.rename(to + '.yarim', to)
      sizes.set(i, data.length)
    })
    report()
  }
  await Promise.all(
    Array.from({ length: Math.min(parallel, all.length) }, async () => {
      while (next < all.length && !own.signal.aborted) await one(next++)
    }),
  ).catch((err) => {
    inner.abort()
    throw err
  })
  if (net.signal.aborted) throw new Error('Durduruldu')
  const out = await fsp.open(file, 'w')
  try {
    for (let i = 0; i < all.length; i++) await out.write(await fsp.readFile(path.join(dir, String(i))))
  } finally {
    await out.close()
  }
  return list[0].time
}

// Seçeneğin parçalarını indirir; birleştiriciye verilecek kaynakları döndürür
export async function fetchParts(net: Net, parts: Part[], clip: ClipRange | undefined, dir: string, parallel: number, onProgress: Progress, throttle: Throttle): Promise<MergeSource[]> {
  await fsp.mkdir(dir, { recursive: true })
  const got = parts.map(() => [0, 0])
  const out: MergeSource[] = []
  const report = (i: number): Progress => (received, total) => {
    got[i] = [received, total]
    // Sırası gelmeyen parçanın boyu bilinmez; ses küçük olduğu için tahmini bozmaz
    onProgress(got.reduce((s, g) => s + g[0], 0), got.reduce((s, g) => s + g[1], 0))
  }
  for (const [i, p] of parts.entries()) {
    const file = path.join(dir, `parca-${i}`)
    let at: number | undefined
    let zero: number | undefined
    if (p.type === 'mp4') await fetchMp4(net, p.url, p.kind === 'both' ? ['vide', 'soun'] : [p.kind], clip, file, report(i), throttle)
    else {
      const list = await text(net, p.url)
      let plan: Plan | string
      if (p.type === 'hls') plan = hlsPlan(list, p.url)
      else {
        const rep = parseDash(list, p.url).reps.find((r) => r.id === p.rep)
        if (!rep) throw new Error(STALE)
        plan = rep.plan()
      }
      if (typeof plan === 'string') await fetchMp4(net, plan, [p.kind as 'vide' | 'soun'], clip, file, report(i), throttle)
      else {
        at = await fetchSegments(net, plan, clip, path.join(dir, `dilim-${i}`), file, parallel, report(i), throttle)
        zero = plan.zero
      }
    }
    if (p.kind === 'both') out.push({ file, kind: 'vide', at, zero }, { file, kind: 'soun', at, zero, optional: true })
    else out.push({ file, kind: p.kind, at, zero })
  }
  return out
}
