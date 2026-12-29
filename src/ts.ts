// MPEG-TS (HLS yayınlarının çoğu) ve yalın AAC parçalarını çözer: örnekler ayrı bir dosyaya, MP4'ün istediği
// biçimde yazılır, src/mp4.ts bunları olduğu gibi kopyalar. H.264 ve AAC; yeniden kodlama yok.

import fsp from 'node:fs/promises'
import type { Track } from './mp4'

const be32 = (...v: number[]) => {
  const b = Buffer.alloc(v.length * 4)
  v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4))
  return b
}
const box = (type: string, ...parts: Buffer[]) => Buffer.concat([be32(8 + parts.reduce((s, p) => s + p.length, 0)), Buffer.from(type, 'latin1'), ...parts])
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
const MATRIX = be32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

export function isTs(b: Buffer) {
  return (b[0] === 0x47 && (b.length < 189 || b[188] === 0x47)) || b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xf6) === 0xf0)
}

// SPS'ten görüntü boyutu
export function spsSize(sps: Buffer): [number, number] {
  const raw: number[] = []
  for (let i = 1; i < sps.length; i++) if (!(sps[i] === 3 && sps[i - 1] === 0 && sps[i - 2] === 0)) raw.push(sps[i])
  let p = 0
  const bit = () => ((raw[p >> 3] ?? 0) >> (7 - (p++ & 7))) & 1
  const bits = (n: number) => {
    let v = 0
    while (n--) v = v * 2 + bit()
    return v
  }
  const ue = () => {
    let z = 0
    while (!bit() && z < 32) z++
    return 2 ** z - 1 + bits(z)
  }
  const se = () => {
    const v = ue()
    return v & 1 ? (v + 1) / 2 : -v / 2
  }
  const profile = bits(8)
  bits(16)
  ue()
  let chroma = 1
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    chroma = ue()
    if (chroma === 3) bit()
    ue()
    ue()
    bit()
    if (bit())
      for (let i = 0; i < (chroma === 3 ? 12 : 8); i++)
        if (bit()) for (let k = 0, last = 8, next = 8; k < (i < 6 ? 16 : 64); k++) {
          if (next) next = (last + se() + 256) % 256
          last = next || last
        }
  }
  ue()
  const poc = ue()
  if (poc === 0) ue()
  else if (poc === 1) {
    bit()
    se()
    se()
    for (let n = ue(); n > 0; n--) se()
  }
  ue()
  bit()
  const w = (ue() + 1) * 16
  const units = ue() + 1
  const frame = bit()
  if (!frame) bit()
  bit()
  const h = units * 16 * (2 - frame)
  if (!bit()) return [w, h]
  const [l, r, t, b] = [ue(), ue(), ue(), ue()]
  const cx = chroma === 1 || chroma === 2 ? 2 : 1
  const cy = (chroma === 1 ? 2 : 1) * (2 - frame)
  return [w - (l + r) * cx, h - (t + b) * cy]
}

function nals(b: Buffer): Buffer[] {
  const out: Buffer[] = []
  let from = -1
  for (let i = b.indexOf('\0\0\x01', 0, 'latin1'); ; i = b.indexOf('\0\0\x01', i + 3, 'latin1')) {
    if (from >= 0) {
      let end = i < 0 ? b.length : i
      while (end > from && b[end - 1] === 0) end-- // dört baytlık başlangıç kodu ve dolgu
      if (end > from) out.push(b.subarray(from, end))
    }
    if (i < 0) return out
    from = i + 3
  }
}

interface Stream {
  kind: 'vide' | 'soun'
  pes: Buffer[]
  offset: number // zaman kaymalarını düzeltir (reklam arası vb.)
  last: number // son ham zaman (90 kHz, taşması açılmış)
}

