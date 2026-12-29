// Kalkan: yerleşik reklam ve izleyici engelleyici. Kendi filtre motoruyla (src/filters.ts) çalışır.
// EasyList, EasyPrivacy ve uBlock Origin listelerini kullanır. Listeler ilk açılışta indirilir,
// diske kaydedilir ve haftada bir yenilenir. Asıl adresine ulaşılamazsa GitHub aynasından iner.

import { app, ipcMain, net, Session, webContents } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { FilterEngine } from './filters'
import { getSettings, saveSettings } from './settings'
import { recordBlocked } from './stats'

const PRELOAD = path.join(__dirname, 'kalkan-preload.js')
const WEEK = 7 * 24 * 60 * 60 * 1000
const MIRROR = 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master'
const LISTS = [
  { name: 'easylist', urls: ['https://easylist.to/easylist/easylist.txt', `${MIRROR}/thirdparties/easylist/easylist.txt`] },
  { name: 'easyprivacy', urls: ['https://easylist.to/easylist/easyprivacy.txt', `${MIRROR}/thirdparties/easylist/easyprivacy.txt`] },
  { name: 'ublock', urls: ['https://ublockorigin.github.io/uAssets/filters/filters.txt', `${MIRROR}/filters/filters.txt`] },
]

let blocker: FilterEngine | null = null
const counts = new Map<number, number>() // sekme → bu sayfada engellenen istek
let changed: (wcId: number) => void = () => {}

const listDir = () => path.join(app.getPath('userData'), 'kalkan-listeler')

async function fetchList(urls: string[]): Promise<string | null> {
  for (const url of urls) {
    try {
      const res = await net.fetch(url, { cache: 'no-store' } as RequestInit)
      const text = res.ok ? await res.text() : ''
      if (text.length > 1000 && /^\[Adblock|^! Title/m.test(text.slice(0, 2000))) return text
    } catch {}
  }
  return null
}

// Disktekileri hemen yükle; eskiyse ya da yoksa indir ve motoru yeniden kur
async function load() {
  const dir = listDir()
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(path.join(app.getPath('userData'), 'kalkan.bin'), { force: true }) // eski motorun önbelleği
  const build = async (texts: string[]) => {
    const engine = new FilterEngine()
    for (const t of texts) await engine.add(t)
    return engine
  }
  const cached: string[] = []
  let stale = false
  for (const l of LISTS) {
    try {
      const file = path.join(dir, l.name + '.txt')
      const stat = await fs.stat(file)
      cached.push(await fs.readFile(file, 'utf8'))
      if (Date.now() - stat.mtimeMs > WEEK) stale = true
    } catch {
      stale = true
    }
  }
  if (cached.length) blocker = await build(cached)
  if (!stale) return
  // İndir (eski motor bu sırada çalışmaya devam eder)
  const fresh: string[] = []
  for (const l of LISTS) {
    const text = await fetchList(l.urls)
    const file = path.join(dir, l.name + '.txt')
    if (text) {
      await fs.writeFile(file + '.tmp', text) // yarım yazılmış dosya kalmasın
      await fs.rename(file + '.tmp', file)
      fresh.push(text)
    } else {
      try {
        fresh.push(await fs.readFile(file, 'utf8'))
      } catch {}
    }
  }
  if (fresh.length) blocker = await build(fresh)
  else console.error('Kalkan listeleri indirilemedi')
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

// Kullanıcının indirmek istediği adresler: engel listesinde olsa da indirme durdurulmaz
const wanted = new Set<string>()
export function allowDownload(url: string) {
  wanted.add(url.split('#')[0])
  if (wanted.size > 3000) wanted.delete(wanted.values().next().value!)
}
const passed = new Set<number>() // yönlendirilince adres değişir, istek numarası aynı kalır

// priv: gizli / Tor oturumu; istatistiğe adres yazılmaz
export function enableKalkan(ses: Session, priv = false) {
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const id = details.webContentsId
    if (details.resourceType === 'mainFrame' && id !== undefined) {
      counts.delete(id) // yeni sayfa: sayaç sıfırlanır
      changed(id)
    }
    if (id === undefined && (wanted.has(details.url.split('#')[0]) || passed.has(details.id))) {
      if (passed.size > 500) passed.clear()
      passed.add(details.id)
      return callback({})
    }
    if (!activeFor(id) || !/^(https?|wss?):/.test(details.url)) return callback({})
    const page = id === undefined ? undefined : webContents.fromId(id)
    const pageUrl = page?.getURL() ?? ''
    if (pageUrl && blocker!.pageException(pageUrl, 'document')) return callback({})
    if (!blocker!.match(details.url, details.resourceType, pageUrl)) return callback({})
    recordBlocked(details.resourceType, details.url, priv || !page ? '' : hostOf(pageUrl), id !== undefined && !counts.get(id))
    if (id !== undefined) {
      counts.set(id, (counts.get(id) ?? 0) + 1)
      changed(id)
    }
    callback({ cancel: true })
  })

  // Sayfadaki reklam kutularını gizleyen CSS (kozmetik filtreler): sayfadaki küçük betik ister
  ses.registerPreloadScript({ type: 'frame', id: 'light-kalkan', filePath: PRELOAD })
}

export async function startKalkan() {
  // Çerçeve, içindeki sınıf ve kimlikleri gönderir; karşılığında onları gizleyen CSS alır
  ipcMain.handle('kalkan:css', (event, ids: unknown, classes: unknown, first: unknown) => {
    if (!activeFor(event.sender.id)) return ''
    const frameUrl = event.senderFrame?.url || event.sender.getURL()
    const top = event.sender.getURL()
    if (blocker!.pageException(top, 'document')) return ''
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 4000) : [])
    return blocker!.cosmetics(frameUrl, list(ids), list(classes), first === true)
  })
  await load()
}
