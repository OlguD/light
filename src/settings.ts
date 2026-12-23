// Kalıcı ayarlar: düzen (üst / yan) ve ortam grupları. Tek bir JSON dosyasında tutulur.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type Layout = 'top' | 'side'

export interface EnvGroup {
  name: string
  urls: { label: string; url: string }[] // ör. Yerel → http://localhost:3000
}

export interface Settings {
  layout: Layout
  environments: EnvGroup[]
  kalkan: { enabled: boolean; allow: string[] } // reklam/izleyici engelleyici
  sleepMinutes: number // kullanılmayan sekme kaç dakika sonra uyusun (0 = kapalı)
  devMode: boolean // ortam geçişi ve geliştirici araçları görünsün mü
  vpn: { enabled: boolean; provider: VpnProvider; custom: string } // custom: kendi proxy adresi
}

const DEFAULTS: Settings = {
  layout: 'top',
  environments: [],
  kalkan: { enabled: true, allow: [] },
  sleepMinutes: 30,
  devMode: false,
  vpn: { enabled: false, provider: 'warp', custom: '' },
}

const file = () => path.join(app.getPath('userData'), 'ayarlar.json')

let cache: Settings | null = null

export function getSettings(): Settings {
  if (cache) return cache
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache!
}

export function saveSettings(patch: Partial<Settings>) {
  cache = { ...getSettings(), ...patch }
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2))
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
