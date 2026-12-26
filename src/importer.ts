// Başka tarayıcılardan aktarma: yer imleri ve geçmiş doğrudan profil klasöründen okunur.
// Şifreler tarayıcının kendi "şifreleri dışa aktar" CSV dosyasından alınır (passwords.ts).

import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addBookmarks } from './bookmarks'
import { importHistory } from './history'

export interface BrowserProfile {
  name: string // ör. "Chrome"
  dir: string // profil klasörü (Default)
}

// Chromium tabanlı tarayıcıların varsayılan profil klasörleri
function candidates(): BrowserProfile[] {
  const home = os.homedir()
  if (process.platform === 'darwin') {
    const base = path.join(home, 'Library', 'Application Support')
    return [
      { name: 'Chrome', dir: path.join(base, 'Google', 'Chrome', 'Default') },
      { name: 'Brave', dir: path.join(base, 'BraveSoftware', 'Brave-Browser', 'Default') },
      { name: 'Edge', dir: path.join(base, 'Microsoft Edge', 'Default') },
      { name: 'Arc', dir: path.join(base, 'Arc', 'User Data', 'Default') },
    ]
  }
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')
    return [
      { name: 'Chrome', dir: path.join(base, 'Google', 'Chrome', 'User Data', 'Default') },
      { name: 'Brave', dir: path.join(base, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default') },
      { name: 'Edge', dir: path.join(base, 'Microsoft', 'Edge', 'User Data', 'Default') },
    ]
  }
  const base = path.join(home, '.config')
  return [
    { name: 'Chrome', dir: path.join(base, 'google-chrome', 'Default') },
    { name: 'Chromium', dir: path.join(base, 'chromium', 'Default') },
    { name: 'Brave', dir: path.join(base, 'BraveSoftware', 'Brave-Browser', 'Default') },
    { name: 'Edge', dir: path.join(base, 'microsoft-edge', 'Default') },
  ]
}

export function findBrowsers(): BrowserProfile[] {
  return candidates().filter((p) => fs.existsSync(path.join(p.dir, 'Bookmarks')) || fs.existsSync(path.join(p.dir, 'History')))
}

interface ChromeNode {
  type: 'url' | 'folder'
  name: string
  url?: string
  children?: ChromeNode[]
}

function readBookmarks(dir: string) {
  const out: { url: string; title: string; folder: string }[] = []
  const walk = (node: ChromeNode, folder: string) => {
    if (node.type === 'url' && node.url) out.push({ url: node.url, title: node.name, folder })
    const inner = node.type === 'folder' ? (folder ? `${folder} / ${node.name}` : node.name) : folder
    for (const child of node.children ?? []) walk(child, inner)
  }
  try {
    const roots = JSON.parse(fs.readFileSync(path.join(dir, 'Bookmarks'), 'utf8')).roots
    for (const key of ['bookmark_bar', 'other', 'synced']) if (roots[key]) for (const c of roots[key].children ?? []) walk(c, '')
  } catch {}
  return out
}

// Chrome açıkken History kilitlidir; kopyasını okuruz.
function readHistory(dir: string, limit = 5000) {
  const src = path.join(dir, 'History')
  if (!fs.existsSync(src)) return []
  const copy = path.join(app.getPath('temp'), `light-history-${Date.now()}.sqlite`)
  try {
    fs.copyFileSync(src, copy)
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(copy, { readOnly: true })
    const rows = db
      .prepare('SELECT url, title, visit_count, CAST(last_visit_time / 1000 AS INTEGER) AS ms FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT ?')
      .all(limit) as { url: string; title: string; visit_count: number; ms: number }[]
    db.close()
    // Chrome zamanı: 1601'den beri mikrosaniye (sorguda milisaniyeye çevrildi)
    return rows.map((r) => ({
      url: r.url,
      title: r.title ?? '',
      visits: Math.max(1, r.visit_count),
      last: Number(r.ms) - 11644473600000,
    }))
  } catch {
    return []
  } finally {
    fs.rmSync(copy, { force: true })
  }
}

export function importFrom(profile: BrowserProfile) {
  const bookmarks = addBookmarks(readBookmarks(profile.dir))
  const history = importHistory(readHistory(profile.dir))
  return { bookmarks, history }
}
