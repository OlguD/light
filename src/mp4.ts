// Ayrı gelen görüntü ve sesi tek MP4'te birleştirir. Yeniden kodlama yok: örnekler olduğu gibi kopyalanır.
// Hem parçalı (moof: YouTube ve DASH) hem düz MP4 okur; çıktı her oynatıcının açtığı düz MP4'tür (moov başta).

import fsp from 'node:fs/promises'
import { isTs, readTs } from './ts'

interface Box {
  type: string
  start: number // kutunun başı
  body: number // içeriğin başı
  end: number
}

export interface Track {
  fh: fsp.FileHandle
  kind: 'vide' | 'soun'
  timescale: number
  tkhd: Buffer
  mdhd: Buffer
  hdlr: Buffer
  mediaHeader: Buffer // vmhd ya da smhd
  dinf: Buffer
  stsd: Buffer
  mediaTime: number // düzenleme listesi: baştan atlanan süre
  base: number // ilk örneğin zamanı (dosya videonun ortasından başlıyorsa sıfır değil)
  shown?: number // kesitte gösterilecek süre, saniye
  delay?: number // iz, videodan bu kadar saniye sonra başlar
  size: number[]
  duration: number[]
  shift: number[] // gösterim zamanı farkı (ctts)
  sync: boolean[]
  offset: number[]
}

// ---------- Okuma ----------

function boxes(b: Buffer, from = 0, to = b.length): Box[] {
  const out: Box[] = []
  for (let p = from; p + 8 <= to; ) {
    let size = b.readUInt32BE(p)
    let head = 8
    if (size === 1) {
      size = Number(b.readBigUInt64BE(p + 8))
      head = 16
    } else if (size === 0) size = to - p
    if (size < head || p + size > to) throw new Error('MP4 bozuk')
    out.push({ type: b.toString('latin1', p + 4, p + 8), start: p, body: p + head, end: p + size })
    p += size
  }
  return out
}

function find(b: Buffer, path: string, from = 0, to = b.length): Box | null {
  const [head, ...rest] = path.split('/')
  const box = boxes(b, from, to).find((x) => x.type === head)
  return !box || !rest.length ? (box ?? null) : find(b, rest.join('/'), box.body, box.end)
}

function need(b: Buffer, path: string, from: number, to: number): Box {
  const box = find(b, path, from, to)
  if (!box) throw new Error(`MP4 içinde ${path} yok`)
  return box
}

const copy = (b: Buffer, x: Box) => Buffer.from(b.subarray(x.start, x.end))

// Dosyanın en üst kutuları; mdat belleğe alınmaz
async function topBoxes(fh: fsp.FileHandle): Promise<Box[]> {
  const { size: total } = await fh.stat()
  const head = Buffer.alloc(16)
  const out: Box[] = []
  for (let p = 0; p + 8 <= total; ) {
    await fh.read(head, 0, 16, p)
    let size = head.readUInt32BE(0)
    let len = 8
    if (size === 1) {
      size = Number(head.readBigUInt64BE(8))
      len = 16
    } else if (size === 0) size = total - p
    if (size < len || p + size > total) throw new Error('MP4 yarım inmiş')
    out.push({ type: head.toString('latin1', 4, 8), start: p, body: p + len, end: p + size })
    p += size
  }
  return out
}

async function readBox(fh: fsp.FileHandle, x: Box) {
  if (x.end - x.start > 200_000_000) throw new Error('MP4 dizini çok büyük')
  const b = Buffer.alloc(x.end - x.start)
  await fh.read(b, 0, b.length, x.start)
  return b
}

