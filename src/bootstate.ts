// İndirilen küçük güncellemenin kaydı: hangi dosya, hangi sürüm, açılışı kaç kez denendi.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

export interface BootState {
  version: string
  electron: string // bu kodun yazıldığı Electron sürümü
  file: string // surum klasöründeki .asar; boşsa uygulamayla gelen kod çalışır
  sha512: string
  tries: number
  bad?: string // açılamayan sürüm; bir daha küçük güncelleme olarak alınmaz
}

const dir = () => path.join(app.getPath('userData'), 'surum')
export const bootFile = (name: string) => path.join(dir(), path.basename(name))

export function readBoot(): BootState | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir(), 'etkin.json'), 'utf8'))
    return typeof s?.version === 'string' && typeof s.file === 'string' ? { ...s, tries: Number(s.tries) || 0 } : null
  } catch {
    return null
  }
}

export const writeBoot = (s: BootState) => writeAtomic(path.join(dir(), 'etkin.json'), JSON.stringify(s))

export const newer = (a: string, b: string) => {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}

// Pencere açıldı: bu sürüm çalışıyor. Artık kullanılmayan eski dosyaları sil.
export function bootOk() {
  const s = readBoot()
  if (!s) return
  if (s.tries) writeBoot({ ...s, tries: 0 })
  const raw = require('original-fs') as typeof fs
  for (const f of raw.readdirSync(dir())) if (/^light-.*\.asar(\.yeni)?$/.test(f) && f !== s.file) raw.rmSync(path.join(dir(), f), { force: true })
}