export async function readTs(file: string, out: string): Promise<{ tracks: Track[]; fh: fsp.FileHandle }> {
  const src = await fsp.open(file, 'r')
  const fh = await fsp.open(out, 'w+')
  try {
    let written = 0
    let pending: Buffer[] = []
    let pendingSize = 0
    const flush = async () => {
      if (pendingSize) await fh.write(Buffer.concat(pending), 0, pendingSize, written - pendingSize)
      pending = []
      pendingSize = 0
    }
    const put = (b: Buffer) => {
      pending.push(b)
      pendingSize += b.length
      written += b.length
    }
    const empty = () => ({ size: [] as number[], duration: [] as number[], shift: [] as number[], sync: [] as boolean[], offset: [] as number[] })
    const v = { ...empty(), dts: [] as number[], sps: [] as Buffer[], pps: [] as Buffer[] }
    const a = { ...empty(), base: 0, rate: 0, channels: 0, object: 0, clock: 0 }
    let unsupported = ''

    // 33 bitlik saat 26 saatte bir başa döner; ayrıca reklam geçişlerinde sıçrar
    const unwrap = (t: number, ref: number) => t + Math.round((ref - t) / 2 ** 33) * 2 ** 33

    const video = (s: Stream, data: Buffer, pts: number, dts: number) => {
      const units = nals(data)
      const keep: Buffer[] = []
      let sync = false
      for (const n of units) {
        const type = n[0] & 31
        if (type === 9 || type === 12) continue
        if (type === 7 || type === 8) {
          if (type === 7) sync = true
          // Hepsi dosyanın başındaki çözücü bilgisine yazılır
          const sets = type === 7 ? v.sps : v.pps
          if (!sets.some((x) => x.equals(n)) && sets.length < 31) sets.push(Buffer.from(n))
          continue
        }
        if (type === 5) sync = true
        keep.push(be32(n.length), n)
      }
      if (!keep.length || (!v.size.length && !sync)) return // baştaki eksik kareler çözülemez
      let t = unwrap(dts, s.last < 0 ? dts : s.last)
      const lead = pts - dts + Math.round((dts - pts) / 2 ** 33) * 2 ** 33
      const raw = t
      if (v.dts.length) {
        const step = raw - s.last
        const usual = v.dts.length > 1 ? v.dts[v.dts.length - 1] - v.dts[v.dts.length - 2] : 3000
        if (step <= 0 || step > 900000) s.offset = v.dts[v.dts.length - 1] + usual - raw
      }
      s.last = raw
      t = raw + s.offset
      const all = Buffer.concat(keep)
      v.dts.push(t)
      v.shift.push(lead)
      v.sync.push(sync)
      v.size.push(all.length)
      v.offset.push(written)
      put(all)
    }
    // Karenin sonu bir sonraki pakete taşabilir: kare, yenisi başlayınca tamamlanmış sayılır
    let held: { data: Buffer; pts: number; dts: number } | null = null
    const frame = (s: Stream, data: Buffer, pts: number, dts: number) => {
      if (held) {
        const all: Buffer = Buffer.concat([held.data, data])
        const from = Math.max(0, held.data.length - 3)
        let at = all.indexOf('\0\0\x01\x09', from, 'latin1')
        if (at < 0) at = all.indexOf('\0\0\x01', from, 'latin1')
        if (pts < 0 || at < 0) {
          held.data = all
          return
        }
        video(s, all.subarray(0, at), held.pts, held.dts)
        held = { data: all.subarray(at), pts, dts }
      } else if (pts >= 0) held = { data, pts, dts }
    }
    const audio = (s: Stream, data: Buffer, pts: number) => {
      for (let p = 0, first = true; p + 7 <= data.length; ) {
        if (data[p] !== 0xff || (data[p + 1] & 0xf6) !== 0xf0) {
          p++
          continue
        }
        const len = ((data[p + 3] & 3) << 11) | (data[p + 4] << 3) | (data[p + 5] >> 5)
        const head = data[p + 1] & 1 ? 7 : 9
        if (len <= head) {
          p++
          continue
        }
        if (p + len > data.length) break
        if (!a.rate) {
          a.object = (data[p + 2] >> 6) + 1
          a.rate = RATES[(data[p + 2] >> 2) & 15] ?? 44100
          a.channels = ((data[p + 2] & 1) << 2) | (data[p + 3] >> 6)
        }
        if (first && pts >= 0) {
          first = false
          const raw = unwrap(pts, s.last < 0 ? pts : s.last)
          if (!a.size.length) a.base = a.clock = Math.round((raw * a.rate) / 90000)
          else {
            const gap = Math.round(((raw + s.offset) * a.rate) / 90000) - a.clock
            if (gap < -a.rate / 5 || gap > a.rate * 10) s.offset -= Math.round((gap * 90000) / a.rate)
            else if (gap > a.rate / 10) {
              a.duration[a.duration.length - 1] += gap // sessiz boşluk: ses görüntünün önüne geçmesin
              a.clock += gap
            }
          }
          s.last = raw
        }
        const frame = data.subarray(p + head, p + len)
        a.size.push(frame.length)
        a.duration.push(1024)
        a.shift.push(0)
        a.sync.push(true)
        a.offset.push(written)
        a.clock += 1024
        put(Buffer.from(frame))
        p += len
      }
    }
    const clock = (b: Buffer, p: number) => (b[p] & 14) * 2 ** 29 + (b[p + 1] << 22) + ((b[p + 2] & 254) << 14) + (b[p + 3] << 7) + (b[p + 4] >> 1)
    const finish = (s: Stream) => {
      if (!s.pes.length) return
      const b = Buffer.concat(s.pes)
      s.pes = []
      if (b.length < 9 || b.readUIntBE(0, 3) !== 1) return
      const flags = b[7] >> 6
      const data = b.subarray(9 + b[8])
      const pts = flags & 2 ? clock(b, 9) : -1
      if (s.kind === 'soun') audio(s, data, pts)
      else frame(s, data, pts, flags === 3 ? clock(b, 14) : pts)
    }

    const streams = new Map<number, Stream>()
    const { size: total } = await src.stat()
    const probe = Buffer.alloc(3)
    await src.read(probe, 0, 3, 0)
    if (probe[0] !== 0x47) {
      // Yalın AAC: her parçanın başındaki ID3 etiketinde zamanı yazar
      const all = await fsp.readFile(file)
      const s: Stream = { kind: 'soun', pes: [], offset: 0, last: -1 }
      const tags: { at: number; end: number; pts: number }[] = []
      for (let i = all.indexOf('ID3', 0, 'latin1'); i >= 0; i = all.indexOf('ID3', i + 3, 'latin1')) {
        if (i + 10 > all.length || all[i + 3] > 4 || (all[i + 6] | all[i + 7] | all[i + 8] | all[i + 9]) & 128) continue
        const end = i + 10 + ((all[i + 6] << 21) | (all[i + 7] << 14) | (all[i + 8] << 7) | all[i + 9])
        const owner = all.subarray(i, end).indexOf('com.apple.streaming.transportStreamTimestamp\0', 0, 'latin1')
        tags.push({ at: i, end, pts: owner >= 0 ? Number(all.readBigUInt64BE(i + owner + 45) & 0x1ffffffffn) : -1 })
      }
      if (!tags.length || tags[0].at > 0) audio(s, all.subarray(0, tags[0]?.at), 0)
      for (const [i, t] of tags.entries()) audio(s, all.subarray(t.end, tags[i + 1]?.at), t.pts)
    } else {
      let pmt = -1
      const chunk = Buffer.alloc(188 * 40000)
      let rest = 0
      for (let at = 0; at < total; ) {
        const { bytesRead } = await src.read(chunk, rest, chunk.length - rest, at)
        if (!bytesRead) break
        at += bytesRead
        const have = rest + bytesRead
        let p = 0
        while (p + 188 <= have) {
          if (chunk[p] !== 0x47) {
            p++
            continue
          }
          const k = chunk.subarray(p, p + 188)
          p += 188
          const pid = ((k[1] & 31) << 8) | k[2]
          const start = !!(k[1] & 64)
          const field = (k[3] >> 4) & 3
          if (!(field & 1)) continue
          const q = field & 2 ? 5 + k[4] : 4
          if (q >= 188) continue
          if (pid === 0 && start) {
            const t = q + 1 + k[q]
            for (let i = t + 8; i + 4 <= Math.min(188, t + 3 + (((k[t + 1] & 15) << 8) | k[t + 2]) - 4); i += 4) if (k.readUInt16BE(i)) pmt = k.readUInt16BE(i + 2) & 0x1fff
          } else if (pid === pmt && start) {
            const t = q + 1 + k[q]
            const end = Math.min(188, t + 3 + (((k[t + 1] & 15) << 8) | k[t + 2]) - 4)
            for (let i = t + 12 + (((k[t + 10] & 15) << 8) | k[t + 11]); i + 5 <= end; i += 5 + (((k[i + 3] & 15) << 8) | k[i + 4])) {
              const type = k[i]
              const id = ((k[i + 1] & 31) << 8) | k[i + 2]
              if (streams.has(id)) continue
              const kind = type === 0x1b ? 'vide' : type === 0x0f ? 'soun' : null
              if (type === 0x24) unsupported = 'HEVC'
              // Reklam arası başka kanal numarası kullanabilir: aynı ize eklenir
              const same = kind && [...streams.values()].find((s) => s.kind === kind)
              if (kind) streams.set(id, same ?? { kind, pes: [], offset: 0, last: -1 })
            }
          } else {
            const s = streams.get(pid)
            if (!s) continue
            if (start) finish(s)
            if (start || s.pes.length) s.pes.push(Buffer.from(k.subarray(q)))
          }
        }
        rest = have - p
        chunk.copy(chunk, 0, p, have)
        if (pendingSize > 8e6) await flush()
      }
      for (const s of new Set(streams.values())) {
        finish(s)
        const last = held as { data: Buffer; pts: number; dts: number } | null
        if (s.kind === 'vide' && last) video(s, last.data, last.pts, last.dts)
      }
    }
    await flush()

    const url = box('url ', be32(1))
    const dinf = box('dinf', box('dref', be32(0, 1), url))
    const hdlr = (kind: string) => box('hdlr', be32(0, 0), Buffer.from(kind, 'latin1'), be32(0, 0, 0), Buffer.from('Light\0'))
    const mdhd = box('mdhd', be32(0, 0, 0, 0, 0), Buffer.from([0x55, 0xc4, 0, 0]))
    const tkhd = (volume: number, w: number, h: number) => box('tkhd', be32(0, 0, 0, 0, 0, 0, 0, 0, 0, volume << 16).subarray(0, 40), MATRIX, be32(w * 65536, h * 65536))
    const tracks: Track[] = []
    if (v.size.length && v.sps.length && v.pps.length) {
      const [sps] = v.sps
      const [w, h] = spsSize(sps)
      const u16 = (n: number) => Buffer.from([n >> 8, n & 255])
      const set = (b: Buffer) => Buffer.concat([u16(b.length), b])
      const avcC = box('avcC', Buffer.from([1, sps[1], sps[2], sps[3], 0xff, 0xe0 | v.sps.length]), ...v.sps.map(set), Buffer.from([v.pps.length]), ...v.pps.map(set))
      const entry = box('avc1', be32(0), u16(0), u16(1), Buffer.alloc(16), u16(w), u16(h), be32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), Buffer.from([0, 24, 0xff, 0xff]), avcC)
      const duration = v.dts.slice(1).map((t, i) => t - v.dts[i])
      duration.push(duration.at(-1) ?? 3000)
      tracks.push({
        fh, timescale: 90000, base: v.dts[0], mediaTime: 0, kind: 'vide', tkhd: tkhd(0, w, h), mdhd, hdlr: hdlr('vide'), dinf,
        mediaHeader: box('vmhd', be32(1, 0, 0)), stsd: box('stsd', be32(0, 1), entry), size: v.size, duration, shift: v.shift, sync: v.sync, offset: v.offset,
      })
    }
    if (a.size.length) {
      const index = RATES.indexOf(a.rate)
      const config = Buffer.from([(a.object << 3) | (index >> 1), ((index & 1) << 7) | (a.channels << 3)])
      const tag = (id: number, b: Buffer) => Buffer.concat([Buffer.from([id, b.length]), b])
      const esds = box('esds', be32(0), tag(3, Buffer.concat([Buffer.from([0, 1, 0]), tag(4, Buffer.concat([Buffer.from([0x40, 0x15, 0, 0, 0]), be32(0, 0), tag(5, config)])), tag(6, Buffer.from([2]))])))
      const entry = box('mp4a', be32(0), Buffer.from([0, 0, 0, 1]), be32(0, 0), Buffer.from([0, a.channels || 2, 0, 16, 0, 0, 0, 0]), be32(a.rate * 65536), esds)
      tracks.push({
        fh, timescale: a.rate, base: a.base, mediaTime: 0, kind: 'soun', tkhd: tkhd(0x100, 0, 0), mdhd, hdlr: hdlr('soun'), dinf,
        mediaHeader: box('smhd', be32(0, 0)), stsd: box('stsd', be32(0, 1), entry), size: a.size, duration: a.duration, shift: a.shift, sync: a.sync, offset: a.offset,
      })
    }
    if (unsupported && !tracks.some((t) => t.kind === 'vide')) throw new Error('Bu videonun biçimi birleştirilemiyor')
    return { tracks, fh }
  } catch (err) {
    await fh.close()
    throw err
  } finally {
    await src.close()
  }
}