async function readTrack(fh: fsp.FileHandle, kind: 'vide' | 'soun'): Promise<Track> {
  const top = await topBoxes(fh)
  const moovBox = top.find((x) => x.type === 'moov')
  if (!moovBox) throw new Error('MP4 içinde moov yok')
  const moov = await readBox(fh, moovBox)
  const inside = boxes(moov, 8)
  const trak = inside.find((x) => {
    if (x.type !== 'trak') return false
    const h = find(moov, 'mdia/hdlr', x.body, x.end)
    return !!h && moov.toString('latin1', h.body + 8, h.body + 12) === kind
  })
  if (!trak) throw new Error(kind === 'vide' ? 'Dosyada görüntü yok' : 'Dosyada ses yok')
  const at = (p: string) => need(moov, p, trak.body, trak.end)
  const mdhd = copy(moov, at('mdia/mdhd'))
  const tkhd = copy(moov, at('tkhd'))
  const id = tkhd.readUInt32BE(tkhd[8] === 1 ? 28 : 20)
  const elst = find(moov, 'edts/elst', trak.body, trak.end)
  let mediaTime = 0
  if (elst) {
    const v1 = moov[elst.body] === 1
    const count = moov.readUInt32BE(elst.body + 4)
    for (let i = 0, p = elst.body + 8; i < count; i++, p += v1 ? 20 : 12) {
      const t = v1 ? Number(moov.readBigInt64BE(p + 8)) : moov.readInt32BE(p + 4)
      if (t >= 0) {
        mediaTime = t
        break
      }
    }
  }
  const t: Track = {
    fh, kind, tkhd, mdhd, mediaTime,
    base: 0,
    timescale: mdhd.readUInt32BE(mdhd[8] === 1 ? 28 : 20),
    hdlr: copy(moov, at('mdia/hdlr')),
    mediaHeader: copy(moov, at(kind === 'vide' ? 'mdia/minf/vmhd' : 'mdia/minf/smhd')),
    dinf: copy(moov, at('mdia/minf/dinf')),
    stsd: copy(moov, at('mdia/minf/stbl/stsd')),
    size: [], duration: [], shift: [], sync: [], offset: [],
  }

  if (!top.some((x) => x.type === 'moof')) {
    const stbl = at('mdia/minf/stbl')
    readTable(moov, stbl, t)
    return t
  }

  // Parçalı: varsayılanlar trex'te, örnekler her moof'un trun kutularında
  const mvex = inside.find((x) => x.type === 'mvex')
  const trex = mvex && boxes(moov, mvex.body, mvex.end).find((x) => x.type === 'trex' && moov.readUInt32BE(x.body + 4) === id)
  const def = trex ? [12, 16, 20].map((o) => moov.readUInt32BE(trex.body + o)) : [0, 0, 0] // süre, boyut, bayrak
  for (const box of top) {
    if (box.type !== 'moof') continue
    const moof = await readBox(fh, box)
    for (const traf of boxes(moof, 8).filter((x) => x.type === 'traf')) {
      const tfhd = need(moof, 'tfhd', traf.body, traf.end)
      if (moof.readUInt32BE(tfhd.body + 4) !== id) continue
      const tfdt = !t.size.length && find(moof, 'tfdt', traf.body, traf.end)
      if (tfdt) t.base = moof[tfdt.body] === 1 ? Number(moof.readBigUInt64BE(tfdt.body + 4)) : moof.readUInt32BE(tfdt.body + 4)
      const flags = moof.readUInt32BE(tfhd.body) & 0xffffff
      let p = tfhd.body + 8
      let base = box.start
      if (flags & 0x1) {
        base = Number(moof.readBigUInt64BE(p))
        p += 8
      }
      if (flags & 0x2) p += 4
      const [dur, size, fl] = [0x8, 0x10, 0x20].map((bit, i) => {
        if (!(flags & bit)) return def[i]
        p += 4
        return moof.readUInt32BE(p - 4)
      })
      let data = base
      for (const trun of boxes(moof, traf.body, traf.end).filter((x) => x.type === 'trun')) {
        const vf = moof.readUInt32BE(trun.body)
        const count = moof.readUInt32BE(trun.body + 4)
        let q = trun.body + 8
        const u32 = () => moof.readUInt32BE((q += 4) - 4)
        if (vf & 0x1) data = base + moof.readInt32BE((q += 4) - 4)
        const first = vf & 0x4 ? u32() : null
        for (let i = 0; i < count; i++) {
          t.duration.push(vf & 0x100 ? u32() : dur)
          const n = vf & 0x200 ? u32() : size
          const f = vf & 0x400 ? u32() : i === 0 && first !== null ? first : fl
          t.shift.push(vf & 0x800 ? (vf >>> 24 ? moof.readInt32BE((q += 4) - 4) : u32()) : 0)
          t.size.push(n)
          t.sync.push(!(f & 0x10000))
          t.offset.push(data)
          data += n
        }
      }
    }
  }
  return t
}

