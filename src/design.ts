// Tasarım araçları: İncele (font, renk, CSS, ölçü), renk damlalığı için sayfa görüntüsü
// ve sayfanın renk/yazı tipi/görsel özeti. Sayfaya eklenen kodlar ui/design-*.js dosyalarında.

import { clipboard, WebContents } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const WORLD = 1005
const ui = (name: string) => fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8')

// Sayfaya eklenen kod panoya doğrudan yazamaz; ana sürece konsol üzerinden mesaj atar.
// Sayfanın kendi kodu bu mesajı taklit edemesin diye her açılışta rastgele bir anahtar kullanılır.
const KEY = '__light_copy_' + crypto.randomBytes(12).toString('hex') + '__'
let inspectCode: string | null = null
let summaryCode: string | null = null

export function listenForCopies(wc: WebContents, toast: (text: string) => void) {
  wc.on('console-message', (...args: unknown[]) => {
    // Electron 45: (event) içinde message; eski imza: (event, level, message)
    const e = args[0] as { message?: string }
    const message = typeof e?.message === 'string' ? e.message : String(args[2] ?? '')
    if (!message.startsWith(KEY)) return
    try {
      const { text, label } = JSON.parse(message.slice(KEY.length)) as { text: string; label: string }
      clipboard.writeText(text)
      toast(`${label} kopyalandı`)
    } catch {}
  })
}

export async function toggleInspect(wc: WebContents) {
  inspectCode ??= ui('design-inspect.js').replace('__NONCE__', KEY)
  await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: inspectCode }])
  wc.focus()
}

export interface PageSummary {
  url: string
  host: string
  colors: { hex: string; kinds: string[] }[]
  fonts: { family: string; stack: string; weights: number[]; sizes: number[]; web: boolean }[]
  images: { src: string; w: number; h: number; kind: string }[]
}

export async function pageSummary(wc: WebContents): Promise<PageSummary | null> {
  summaryCode ??= ui('design-summary.js')
  try {
    return (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: summaryCode }])) as PageSummary
  } catch {
    return null
  }
}
