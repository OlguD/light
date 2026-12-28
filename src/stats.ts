// Kalkan'ın ve sekme uyutmanın istatistikleri: yeni sekme sayfasında ve raporda gösterilir.
// Sayılan: engellenen istekler, engelleme yapılan sayfalar, boşaltılan bellek.
// Tahmin edilen: indirilmeyen veri (türe göre ortalama boyut) ve süre (istek başına 50 ms);
// engellenen bir dosya hiç indirilmediği için gerçek değeri bilinemez.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

interface Day {
  n: number // engellenen istek
  b: number // tahmini bayt
  p: number // en az bir istek engellenen sayfa
}

interface Stats {
  since: number
  blocked: number
  bytesSaved: number
  pages: number
  memoryFreed: number // uyutulan sekmelerin boşalttığı bellek (bayt)
  tabsSlept: number
  daily: Record<string, Day> // YYYY-MM-DD
  hosts: Record<string, number> // engellenen alan adı → sayı
  sites: Record<string, number> // ziyaret edilen site → orada engellenen
  types: Record<string, number> // istek türü → sayı
}

// İstek türüne göre ortalama boyut (bayt). HTTP Archive ortalamalarına yakın, yuvarlanmış değerler.
const AVERAGE: Record<string, number> = {
  script: 28_000,
  image: 12_000,
  subFrame: 60_000,
  stylesheet: 15_000,
  media: 250_000,
  font: 30_000,
  xhr: 3_000,
  ping: 500,
  webSocket: 1_000,
}

const file = () => path.join(app.getPath('userData'), 'istatistik.json')
let stats: Stats | null = null
let timer: NodeJS.Timeout | null = null

const empty = (): Stats => ({ since: Date.now(), blocked: 0, bytesSaved: 0, pages: 0, memoryFreed: 0, tabsSlept: 0, daily: {}, hosts: {}, sites: {}, types: {} })

function get(): Stats {
  if (stats) return stats
  stats = empty()
  try {
    const { days, ...saved } = JSON.parse(fs.readFileSync(file(), 'utf8'))
    stats = { ...stats, ...saved }
    // 0.2.2 ve öncesi: günde sadece sayı tutuluyordu; veri, toplamdaki paya göre dağıtılır
    if (days && !saved.daily) {
      const each = stats!.blocked ? stats!.bytesSaved / stats!.blocked : 0
      for (const [day, n] of Object.entries(days as Record<string, number>)) stats!.daily[day] = { n, b: Math.round(n * each), p: 0 }
    }
  } catch {}
  return stats!
}

function save() {
  timer ??= setTimeout(write, 3000)
}

const top = (map: Record<string, number>, limit: number) => Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, limit)

function write() {
  if (timer) clearTimeout(timer)
  timer = null
  const s = get()
  // Listeler büyümesin
  s.hosts = Object.fromEntries(top(s.hosts, 300))
  s.sites = Object.fromEntries(top(s.sites, 300))
  s.daily = Object.fromEntries(Object.entries(s.daily).sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-730))
  writeAtomic(file(), JSON.stringify(s))
}

// Çıkarken bekleyen kayıt varsa hemen yaz.
export function flushStats() {
  if (timer) write()
}

const dayKey = (d: Date) => d.toLocaleDateString('sv-SE') // YYYY-MM-DD, yerel saatle
const short = (host: string) => host.replace(/^www\./, '')

// site: isteğin yapıldığı sayfanın alan adı. Gizli ve Tor pencerelerinde boş gelir;
// o zaman sadece sayı tutulur, hiçbir adres diske yazılmaz.
export function recordBlocked(type: string, url: string, site: string, firstOnPage: boolean) {
  const s = get()
  const size = AVERAGE[type] ?? 4_000
  const day = (s.daily[dayKey(new Date())] ??= { n: 0, b: 0, p: 0 })
  s.blocked++
  s.bytesSaved += size
  day.n++
  day.b += size
  if (firstOnPage) {
    s.pages++
    day.p++
  }
  s.types[type] = (s.types[type] ?? 0) + 1
  if (site) {
    s.sites[short(site)] = (s.sites[short(site)] ?? 0) + 1
    try {
      const host = short(new URL(url).hostname)
      s.hosts[host] = (s.hosts[host] ?? 0) + 1
    } catch {}
  }
  save()
}

export function recordFreed(bytes: number) {
  const s = get()
  s.memoryFreed += bytes
  s.tabsSlept++
  save()
}

export function resetStats() {
  stats = empty()
  write()
}

export function summary() {
  const s = get()
  // İlk kayıttan bugüne her gün; boş günler sıfır (en az 30 gün)
  const first = Object.keys(s.daily).sort()[0]
  const days: (Day & { day: string })[] = []
  const d = new Date()
  d.setHours(12, 0, 0, 0) // yaz saati geçişinde gün atlamasın
  for (let i = 0; i < 730; i++) {
    const day = dayKey(d)
    if (i >= 30 && (!first || day < first)) break
    days.unshift({ day, ...(s.daily[day] ?? { n: 0, b: 0, p: 0 }) })
    d.setDate(d.getDate() - 1)
  }
  const list = (map: Record<string, number>, limit: number) => top(map, limit).map(([name, count]) => ({ name, count }))
  return { since: s.since, memoryFreed: s.memoryFreed, tabsSlept: s.tabsSlept, days, hosts: list(s.hosts, 8), sites: list(s.sites, 8), types: list(s.types, 8) }
}
