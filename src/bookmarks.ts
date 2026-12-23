// Yer imleri: düz bir liste (Chrome'dan gelenlerin klasör adı "folder" alanında durur).

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export interface Bookmark {
  url: string
  title: string
  folder: string
  added: number
}

const file = () => path.join(app.getPath('userData'), 'yer-imleri.json')
let list: Bookmark[] | null = null

function all(): Bookmark[] {
  if (list) return list
  try {
    list = JSON.parse(fs.readFileSync(file(), 'utf8'))
  } catch {
    list = []
  }
  return list!
}

function save() {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), JSON.stringify(all(), null, 1))
}

export const isBookmarked = (url: string) => all().some((b) => b.url === url)

// ⌘D: varsa kaldırır, yoksa ekler. Yeni durumu döner.
export function toggleBookmark(url: string, title: string): boolean {
  if (!/^https?:|^file:/.test(url)) return false
  const i = all().findIndex((b) => b.url === url)
  if (i >= 0) all().splice(i, 1)
  else all().unshift({ url, title: title || url, folder: '', added: Date.now() })
  save()
  return i < 0
}

export function removeBookmark(url: string) {
  list = all().filter((b) => b.url !== url)
  save()
}

// Komut paneli: boşsa son eklenenler, yazılınca başlık / adres / klasörde arar.
export function searchBookmarks(text: string, limit = 8) {
  const needle = text.trim().toLocaleLowerCase('tr')
  const found = needle
    ? all().filter((b) => (b.title + ' ' + b.url + ' ' + b.folder).toLocaleLowerCase('tr').includes(needle))
    : all()
  return found.slice(0, limit).map(({ url, title, folder }) => ({ url, title, folder }))
}

// Aktarma: aynı adres iki kez eklenmez. Eklenen sayıyı döner.
export function addBookmarks(items: Omit<Bookmark, 'added'>[]) {
  const seen = new Set(all().map((b) => b.url))
  let added = 0
  for (const item of items) {
    if (seen.has(item.url) || !/^https?:/.test(item.url)) continue
    seen.add(item.url)
    all().push({ ...item, added: Date.now() })
    added++
  }
  if (added) save()
  return added
}
