// Oturumlar: normal mod diske kaydeder, gizli mod her şeyi bellekte tutar.

import { app, BrowserWindow, dialog, session, Session } from 'electron'
import path from 'node:path'

// Sorulmadan verilmeyecek izinler.
const ASK: Record<string, string> = {
  media: 'kamera / mikrofon',
  geolocation: 'konum',
  notifications: 'bildirim',
  'display-capture': 'ekran paylaşımı',
  'clipboard-read': 'panoyu okuma',
  midiSysex: 'MIDI cihazları',
  'idle-detection': 'boşta algılama',
  'window-management': 'pencere yönetimi',
}

// Uygulama açık olduğu sürece verilen kararlar (site + izin).
const decisions = new Map<string, boolean>()

function setup(ses: Session) {
  // Şifre doldurma / kaydetme betiği (Tor oturumlarına eklenmez)
  ses.registerPreloadScript({ type: 'frame', id: 'light-sifre', filePath: path.join(__dirname, 'pw-preload.js') })

  // Siteler bizi Electron değil, normal Chrome olarak görsün.
  const name = app.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ses.setUserAgent(
    ses.getUserAgent().replace(/\sElectron\/\S+/, '').replace(new RegExp(`\\s${name}/\\S+`), ''),
  )

  ses.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
    const label = ASK[permission]
    if (!label) return callback(true)

    const origin = new URL(details.requestingUrl).origin
    const key = `${origin}|${permission}`
    if (decisions.has(key)) return callback(decisions.get(key)!)

    const win = BrowserWindow.getFocusedWindow()
    const opts = {
      type: 'question' as const,
      buttons: ['Engelle', 'İzin ver'],
      defaultId: 0,
      cancelId: 0,
      message: `${origin} şu izni istiyor: ${label}`,
    }
    const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    decisions.set(key, response === 1)
    callback(response === 1)
  })
}

let normal: Session | null = null

export function normalSession(): Session {
  if (!normal) {
    normal = session.defaultSession
    setup(normal)
  }
  return normal
}

let incognitoCount = 0

// Tor pencerelerinin oturumları: WebRTC hep kapalı, konum/kamera/bildirim hiç verilmez.
export const torSessions = new WeakSet<Session>()
const TOR_DENY = new Set(['media', 'geolocation', 'notifications', 'display-capture', 'clipboard-read', 'midiSysex', 'idle-detection', 'window-management'])
// Herkeste aynı görünen sade bir kimlik: Windows'ta güncel Chrome, İngilizce
const TOR_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

export function createTorSession(): Session {
  const ses = session.fromPartition(`tor-${++incognitoCount}`)
  torSessions.add(ses)
  ses.setUserAgent(TOR_UA, 'en-US,en')
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(!TOR_DENY.has(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => !TOR_DENY.has(permission))
  // Tor hazır olana kadar hiçbir istek dışarı çıkmasın
  ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:9' })
  return ses
}

// Her gizli pencere kendi bellek-içi oturumunu alır.
export function createIncognitoSession(): Session {
  const ses = session.fromPartition(`incognito-${++incognitoCount}`) // "persist:" yok = diske yazılmaz
  setup(ses)
  return ses
}

export async function wipeSession(ses: Session) {
  await ses.clearStorageData()
  await ses.clearCache()
}
