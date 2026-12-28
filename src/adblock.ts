// Kalkan: yerleşik reklam ve izleyici engelleyici.
// EasyList, EasyPrivacy ve uBlock Origin listelerini kullanır (Ghostery'nin motoru).
// Listeler ilk açılışta indirilir, diske kaydedilir ve haftada bir yenilenir.

import { app, ipcMain, net, Session, webContents } from 'electron'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { getSettings, saveSettings } from './settings'
import { recordBlocked } from './stats'

const PRELOAD = require.resolve('@ghostery/adblocker-electron-preload')
const WEEK = 7 * 24 * 60 * 60 * 1000

let blocker: ElectronBlocker | null = null
const counts = new Map<number, number>() // sekme → bu sayfada engellenen istek
let changed: (wcId: number) => void = () => {}

const cacheFile = () => path.join(app.getPath('userData'), 'kalkan.bin')

async function build(): Promise<ElectronBlocker> {
  return ElectronBlocker.fromPrebuiltAdsAndTracking((url: RequestInfo | URL, init?: RequestInit) => net.fetch(url.toString(), init))
}

async function load() {
  const file = cacheFile()
  try {
    const stat = await fs.stat(file)
    blocker = ElectronBlocker.deserialize(await fs.readFile(file))
    if (Date.now() - stat.mtimeMs < WEEK) return
  } catch {}
  // Önbellek yok ya da eski: listeleri indir (eski motor bu sırada çalışmaya devam eder).
  try {
    const fresh = await build()
    await fs.writeFile(file + '.tmp', fresh.serialize()) // yarım yazılmış dosya kalmasın
    await fs.rename(file + '.tmp', file)
    blocker = fresh
  } catch (err) {
    console.error('Kalkan listeleri indirilemedi:', err)
  }
}

// ---------- Ayarlar ----------

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function kalkanState(pageUrl: string, wcId: number) {
  const { enabled, allow } = getSettings().kalkan
  const host = hostOf(pageUrl)
  return {
    ready: !!blocker,
    enabled,
    allowed: !!host && allow.includes(host),
    host,
    blocked: counts.get(wcId) ?? 0,
  }
}

export function setKalkanEnabled(enabled: boolean) {
  saveSettings({ kalkan: { ...getSettings().kalkan, enabled } })
}

export function toggleKalkanForSite(pageUrl: string) {
  const host = hostOf(pageUrl)
  if (!host) return
  const k = getSettings().kalkan
  const allow = k.allow.includes(host) ? k.allow.filter((h) => h !== host) : [...k.allow, host]
  saveSettings({ kalkan: { ...k, allow } })
}

function activeFor(wcId: number | undefined) {
  const { enabled, allow } = getSettings().kalkan
  if (!blocker || !enabled) return false
  if (wcId === undefined) return true
  const wc = webContents.fromId(wcId)
  if (!wc) return true
  const url = wc.getURL()
  if (url.startsWith('file:')) return false // tarayıcının kendi arayüzü ve yeni sekme sayfası
  return !allow.includes(hostOf(url))
}

// ---------- Oturuma bağlama ----------

export function onBlockedChange(cb: (wcId: number) => void) {
  changed = cb
}

// priv: gizli / Tor oturumu; istatistiğe adres yazılmaz
export function enableKalkan(ses: Session, priv = false) {
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const id = details.webContentsId
    if (details.resourceType === 'mainFrame' && id !== undefined) {
      counts.delete(id) // yeni sayfa: sayaç sıfırlanır
      changed(id)
    }
    if (!activeFor(id)) return callback({})
    blocker!.onBeforeRequest(details, (response) => {
      if (response.cancel || response.redirectURL) {
        const page = id === undefined ? undefined : webContents.fromId(id)
        recordBlocked(details.resourceType, details.url, priv || !page ? '' : hostOf(page.getURL()), id !== undefined && !counts.get(id))
        if (id !== undefined) {
          counts.set(id, (counts.get(id) ?? 0) + 1)
          changed(id)
        }
      }
      callback(response)
    })
  })

  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    if (!activeFor(details.webContentsId)) return callback({})
    blocker!.onHeadersReceived(details, callback)
  })

  // Sayfadaki reklam kutularını gizleyen CSS (kozmetik filtreler).
  ses.registerPreloadScript({ type: 'frame', filePath: PRELOAD })
}

export async function startKalkan() {
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url: string, msg?: any) => {
    if (!activeFor(event.sender.id)) return
    return blocker!.onInjectCosmeticFilters(event, url, msg)
  })
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (event) => {
    return activeFor(event.sender.id) && blocker!.config.enableMutationObserver
  })
  await load()
}
