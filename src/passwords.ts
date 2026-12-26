// Şifre kasası: kayıtlar sistem anahtarlığıyla (macOS Anahtar Zinciri, Windows DPAPI,
// Linux Secret Service) şifrelenip tek dosyada tutulur. Şifreler arayüze ve sayfalara
// sadece gerektiği an, doğru siteye gider.

import { app, clipboard, safeStorage, systemPreferences } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export interface Login {
  id: string
  origin: string // https://github.com
  username: string
  password: string
  created: number
  used: number
}

const file = () => path.join(app.getPath('userData'), 'sifreler.bin')
let vault: Login[] | null = null
let unreadable = false // kasa var ama açılamadı (ör. Anahtar Zinciri izni reddedildi)

// Linux'ta anahtarlık yoksa Electron şifreyi düz metne yakın saklar; o durumda kasa kapalı.
export function vaultAvailable() {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false
  all() // kasa açılamıyorsa üzerine yazmamak için kapalı say
  return !unreadable
}

function all(): Login[] {
  if (vault) return vault
  vault = []
  try {
    if (fs.existsSync(file())) vault = JSON.parse(safeStorage.decryptString(fs.readFileSync(file())))
  } catch (err) {
    unreadable = true
    console.error('Şifre kasası açılamadı:', err)
  }
  return vault!
}

function save() {
  if (!vaultAvailable()) return
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  const tmp = file() + '.tmp'
  fs.writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(all())))
  fs.renameSync(tmp, file())
}

export function originOf(url: string) {
  try {
    const u = new URL(url)
    return /^https?:$/.test(u.protocol) ? u.origin : ''
  } catch {
    return ''
  }
}

// Sayfaya sadece kullanıcı adları gider; şifre, kullanıcı bir hesap seçince gönderilir.
export function accountsFor(origin: string) {
  return all()
    .filter((l) => l.origin === origin)
    .sort((a, b) => b.used - a.used)
    .map((l) => ({ id: l.id, username: l.username }))
}

// Doldurma: kayıt sadece kendi sitesine verilir.
export function credentialFor(id: string, origin: string) {
  const l = all().find((x) => x.id === id)
  if (!l || l.origin !== origin) return null
  l.used = Date.now()
  save()
  return { username: l.username, password: l.password }
}

// Formdan gelen giriş: yeni mi, değişmiş mi, aynı mı?
export function compare(origin: string, username: string, password: string): 'new' | 'changed' | 'same' {
  const l = all().find((x) => x.origin === origin && x.username === username)
  if (!l) return 'new'
  return l.password === password ? 'same' : 'changed'
}

export function saveLogin(origin: string, username: string, password: string) {
  const l = all().find((x) => x.origin === origin && x.username === username)
  if (l) {
    l.password = password
    l.used = Date.now()
  } else all().push({ id: crypto.randomUUID(), origin, username, password, created: Date.now(), used: Date.now() })
  save()
}

export function removeLogin(id: string) {
  vault = all().filter((l) => l.id !== id)
  save()
}

// Panel: şifreler hariç liste
export function listLogins() {
  return all()
    .map(({ id, origin, username }) => ({ id, host: origin.replace(/^https?:\/\//, ''), username }))
    .sort((a, b) => a.host.localeCompare(b.host))
}

// Şifreyi göstermeden / kopyalamadan önce Mac'te Touch ID sorulur.
async function confirmUser(reason: string) {
  if (process.platform === 'darwin' && systemPreferences.canPromptTouchID()) {
    try {
      await systemPreferences.promptTouchID(reason)
      return true
    } catch {
      return false
    }
  }
  return true
}

export async function revealPassword(id: string) {
  const l = all().find((x) => x.id === id)
  if (!l || !(await confirmUser('kayıtlı şifreyi göstermek'))) return null
  return l.password
}

let clearTimer: NodeJS.Timeout | null = null
export async function copyPassword(id: string) {
  const l = all().find((x) => x.id === id)
  if (!l || !(await confirmUser('kayıtlı şifreyi kopyalamak'))) return false
  await clipboard.writeText(l.password)
  // 30 sn sonra pano hâlâ şifreyi tutuyorsa temizle
  if (clearTimer) clearTimeout(clearTimer)
  clearTimer = setTimeout(async () => {
    if ((await clipboard.readText()) === l.password) await clipboard.clear()
  }, 30_000)
  return true
}

// CSV (Chrome / Edge / Brave dışa aktarma biçimi): name,url,username,password,note
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some(Boolean))
}

export function importCsv(filePath: string) {
  const rows = parseCsv(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? []
  const col = (name: string) => head.indexOf(name)
  const [u, n, p] = [col('url'), col('username'), col('password')]
  if (u < 0 || p < 0) throw new Error('Bu dosya bir şifre dışa aktarma dosyası değil')
  let added = 0
  for (const r of rows) {
    const origin = originOf(r[u] ?? '')
    if (!origin || !r[p]) continue
    if (compare(origin, r[n] ?? '', r[p]) !== 'same') {
      saveLogin(origin, r[n] ?? '', r[p])
      added++
    }
  }
  return added
}

export function exportCsv(filePath: string) {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  const lines = ['name,url,username,password,note', ...all().map((l) => [l.origin.replace(/^https?:\/\//, ''), l.origin, l.username, l.password, ''].map(q).join(','))]
  fs.writeFileSync(filePath, lines.join('\n') + '\n', { mode: 0o600 })
}
