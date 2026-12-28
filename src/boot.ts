// İlk çalışan dosya: Light'ın kendi kodunu (app.asar) yükler.
// Küçük güncellemeler Electron'a dokunmaz; yeni app.asar kullanıcı klasörüne iner ve buradan açılır.
// Yeni kod üç açılışta da pencere açamazsa bırakılır, uygulamayla gelen sürüme dönülür.

import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { bootFile, BootState, newer, readBoot, writeBoot } from './bootstate'

// İkinci kez açılan Light (ör. başka uygulamadan tıklanan bağlantı) deneme sayılmasın
if (!app.requestSingleInstanceLock()) app.exit(0)
else start()

function start() {
  const state = app.isPackaged ? readBoot() : null
  if (state?.file && usable(state)) {
    writeBoot({ ...state, tries: state.tries + 1 })
    try {
      // Electron bu işlevi kullanıyor ama tip tanımında yok
      ;(app as unknown as { setVersion(v: string): void }).setVersion(state.version)
      require(path.join(bootFile(state.file), 'dist', 'main.js'))
      return
    } catch (err) {
      console.error('Güncelleme açılamadı, eski sürüme dönülüyor:', err)
      writeBoot({ ...state, file: '', bad: state.version })
      app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined)
      app.exit(1)
      return
    }
  }
  require('./main')
}

function usable(s: BootState): boolean {
  // Uygulamanın kendisi daha yeniyse ya da Electron değiştiyse indirilen kod artık gereksiz
  if (!newer(s.version, app.getVersion()) || s.electron !== process.versions.electron) return false
  if (s.tries >= 3) {
    writeBoot({ ...s, file: '', bad: s.version })
    return false
  }
  try {
    const raw = require('original-fs') as typeof fs // .asar'ı klasör gibi değil, dosya olarak oku
    return crypto.createHash('sha512').update(raw.readFileSync(bootFile(s.file))).digest('base64') === s.sha512
  } catch {
    return false
  }
}
