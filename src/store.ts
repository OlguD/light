// Diske güvenli yazma: önce geçici dosyaya yazılır, sonra yerine taşınır.
// Yazarken uygulama kapanırsa eski dosya bozulmadan kalır.

import fs from 'node:fs'
import path from 'node:path'

export function writeAtomic(file: string, data: string | Uint8Array) {
  const tmp = file + '.tmp'
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, data)
    fs.renameSync(tmp, file)
  } catch (err) {
    console.error(`${path.basename(file)} yazılamadı:`, err)
  }
}