// Düz MP4'ün örnek tabloları
function readTable(b: Buffer, stbl: Box, t: Track) {
  const get = (name: string) => find(b, name, stbl.body, stbl.end)
  const stsz = need(b, 'stsz', stbl.body, stbl.end)
  const same = b.readUInt32BE(stsz.body + 4)
  const count = b.readUInt32BE(stsz.body + 8)
  for (let i = 0; i < count; i++) t.size.push(same || b.readUInt32BE(stsz.body + 12 + i * 4))
  const runs = (box: Box | null, out: number[], signed: boolean) => {
    if (!box) return
    for (let i = 0, p = box.body + 8; i < b.readUInt32BE(box.body + 4); i++, p += 8) {
      const v = signed ? b.readInt32BE(p + 4) : b.readUInt32BE(p + 4)
      for (let k = b.readUInt32BE(p); k > 0; k--) out.push(v)
    }
  }
  runs(get('stts'), t.duration, false)
  runs(get('ctts'), t.shift, true)
  if (!t.shift.length) t.shift = t.size.map(() => 0)
  const stss = get('stss')
  const keys = new Set<number>()
  if (stss) for (let i = 0; i < b.readUInt32BE(stss.body + 4); i++) keys.add(b.readUInt32BE(stss.body + 8 + i * 4) - 1)
  t.sync = t.size.map((_, i) => !stss || keys.has(i))
  const co = get('stco') ?? need(b, 'co64', stbl.body, stbl.end)
  const chunks = b.readUInt32BE(co.body + 4)
  const stsc = need(b, 'stsc', stbl.body, stbl.end)
  const entries = b.readUInt32BE(stsc.body + 4)
  for (let c = 0, e = 0, s = 0; c < chunks; c++) {
    while (e + 1 < entries && b.readUInt32BE(stsc.body + 8 + (e + 1) * 12) <= c + 1) e++
    let p = co.type === 'co64' ? Number(b.readBigUInt64BE(co.body + 8 + c * 8)) : b.readUInt32BE(co.body + 8 + c * 4)
    for (let k = b.readUInt32BE(stsc.body + 12 + e * 12); k > 0 && s < count; k--) {
      t.offset.push(p)
      p += t.size[s++]
    }
  }
}

// ---------- Kesit ----------

// Sadece istenen saniyeleri bırakır. Görüntü önceki tam kareden çözülmek zorunda; aradaki fark
// düzenleme listesine yazılır, oynatıcı tam istenen yerden başlar.
function cut(t: Track, start: number, end: number) {
  const from = start * t.timescale + t.mediaTime
  const to = end * t.timescale + t.mediaTime
  let first = 0
  let last = 0
  let origin = t.base
  let any = false
  for (let i = 0, at = t.base; i < t.size.length; at += t.duration[i++]) {
    if (t.sync[i] && at + t.shift[i] <= from) {
      first = i
      origin = at
    }
    if (at < to) last = i + 1
    if (at + t.shift[i] + t.duration[i] > from && at < to) any = true
  }
  if (first && t.sync.every(Boolean)) origin -= t.duration[--first] // ses, bir önceki parça olmadan çıtırtıyla başlar
  if (!any || last <= first) throw new Error('Seçilen yer videonun dışında')
  for (const k of ['size', 'duration', 'shift', 'offset'] as const) t[k] = t[k].slice(first, last)
  t.sync = t.sync.slice(first, last)
  t.mediaTime = Math.max(0, Math.round(from - origin))
  const late = (origin + (t.shift[0] ?? 0) - from) / t.timescale
  t.delay = first === 0 && late > 0.005 ? late : 0
  if (t.delay) t.mediaTime = Math.max(0, t.shift[0])
  t.shown = Math.min(end - start - t.delay, (sum(t.duration) - t.mediaTime) / t.timescale)
}

