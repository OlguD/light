// app.asar üretir: dist/, ui/ ve küçük bir package.json. Dış paket kullanmaz.
// Biçim: dört uint32 + JSON dizini + dosyaların arka arkaya içeriği.
// `node build/asar.mjs <klasör>` küçük güncelleme dosyalarını (light-app.asar, light-app.json) yazar.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
export const electronVersion = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version

export function buildAsar() {
  const { scripts, devDependencies, build, ...rest } = pkg
  const parts = []
  let offset = 0
  const add = (data) => {
    const entry = { size: data.length, offset: String(offset) }
    parts.push(data)
    offset += data.length
    return entry
  }
  const walk = (dir) => {
    const files = {}
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith('.')) continue
      const full = path.join(dir, name)
      files[name] = fs.statSync(full).isDirectory() ? { files: walk(full) } : add(fs.readFileSync(full))
    }
    return files
  }
  const files = {
    dist: { files: walk(path.join(root, 'dist')) },
    'package.json': add(Buffer.from(JSON.stringify(rest))),
    ui: { files: walk(path.join(root, 'ui')) },
  }
  const json = Buffer.from(JSON.stringify({ files }))
  const padded = Math.ceil(json.length / 4) * 4
  const head = Buffer.alloc(16 + padded)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(padded + 8, 4)
  head.writeUInt32LE(padded + 4, 8)
  head.writeUInt32LE(json.length, 12)
  json.copy(head, 16)
  return Buffer.concat([head, ...parts])
}

export const sha512 = (data) => crypto.createHash('sha512').update(data).digest('base64')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] ?? path.join(root, 'release'))
  const data = buildAsar()
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, 'light-app.asar'), data)
  fs.writeFileSync(path.join(out, 'light-app.json'), JSON.stringify({ version: pkg.version, electron: electronVersion, size: data.length, sha512: sha512(data) }))
  console.log(`light-app.asar ${Math.round(data.length / 1024)} KB, Light ${pkg.version}, Electron ${electronVersion}`)
}
