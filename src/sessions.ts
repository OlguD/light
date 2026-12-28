// Oturumlar: normal mod diske kaydeder, gizli mod her şeyi bellekte tutar.

import { app, BrowserWindow, dialog, session, Session, WebContents } from 'electron'
import path from 'node:path'
import { getSettings } from './settings'

// Sorulmadan verilmeyecek izinler.
const ASK: Record<string, string> = {
  media: 'kamera / mikrofon',
  geolocation: 'konum',
  'geolocation-approximate': 'yaklaşık konum',
  notifications: 'bildirim',
  'display-capture': 'ekran paylaşımı',
  'clipboard-read': 'panoyu okuma',
  midiSysex: 'MIDI cihazları',
  'idle-detection': 'boşta algılama',
  'window-management': 'pencere yönetimi',
}

function setup(ses: Session) {
  // Şifre doldurma / kaydetme betiği (Tor oturumlarına eklenmez)
  ses.registerPreloadScript({ type: 'frame', id: 'light-sifre', filePath: path.join(__dirname, 'pw-preload.js') })

  // Siteler bizi Electron değil, normal Chrome olarak görsün.
  const name = app.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  ses.setUserAgent(
    ses.getUserAgent().replace(/\sElectron\/\S+/, '').replace(new RegExp(`\\s${name}/\\S+`), ''),
  )

  // Uygulama açık olduğu sürece verilen kararlar (site + izin). Her oturumun kendi listesi var:
  // gizli pencerede verilen izin normal pencereye geçmez.
  const decisions = new Map<string, boolean>()
  const asking = new Map<string, Promise<boolean>>()
  const originFor = (url: string) => {
    try {
      return new URL(url).origin
    } catch {
      return url
    }
  }

  ses.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
    const origin = originFor(details.requestingUrl)
    // Başka uygulama açma (mailto:, zoommtg: …) her seferinde sorulur
    if (permission === 'openExternal') {
      const target = (details as Electron.OpenExternalPermissionRequest).externalURL ?? ''
      return callback(await ask(`${origin} başka bir uygulama açmak istiyor`, target.slice(0, 200)))
    }
    const label = ASK[permission]
    if (!label) return callback(true)

    const key = `${origin}|${permission}`
    if (decisions.has(key)) return callback(decisions.get(key)!)
    // Aynı izin üst üste istenirse tek soru yeter
    if (!asking.has(key)) asking.set(key, ask(`${origin} şu izni istiyor: ${label}`).finally(() => asking.delete(key)))
    const ok = await asking.get(key)!
    decisions.set(key, ok)
    callback(ok)
  })
  // Reddedilen izin, sormadan yapılan kontrollerde de kapalı görünsün
  ses.setPermissionCheckHandler((_wc, permission, origin) => decisions.get(`${originFor(origin)}|${permission}`) ?? true)

  // Ekran paylaşımı: macOS'in kendi pencere / ekran seçicisi açılır
  if (process.platform === 'darwin') ses.setDisplayMediaRequestHandler((_req, callback) => callback({}), { useSystemPicker: true })
}

async function ask(message: string, detail?: string) {
  const win = BrowserWindow.getFocusedWindow()
  const opts = { type: 'question' as const, buttons: ['Engelle', 'İzin ver'], defaultId: 0, cancelId: 0, message, detail }
  const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return response === 1
}

let normal: Session | null = null

export function normalSession(): Session {
  if (!normal) {
    normal = session.defaultSession
    setup(normal)
    normal.registerPreloadScript({ type: 'frame', id: 'light-yeni-sekme', filePath: path.join(__dirname, 'newtab-preload.js') })
  }
  return normal
}

let incognitoCount = 0

// Tor pencerelerinin oturumları: WebRTC hep kapalı, konum/kamera/bildirim hiç verilmez.
export const torSessions = new WeakSet<Session>()
const TOR_DENY = new Set(['openExternal', 'media', 'geolocation', 'geolocation-approximate', 'notifications', 'display-capture', 'clipboard-read', 'midiSysex', 'idle-detection', 'window-management'])
// Herkeste aynı görünen sade bir kimlik: Windows'ta güncel Chrome, İngilizce
const TOR_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`

export function createTorSession(): Session {
  const ses = session.fromPartition(`tor-${++incognitoCount}`)
  torSessions.add(ses)
  ses.setUserAgent(TOR_UA, 'en-US,en')
  ses.registerPreloadScript({ type: 'frame', id: 'light-tor', filePath: path.join(__dirname, 'tor-preload.js') })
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

// Hayalet modu, ana süreç tarafı: saat dilimi UTC, dil İngilizce, WebRTC proxy dışına çıkamaz,
// güvenlik seviyesine göre JavaScript kapanır. Sayfa içindeki korumalar tor-preload.ts'te.
const ghosted = new WeakSet<WebContents>()

export async function hideTimezone(wc: WebContents) {
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
    await wc.debugger.sendCommand('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
    await wc.debugger.sendCommand('Emulation.setLocaleOverride', { locale: 'en-US' })
  } catch {}
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  if (ghosted.has(wc)) return
  ghosted.add(wc)
  // "Daha güvenli" seviyede JavaScript'in açık olup olmayacağı gidilen adrese göre değişir
  wc.on('did-start-navigation', (...args: unknown[]) => {
    const d = args[0] as { url?: string; isMainFrame?: boolean; isSameDocument?: boolean }
    const url = d?.url ?? (args[1] as string)
    const main = d?.isMainFrame ?? (args[3] as boolean)
    const same = d?.isSameDocument ?? (args[2] as boolean)
    if (main && !same && url) applyTorLevel(wc, url)
  })
  // Site değişince sayfa yeni bir işleme taşınabiliyor ve ayar oraya ulaşmayabiliyor.
  // Sayfa açıldığında JavaScript kapalı olmalıysa ayarı tekrar ver ve bir kez yenile.
  let reloadedFor = ''
  wc.on('did-navigate', (_e, url: string) => {
    if (!scriptsShouldBeOff(url)) return void (reloadedFor = '')
    if (reloadedFor === url) return
    reloadedFor = url
    applyTorLevel(wc, url).then(() => !wc.isDestroyed() && wc.reload())
  })
  await applyTorLevel(wc, wc.getURL())
}

// Standart: her şey çalışır. Daha güvenli: HTTPS olmayan sitelerde JavaScript kapalı.
// En güvenli: bütün web sitelerinde JavaScript kapalı. Light'ın kendi sayfaları etkilenmez.
function scriptsShouldBeOff(url: string) {
  const level = getSettings().torLevel
  try {
    const u = new URL(url)
    const web = u.protocol === 'http:' || u.protocol === 'https:'
    const secure = u.protocol === 'https:' || u.hostname.endsWith('.onion')
    return web && (level === 'safest' || (level === 'safer' && !secure))
  } catch {
    return false
  }
}

export async function applyTorLevel(wc: WebContents, url: string) {
  if (wc.isDestroyed()) return
  const off = scriptsShouldBeOff(url)
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
    await wc.debugger.sendCommand('Emulation.setScriptExecutionDisabled', { value: off })
  } catch {}
}

export async function wipeSession(ses: Session) {
  await ses.clearStorageData()
  await ses.clearCache()
}