// ---------- Yazma ----------

const box = (type: string, ...parts: Buffer[]) => {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + parts.reduce((s, p) => s + p.length, 0), 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, ...parts])
}
const u32 = (...v: number[]) => {
  const b = Buffer.alloc(v.length * 4)
  v.forEach((x, i) => (x < 0 ? b.writeInt32BE(x, i * 4) : b.writeUInt32BE(x, i * 4)))
  return b
}

// Art arda aynı değerler: [adet, değer] çiftleri
function runs(values: number[]) {
  const out: number[] = []
  for (const v of values) {
    if (out.length && out[out.length - 1] === v) out[out.length - 2]++
    else out.push(1, v)
  }
  return u32(out.length / 2, ...out)
}

const MOVIE_SCALE = 1000
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)

function trackBox(t: Track, id: number, chunks: { count: number; at: number }[]) {
  const total = sum(t.duration)
  const shown = Math.max(0, Math.round((t.shown ?? (total - t.mediaTime) / t.timescale) * MOVIE_SCALE))
  // Süre alanları doldurulur (parçalı dosyada sıfır gelir); 32 bitlik biçim yazılır
  const tk = t.tkhd.subarray(t.tkhd[8] === 1 ? 44 : 32)
  const tkhd = box('tkhd', u32(3, 0, 0, id, 0, shown + Math.round((t.delay ?? 0) * MOVIE_SCALE)), tk)
  const lang = t.mdhd.subarray(t.mdhd[8] === 1 ? 40 : 28)
  const mdhd = box('mdhd', u32(0, 0, 0, t.timescale, total), lang)
  const wait = Math.round((t.delay ?? 0) * MOVIE_SCALE)
  const edts = box('edts', box('elst', wait ? u32(0, 2, wait, -1, 0x10000, shown, t.mediaTime, 0x10000) : u32(0, 1, shown, t.mediaTime, 0x10000)))
  const stsc: number[] = []
  chunks.forEach((c, i) => {
    if (stsc[stsc.length - 2] !== c.count) stsc.push(i + 1, c.count, 1)
  })
  const big = chunks.length > 0 && chunks[chunks.length - 1].at > 0xffffffff
  const co = Buffer.alloc(chunks.length * (big ? 8 : 4))
  chunks.forEach((c, i) => (big ? co.writeBigUInt64BE(BigInt(c.at), i * 8) : co.writeUInt32BE(c.at, i * 4)))
  const stbl = [
    t.stsd,
    box('stts', u32(0), runs(t.duration)),
    ...(t.shift.some(Boolean) ? [box('ctts', u32(t.shift.some((x) => x < 0) ? 0x01000000 : 0), runs(t.shift))] : []),
    ...(t.sync.every(Boolean) ? [] : [box('stss', u32(0, t.sync.filter(Boolean).length), u32(...t.sync.flatMap((s, i) => (s ? [i + 1] : []))))]),
    box('stsc', u32(0, stsc.length / 3), u32(...stsc)),
    box('stsz', u32(0, 0, t.size.length), u32(...t.size)),
    box(big ? 'co64' : 'stco', u32(0, chunks.length), co),
  ]
  return box('trak', tkhd, edts, box('mdia', mdhd, t.hdlr, box('minf', t.mediaHeader, t.dinf, box('stbl', ...stbl))))
}

