// Geçmiş: sadece komut panelindeki öneriler için. Gizli pencereler kaydedilmez.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

interface Entry {
  url: string
  title: string
  visits: number
  last: number
  icon?: string
}

const MAX = 3000
const file = () => path.join(app.getPath('userData'), 'gecmis.json')
let entries: Map<string, Entry> | null = null
let saveTimer: NodeJS.Timeout | null = null

function all(): Map<string, Entry> {
  if (entries) return entries
  entries = new Map()
  try {
    for (const e of JSON.parse(fs.readFileSync(file(), 'utf8')) as Entry[]) entries.set(e.url, e)
  } catch {}
  return entries
}

function save() {
  if (saveTimer) return
  saveTimer = setTimeout(write, 2000)
}

function write() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  let list = [...all().values()].sort((a, b) => b.last - a.last)
  if (list.length > MAX) {
    list = list.slice(0, MAX)
    entries = new Map(list.map((e) => [e.url, e]))
  }
  writeAtomic(file(), JSON.stringify(list))
}

// Çıkarken bekleyen kayıt varsa hemen yaz.
export function flushHistory() {
  if (saveTimer) write()
}

const skip = (url: string) => !/^https?:/.test(url)

export function recordVisit(url: string, title: string) {
  if (skip(url)) return
  const e = all().get(url)
  if (e) {
    e.visits++
    e.last = Date.now()
    if (title) e.title = title
  } else all().set(url, { url, title, visits: 1, last: Date.now() })
  save()
}

export function recordTitle(url: string, title: string) {
  const e = all().get(url)
  if (e && title && e.title !== title) {
    e.title = title
    save()
  }
}

export function recordIcon(url: string, icon: string) {
  const e = all().get(url)
  if (e && icon.length < 6000 && e.icon !== icon) {
    e.icon = icon
    save()
  }
}

// Yeni sekme için: en çok girilen siteler (alan adı başına bir tane).
export function topSites(limit = 8, hidden: string[] = []) {
  const skipped = new Set(hidden)
  const sites = new Map<string, { url: string; title: string; icon?: string; score: number; best: number }>()
  const now = Date.now()
  for (const e of all().values()) {
    let origin: string
    try {
      origin = new URL(e.url).origin
    } catch {
      continue
    }
    if (skipped.has(origin)) continue
    const days = (now - e.last) / 86_400_000
    const score = e.visits * Math.max(0.2, 1 - days / 60) // eski ziyaretler daha az sayılır
    const site = sites.get(origin) ?? { url: origin + '/', title: '', score: 0, best: -1 }
    site.score += score
    if (e.visits > site.best) {
      site.best = e.visits
      site.title = e.title
    }
    if (!site.icon && e.icon) site.icon = e.icon
    sites.set(origin, site)
  }
  return [...sites.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ url, title, icon }) => ({ url, title, icon: icon ?? null }))
}

// "loc" → localhost:3000/... gibi. Adresin başı eşleşmesi en değerli, sonra başlık.
export function suggest(text: string, limit = 6) {
  const q = text.trim().toLocaleLowerCase('tr')
  if (!q) return []
  const now = Date.now()
  const scored: { e: Entry; score: number }[] = []
  for (const e of all().values()) {
    const bare = e.url.replace(/^https?:\/\/(www\.)?/, '').toLowerCase()
    const title = e.title.toLocaleLowerCase('tr')
    let score = 0
    if (bare.startsWith(q)) score = 100
    else if (bare.includes(q)) score = 40
    else if (title.includes(q)) score = 30
    else continue
    const days = (now - e.last) / 86_400_000
    score += Math.min(e.visits, 30) * 2 - Math.min(days, 30)
    if (bare.split('/').filter(Boolean).length <= 1) score += 10 // ana sayfalar öne
    scored.push({ e, score })
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ e }) => ({ url: e.url, title: e.title }))
}

// Başka tarayıcıdan gelen geçmiş: ziyaret sayıları birleştirilir. Eklenen yeni adres sayısını döner.
export function importHistory(list: { url: string; title: string; visits: number; last: number }[]) {
  let added = 0
  for (const item of list) {
    if (skip(item.url)) continue
    const e = all().get(item.url)
    if (e) {
      e.visits += item.visits
      e.last = Math.max(e.last, item.last)
      if (!e.title) e.title = item.title
    } else {
      all().set(item.url, { url: item.url, title: item.title, visits: item.visits, last: item.last })
      added++
    }
  }
  save()
  return added
}
