// Küçük bir OpenPGP imza doğrulayıcı: Tor paketinin ve yt-dlp'nin imzasını kontrol etmek için.
// Desteklenen: v4 RSA anahtarlar, ayrık (detached) imzalar, SHA-256/384/512/224.
// Anahtar parmak iziyle sabitlenir; imza ana anahtardan ya da ana anahtarın imzaladığı
// (bağlama imzası doğrulanmış) bir alt anahtardan gelmelidir. Desteklenmeyen her durumda reddeder.

import crypto from 'node:crypto'

interface Packet {
  tag: number
  body: Buffer
}

interface Key {
  body: Buffer // anahtar paketinin gövdesi (parmak izi ve bağlama imzası için)
  keyId: string
  fingerprint: string
  key: crypto.KeyObject
}

interface Signature {
  type: number
  hash: string
  hashed: Buffer // sürümden hashed alt paketlerin sonuna kadar
  issuer: string // anahtar kimliği (16 hex) ya da boş
  issuerFpr: string // parmak izi (40 hex) ya da boş
  left16: Buffer
  value: Buffer
}

const HASHES: Record<number, string> = { 8: 'sha256', 9: 'sha384', 10: 'sha512', 11: 'sha224' }

// ---------- Zırh (ASCII armor) ----------

export function dearmor(text: string): Buffer {
  if (!text.includes('-----BEGIN PGP')) return Buffer.from(text, 'binary') // zaten ikili
  const lines = text.replace(/\r/g, '').split('\n')
  let i = lines.findIndex((l) => l.startsWith('-----BEGIN PGP'))
  i++
  while (i < lines.length && lines[i].trim() !== '') i++ // başlık satırları
  const body: string[] = []
  for (i++; i < lines.length; i++) {
    const l = lines[i].trim()
    if (l.startsWith('-----END') || l.startsWith('=')) break
    body.push(l)
  }
  return Buffer.from(body.join(''), 'base64')
}

// ---------- Paketler ----------

function packets(data: Buffer): Packet[] {
  const out: Packet[] = []
  let p = 0
  while (p < data.length) {
    const head = data[p++]
    if (!(head & 0x80)) throw new Error('Geçersiz OpenPGP verisi')
    let tag: number
    let len: number
    if (head & 0x40) {
      tag = head & 0x3f
      const o = data[p++]
      if (o < 192) len = o
      else if (o < 224) len = ((o - 192) << 8) + data[p++] + 192
      else if (o === 255) {
        len = data.readUInt32BE(p)
        p += 4
      } else throw new Error('Parçalı uzunluk desteklenmiyor')
    } else {
      tag = (head >> 2) & 0x0f
      const t = head & 3
      if (t === 0) len = data[p++]
      else if (t === 1) {
        len = data.readUInt16BE(p)
        p += 2
      } else if (t === 2) {
        len = data.readUInt32BE(p)
        p += 4
      } else len = data.length - p
    }
    out.push({ tag, body: data.subarray(p, p + len) })
    p += len
  }
  return out
}

function mpi(buf: Buffer, p: number): [Buffer, number] {
  const bits = buf.readUInt16BE(p)
  const n = Math.ceil(bits / 8)
  return [buf.subarray(p + 2, p + 2 + n), p + 2 + n]
}

const b64url = (b: Buffer) => b.toString('base64url')

function readKey(body: Buffer): Key | null {
  if (body[0] !== 4) return null // sadece v4
  const algo = body[5]
  if (algo !== 1 && algo !== 3) return null // RSA (şifrele+imzala ya da sadece imzala)
  const [n, p] = mpi(body, 6)
  const [e] = mpi(body, p)
  const head = Buffer.alloc(3)
  head[0] = 0x99
  head.writeUInt16BE(body.length, 1)
  const fingerprint = crypto.createHash('sha1').update(head).update(body).digest('hex')
  const key = crypto.createPublicKey({ key: { kty: 'RSA', n: b64url(n.subarray(n.findIndex((x) => x !== 0))), e: b64url(e) }, format: 'jwk' })
  return { body, keyId: fingerprint.slice(-16), fingerprint, key }
}