// Tek dosya (sadece ses) ya da görüntü + ses
export interface MergeSource {
  file: string
  kind: 'vide' | 'soun'
  optional?: boolean // sessiz videoda ses izi olmayabilir
  // Yayın parçalarının saati sıfırdan başlamaz. `at`: ilk parça videonun kaçıncı saniyesi (ses, görüntüyle aynı
  // saati kullanır). `zero`: saatin sıfırı biliniyorsa saniye olarak.
  at?: number
  zero?: number
}

// Kesitin hangi baytları kapsadığı (dizini inmiş, içi boş düz MP4 için)
export async function clipBytes(file: string, kinds: ('vide' | 'soun')[], clip: { start: number; end: number }) {
  const fh = await fsp.open(file, 'r')
  try {
    const out: [number, number][] = []
    for (const kind of kinds) {
      const t = await readTrack(fh, kind)
      cut(t, clip.start, clip.end)
      const run = t.offset.map((o, i): [number, number] => [o, o + t.size[i]]).sort((a, b) => a[0] - b[0])
      out.push(...run)
    }
    const joined: [number, number][] = []
    for (const [a, b] of out.sort((x, y) => x[0] - y[0])) {
      const last = joined.at(-1)
      if (last && a - last[1] < 512 * 1024) last[1] = Math.max(last[1], b)
      else joined.push([a, b])
    }
    return joined
  } finally {
    await fh.close()
  }
}

// Başı inmiş bir MP4'ün izleri: süre ve görüntü boyutu
export function describeMoov(moov: Buffer) {
  const found = { duration: 0, width: 0, height: 0, video: false, audio: false }
  for (const x of boxes(moov, 8)) {
    if (x.type === 'mvhd') {
      const v1 = moov[x.body] === 1
      const scale = moov.readUInt32BE(x.body + (v1 ? 20 : 12))
      found.duration = (v1 ? Number(moov.readBigUInt64BE(x.body + 24)) : moov.readUInt32BE(x.body + 16)) / (scale || 1)
    }
    if (x.type !== 'trak') continue
    const h = find(moov, 'mdia/hdlr', x.body, x.end)
    const kind = h && moov.toString('latin1', h.body + 8, h.body + 12)
    if (kind === 'soun') found.audio = true
    if (kind !== 'vide') continue
    found.video = true
    const tkhd = need(moov, 'tkhd', x.body, x.end)
    found.width = moov.readUInt32BE(tkhd.end - 8) >>> 16
    found.height = moov.readUInt32BE(tkhd.end - 4) >>> 16
  }
  return found
}

