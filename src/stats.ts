// Tarayıcının arka planda yaptığı işin özeti: yeni sekme sayfasında gösterilir.
// Engellenen istekler gerçekten sayılır; kurtarılan veri, istek türüne göre ortalama boyutla tahmin edilir
// (engellenen bir dosya hiç indirilmediği için gerçek boyutu bilinemez).

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

interface Stats {
  since: number
  blocked: number
  bytesSaved: number
  memoryFreed: number // uyutulan sekmelerin boşalttığı bellek (bayt)
  tabsSlept: number
  days: Record<string, number> // YYYY-MM-DD → engellenen
  hosts: Record<string, number> // engellenen alan adı → sayı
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

function get(): Stats {
  if (stats) return stats
  const empty: Stats = { since: Date.now(), blocked: 0, bytesSaved: 0, memoryFreed: 0, tabsSlept: 0, days: {}, hosts: {} }
  try {
    stats = { ...empty, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }
  } catch {
    stats = empty
  }
  return stats!
}

function save() {
  if (timer) return
  timer = setTimeout(write, 3000)
}

function write() {
  if (timer) clearTimeout(timer)
  timer = null
  const s = get()
  // Alan adı listesi büyümesin: en çok engellenen 300'ü tut.
  const top = Object.entries(s.hosts).sort((a, b) => b[1] - a[1]).slice(0, 300)
  s.hosts = Object.fromEntries(top)
  writeAtomic(file(), JSON.stringify(s))
}

// Çıkarken bekleyen kayıt varsa hemen yaz.
export function flushStats() {
  if (timer) write()
}

const today = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD, yerel saatle

export function recordBlocked(type: string, url: string) {
  const s = get()
  s.blocked++
  s.bytesSaved += AVERAGE[type] ?? 4_000
  s.days[today()] = (s.days[today()] ?? 0) + 1
  try {
    const host = new URL(url).hostname.split('.').slice(-2).join('.')
    s.hosts[host] = (s.hosts[host] ?? 0) + 1
  } catch {}
  save()
}

export function recordFreed(bytes: number) {
  const s = get()
  s.memoryFreed += bytes
  s.tabsSlept++
  save()
}

// Yeni sekme sayfası için özet.
export function summary() {
  const s = get()
  const days: { day: string; count: number }[] = []
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000).toLocaleDateString('sv-SE')
    days.push({ day: d, count: s.days[d] ?? 0 })
  }
  return {
    since: s.since,
    blocked: s.blocked,
    blockedToday: s.days[today()] ?? 0,
    bytesSaved: s.bytesSaved,
    memoryFreed: s.memoryFreed,
    tabsSlept: s.tabsSlept,
    days,
    topHosts: Object.entries(s.hosts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([host, count]) => ({ host, count })),
  }
}
