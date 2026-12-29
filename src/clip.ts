// Videodan kesit: YouTube dosyasının başındaki dizin (sidx) hangi saniyenin hangi baytlarda olduğunu söyler.
// Sadece istenen aralığı kapsayan parçalar iner; tam saniyeye kırpmayı src/mp4.ts yapar.

import type { Session } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'

export interface ClipRange {
  start: number // saniye
  end: number
}
export interface ClipSource {
  id: string
  url: string
  agent: string
}
interface Plan {
  head: Buffer // ftyp + moov: örneklerin nasıl çözüleceği
  from: number // dosyada ilk ve son bayt
  to: number
}

const HEAD = 65536
const CHUNK = 10 * 1048576 // YouTube daha büyük tek isteği yavaşlatıyor

// Adres eskimiş ya da başka IP'ye ait: yeniden sorulmalı
export class Expired extends Error {}

async function get(ses: Session, s: ClipSource, from: number, to: number, signal: AbortSignal) {
  const res = await ses.fetch(s.url, { headers: { 'User-Agent': s.agent, Range: `bytes=${from}-${to}` }, credentials: 'omit', cache: 'no-store', signal } as RequestInit)
  if ([403, 404, 410].includes(res.status)) throw new Expired('YouTube bu videoyu vermedi, biraz sonra tekrar dene')
  if (res.status !== 206) throw new Error(`YouTube ${res.status} döndü, biraz sonra tekrar dene`)
  return res
}

// Dizinden, aralığı kapsayan parçaların baytları
export function planClip(b: Buffer, range: ClipRange): Plan | { need: number } {
  let head: Buffer | null = null
  for (let p = 0; p + 8 <= b.length; ) {
    const size = b.readUInt32BE(p)
    const type = b.toString('latin1', p + 4, p + 8)
    if (size < 8) break
    if (type === 'moov' || type === 'sidx') if (p + size > b.length) return { need: p + size }
    if (type === 'moov') head = b.subarray(0, p + size)
    if (type === 'sidx' && head) {
      const v1 = b[p + 8] === 1
      const scale = b.readUInt32BE(p + 16)
      const first = v1 ? Number(b.readBigUInt64BE(p + 20)) : b.readUInt32BE(p + 20)
      let at = p + size + (v1 ? Number(b.readBigUInt64BE(p + 28)) : b.readUInt32BE(p + 24))
      let q = p + (v1 ? 36 : 28)
      const count = b.readUInt16BE(q + 2)
      let time = first / scale
      let from = -1
      let to = -1
      for (let i = 0, r = q + 4; i < count; i++, r += 12) {
        const ref = b.readUInt32BE(r)
        if (ref >>> 31) throw new Error('Bu videodan kesit alınamıyor')
        const len = b.readUInt32BE(r + 4) / scale
        // Sınırda duran kareler komşu parçaya düşebilir: küçük bir pay bırak
        if (time < range.end + 0.1 && time + len > range.start - 0.1) {
          if (from < 0) from = at
          to = at + (ref & 0x7fffffff) - 1
        }
        at += ref & 0x7fffffff
        time += len
      }
      if (from < 0) throw new Error('Seçilen yer videonun dışında')
      return { head, from, to }
    }
    p += size
  }
  throw new Error('Bu videodan kesit alınamıyor')
}

async function readPlan(ses: Session, s: ClipSource, range: ClipRange, signal: AbortSignal): Promise<Plan> {
  for (let size = HEAD, i = 0; i < 4; i++) {
    const plan = planClip(Buffer.from(await (await get(ses, s, 0, size - 1, signal)).arrayBuffer()), range)
    if (!('need' in plan)) return plan
    size = Math.max(plan.need, size * 2)
  }
  throw new Error('Bu videodan kesit alınamıyor')
}

// Her biçim için "başlık + gereken parçalar" dosyası yazar. Yarım kalan aynı yerden sürer.
export async function fetchClip(
  ses: Session, sources: ClipSource[], range: ClipRange, dir: string, signal: AbortSignal,
  onProgress: (received: number, total: number) => void, throttle: (bytes: number, signal: AbortSignal) => Promise<void>,
): Promise<string[]> {
  await fsp.mkdir(dir, { recursive: true })
  const plans = await Promise.all(sources.map((s) => readPlan(ses, s, range, signal)))
  const total = plans.reduce((n, p) => n + p.head.length + p.to - p.from + 1, 0)
  const files = sources.map((s) => path.join(dir, `${s.id}.kesit`))
  const have = await Promise.all(files.map((f) => fsp.stat(f).then((x) => x.size, () => 0)))
  const report = () => onProgress(have.reduce((a, b) => a + b, 0), total)
  for (let i = 0; i < sources.length; i++) {
    const { head, from, to } = plans[i]
    const size = head.length + to - from + 1
    const fh = await fsp.open(files[i], have[i] ? 'r+' : 'w')
    try {
      if (have[i] < head.length || have[i] > size) {
        await fh.truncate(0)
        await fh.write(head, 0, head.length, 0)
        have[i] = head.length
      }
      report()
      let tries = 0
      while (have[i] < size) {
        const at = from + have[i] - head.length
        try {
          const res = await get(ses, sources[i], at, Math.min(to, at + CHUNK - 1), signal)
          const reader = res.body!.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            for (let o = 0; o < value.length; o += 65536) {
              const part = value.subarray(o, o + 65536)
              await throttle(part.length, signal)
              if (signal.aborted) throw new Error('Durduruldu')
              await fh.write(part, 0, part.length, have[i])
              have[i] += part.length
              report()
            }
            tries = 0
          }
        } catch (err) {
          if (signal.aborted || err instanceof Expired || ++tries > 4) throw err
          await new Promise((r) => setTimeout(r, 800 * tries)) // kısa kopma
        }
      }
    } finally {
      await fh.close()
    }
  }
  return files
}