export async function mergeMp4(sources: MergeSource[], out: string, signal?: AbortSignal, clip?: { start: number; end: number }) {
  const files: fsp.FileHandle[] = []
  try {
    const tracks: Track[] = []
    const streams = new Map<string, Track[]>()
    let shift: number | null = null // yayının saatinden videonun saatine
    let first: number | null = null
    for (const s of sources) {
      const fh = await fsp.open(s.file, 'r')
      files.push(fh)
      const head = Buffer.alloc(189)
      await fh.read(head, 0, 189, 0)
      let t: Track | undefined
      if (isTs(head)) {
        if (!streams.has(s.file)) {
          const read = await readTs(s.file, s.file + '.cozuk')
          files.push(read.fh)
          streams.set(s.file, read.tracks)
        }
        t = streams.get(s.file)!.find((x) => x.kind === s.kind)
      } else {
        t = await readTrack(fh, s.kind).catch((err) => {
          if (s.optional) return undefined
          throw err
        })
      }
      if (!t && s.optional) continue
      if (!t) throw new Error(s.kind === 'vide' ? 'Dosyada görüntü yok' : 'Dosyada ses yok')
      if (s.zero !== undefined) shift = -s.zero
      else if (s.at !== undefined) shift ??= s.at - (t.base + (t.shift[0] ?? 0) - t.mediaTime) / t.timescale
      if (shift !== null) {
        t.base += Math.round(shift * t.timescale)
        first ??= s.at ?? (t.base + (t.shift[0] ?? 0) - t.mediaTime) / t.timescale
      }
      tracks.push(t)
    }
    // Bütün yayın: ses ve görüntünün başlangıç farkı korunur
    if (first !== null) clip ??= { start: first, end: Infinity }
    for (const t of tracks) if (!t.size.length || t.offset.length !== t.size.length || t.duration.length !== t.size.length) throw new Error('MP4 örnekleri okunamadı')
    if (clip) for (const t of tracks) cut(t, clip.start, clip.end)

    // Yarım saniyelik parçalar, zaman sırasına göre bir görüntü bir ses
    const plan: { track: number; from: number; to: number; time: number }[] = []
    tracks.forEach((t, k) => {
      let from = 0
      let time = 0
      let span = 0
      for (let i = 0; i < t.size.length; i++) {
        span += t.duration[i]
        if (span >= t.timescale / 2 || i === t.size.length - 1) {
          plan.push({ track: k, from, to: i + 1, time: time / t.timescale })
          time += span
          span = 0
          from = i + 1
        }
      }
    })
    plan.sort((a, b) => a.time - b.time || a.track - b.track)

    const ftyp = box('ftyp', Buffer.from('isom'), u32(0x200), Buffer.from('isomiso2mp41'))
    const movieDuration = Math.max(...tracks.map((t) => Math.round(((t.delay ?? 0) + (t.shown ?? sum(t.duration) / t.timescale)) * MOVIE_SCALE)))
    const mvhd = box('mvhd', u32(0, 0, 0, MOVIE_SCALE, movieDuration, 0x10000, 0x01000000, 0, 0), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), Buffer.alloc(24), u32(tracks.length + 1))
    const build = (start: number) => {
      const chunks: { count: number; at: number }[][] = tracks.map(() => [])
      let at = start
      for (const c of plan) {
        chunks[c.track].push({ count: c.to - c.from, at })
        for (let i = c.from; i < c.to; i++) at += tracks[c.track].size[i]
      }
      return { moov: box('moov', mvhd, ...tracks.map((t, k) => trackBox(t, k + 1, chunks[k]))), end: at }
    }
    // Dizinin boyu adreslere bağlı değil (4 GB sınırı dışında): önce ölç, sonra gerçek adreslerle kur
    let start = ftyp.length + 16
    let made = build(start)
    for (let i = 0; i < 3; i++) {
      start = ftyp.length + made.moov.length + 16
      made = build(start)
    }

    const w = await fsp.open(out, 'w')
    files.push(w)
    const mdat = Buffer.alloc(16)
    mdat.writeUInt32BE(1, 0)
    mdat.write('mdat', 4, 'latin1')
    mdat.writeBigUInt64BE(BigInt(made.end - start + 16), 8)
    const header = Buffer.concat([ftyp, made.moov, mdat])
    if (header.length !== start) throw new Error('MP4 dizini kurulamadı')
    await w.write(header, 0, header.length, 0)
    let pos = start
    for (const c of plan) {
      if (signal?.aborted) throw new Error('Durduruldu')
      const t = tracks[c.track]
      const buf = Buffer.alloc(sum(t.size.slice(c.from, c.to)))
      let filled = 0
      for (let i = c.from; i < c.to; ) {
        // Yan yana duran örnekler tek okumada
        let len = t.size[i]
        let j = i + 1
        while (j < c.to && t.offset[j] === t.offset[j - 1] + t.size[j - 1]) len += t.size[j++]
        const { bytesRead } = await t.fh.read(buf, filled, len, t.offset[i])
        if (bytesRead !== len) throw new Error('MP4 yarım inmiş')
        filled += len
        i = j
      }
      await w.write(buf, 0, buf.length, pos)
      pos += buf.length
    }
  } finally {
    for (const f of files) await f.close().catch(() => {})
  }
}