function readSignature(body: Buffer): Signature | null {
  if (body[0] !== 4) return null
  const type = body[1]
  const algo = body[2]
  const hash = HASHES[body[3]]
  if ((algo !== 1 && algo !== 3) || !hash) return null
  const hashedLen = body.readUInt16BE(4)
  const hashed = body.subarray(0, 6 + hashedLen)
  let p = 6 + hashedLen
  const unhashedLen = body.readUInt16BE(p)
  const unhashed = body.subarray(p + 2, p + 2 + unhashedLen)
  p += 2 + unhashedLen
  const left16 = body.subarray(p, p + 2)
  const [value] = mpi(body, p + 2)
  let issuer = ''
  let issuerFpr = ''
  for (const area of [hashed.subarray(6), unhashed]) {
    let q = 0
    while (q < area.length) {
      let len = area[q++]
      if (len >= 192 && len < 255) len = ((len - 192) << 8) + area[q++] + 192
      else if (len === 255) {
        len = area.readUInt32BE(q)
        q += 4
      }
      const st = area[q] & 0x7f
      const data = area.subarray(q + 1, q + len)
      if (st === 16) issuer = data.toString('hex')
      if (st === 33 && data[0] === 4) issuerFpr = data.subarray(1).toString('hex')
      q += len
    }
  }
  return { type, hash, hashed, issuer, issuerFpr, left16, value }
}

// İmzalanan verinin sonuna imzanın kendi alanları ve v4 kuyruğu eklenir
function check(sig: Signature, key: Key, parts: Buffer[]): boolean {
  const trailer = Buffer.alloc(6)
  trailer[0] = 0x04
  trailer[1] = 0xff
  trailer.writeUInt32BE(sig.hashed.length, 2)
  const h = crypto.createHash(sig.hash)
  for (const part of parts) h.update(part)
  h.update(sig.hashed).update(trailer)
  const digest = h.digest()
  if (!digest.subarray(0, 2).equals(sig.left16)) return false
  // RSA PKCS#1 v1.5: imzayı aç, içindeki "özet bilgisi" bizim hesapladığımız özetle aynı olmalı
  try {
    const opened = crypto.publicDecrypt({ key: key.key, padding: crypto.constants.RSA_PKCS1_PADDING }, sig.value)
    return opened.equals(Buffer.concat([DIGEST_INFO[sig.hash], digest]))
  } catch {
    return false
  }
}

// DER kodlu algoritma başlıkları (RFC 8017, 9.2)
const DIGEST_INFO: Record<string, Buffer> = {
  sha224: Buffer.from('302d300d06096086480165030402040500041c', 'hex'),
  sha256: Buffer.from('3031300d060960864801650304020105000420', 'hex'),
  sha384: Buffer.from('3041300d060960864801650304020205000430', 'hex'),
  sha512: Buffer.from('3051300d060960864801650304020305000440', 'hex'),
}

const keyPrefix = (k: Key) => {
  const head = Buffer.alloc(3)
  head[0] = 0x99
  head.writeUInt16BE(k.body.length, 1)
  return Buffer.concat([head, k.body])
}

// Parmak izi sabitlenmiş ana anahtarı ve ona bağlı (imzası doğrulanmış) alt anahtarları bulur.
function trustedKeys(keyring: Buffer, fingerprint: string): Key[] {
  const list = packets(keyring)
  const keys: Key[] = []
  let primary: Key | null = null
  let sub: Key | null = null
  for (const pk of list) {
    if (pk.tag === 6) {
      const k = readKey(pk.body)
      primary = k && k.fingerprint === fingerprint.toLowerCase() ? k : null
      if (primary) keys.push(primary)
      sub = null
    } else if (pk.tag === 14 && primary) {
      sub = readKey(pk.body)
    } else if (pk.tag === 2 && primary && sub) {
      const sig = readSignature(pk.body)
      // 0x18: ana anahtarın alt anahtarı bağlama imzası
      if (sig && sig.type === 0x18 && check(sig, primary, [keyPrefix(primary), keyPrefix(sub)]) && !keys.includes(sub)) keys.push(sub)
    }
  }
  return keys
}

// Dosyanın, verilen parmak izine sahip anahtarla (ya da onun alt anahtarıyla) imzalandığını doğrular.
export function verifyDetached(file: Buffer, signatureText: string, keyringText: string, fingerprint: string) {
  const keys = trustedKeys(dearmor(keyringText), fingerprint)
  if (!keys.length) throw new Error('İmza anahtarı beklenen ekibe ait değil')
  for (const pk of packets(dearmor(signatureText))) {
    if (pk.tag !== 2) continue
    const sig = readSignature(pk.body)
    if (!sig || (sig.type !== 0x00 && sig.type !== 0x01)) continue
    const data = sig.type === 0x01 ? Buffer.from(file.toString('binary').replace(/\r?\n/g, '\r\n'), 'binary') : file
    const key = keys.find((k) => (sig.issuerFpr ? k.fingerprint === sig.issuerFpr : k.keyId === sig.issuer))
    if (key && check(sig, key, [data])) return
  }
  throw new Error('İmza doğrulanamadı')
}
