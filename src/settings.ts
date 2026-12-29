// Kalıcı ayarlar: düzen (üst / yan) ve ortam grupları. Tek bir JSON dosyasında tutulur.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

export type Layout = 'top' | 'side'

export interface EnvGroup {
  name: string
  urls: { label: string; url: string }[] // ör. Yerel → http://localhost:3000
}

export interface NewTabPrefs {
  background: string // gun (saate göre) | gece | orman | gul | kum | sade | foto
  dim: number // fotoğrafın karartması, yüzde
  name: string // selamlama için; boşsa selamlama yok
  clock: boolean
  stats: boolean
  sites: 'auto' | 'own' | 'off'
  own: { url: string; title: string }[] // kendi seçtiği kısayollar
  hidden: string[] // otomatik listeden çıkarılan siteler (origin)
}

export interface DownloadPrefs {
  parallel: number // aynı anda inen dosya
  connections: number // dosya başına bağlantı (en fazla 6)
  limit: number // toplam hız sınırı, KB/sn (0 = sınırsız)
  sort: boolean // türe göre alt klasörlere ayır
  video: boolean // YouTube videoları (yt-dlp) açık mı
}

export interface FocusPrefs {
  sites: string[] // "youtube.com": alt alan adları da örtülür
  minutes: number // son seçilen süre
  started: number // sürmüyorsa 0
  until: number
}

export interface Settings {
  newTab: NewTabPrefs
  layout: Layout
  environments: EnvGroup[]
  kalkan: { enabled: boolean; allow: string[] } // reklam/izleyici engelleyici
  sleepMinutes: number // kullanılmayan sekme kaç dakika sonra uyusun (0 = kapalı)
  devMode: boolean // ortam geçişi ve geliştirici araçları görünsün mü
  vpn: { enabled: boolean; provider: VpnProvider; custom: string } // custom: kendi proxy adresi
  downloads: DownloadPrefs
  torLevel: TorLevel // Tor penceresinin güvenlik seviyesi
  tabPreview: boolean // sekmenin üstüne gelince küçük görüntü
  focus: FocusPrefs
}

export type TorLevel = 'standard' | 'safer' | 'safest'

const DEFAULTS: Settings = {
  newTab: { background: 'gun', dim: 45, name: '', clock: true, stats: true, sites: 'auto', own: [], hidden: [] },
  layout: 'top',
  environments: [],
  kalkan: { enabled: true, allow: [] },
  sleepMinutes: 30,
  devMode: false,
  vpn: { enabled: false, provider: 'warp', custom: '' },
  downloads: { parallel: 3, connections: 6, limit: 0, sort: false, video: false },
  torLevel: 'standard',
  tabPreview: true,
  focus: { sites: [], minutes: 25, started: 0, until: 0 },
}

const file = () => path.join(app.getPath('userData'), 'ayarlar.json')

let cache: Settings | null = null

export function getSettings(): Settings {
  if (cache) return cache
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf8'))
    cache = { ...DEFAULTS, ...saved, newTab: { ...DEFAULTS.newTab, ...saved.newTab }, downloads: { ...DEFAULTS.downloads, ...saved.downloads }, focus: { ...DEFAULTS.focus, ...saved.focus } }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache!
}

export function saveSettings(patch: Partial<Settings>) {
  cache = { ...getSettings(), ...patch }
  writeAtomic(file(), JSON.stringify(cache, null, 2))
}

// Adresin hangi ortam grubuna ait olduğunu bulur.
// "http://localhost:3000/api/x" → { group, current: 0, rest: "/api/x" }
export function matchEnv(url: string) {
  const strip = (u: string) => u.replace(/\/+$/, '')
  for (const group of getSettings().environments) {
    for (let i = 0; i < group.urls.length; i++) {
      const base = strip(group.urls[i].url)
      if (base && (url === base || url.startsWith(base + '/') || url.startsWith(base + '?') || url.startsWith(base + '#'))) {
        return { group, current: i, rest: url.slice(base.length) }
      }
    }
  }
  return null
}
