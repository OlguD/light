// Sekme önizleme kartı. Sayfaların üstünde görünebilmesi için kendi küçük görünümü vardır;
// ilk kullanımda açılır, bir dakika kullanılmazsa kapanıp belleği geri verir.

import { BrowserWindow, WebContentsView } from 'electron'
import path from 'node:path'

interface Card {
  title: string
  site: string
  note: string
  image: string
}

const WIDTH = 280
const PAD = 16 // gölge payı
const PAGE = path.join(__dirname, '..', 'ui', 'tabcard.html')

export class TabCard {
  private view: WebContentsView | null = null
  private ready: Promise<unknown> = Promise.resolve()
  private run = 0
  private idle: NodeJS.Timeout | undefined

  constructor(private window: BrowserWindow) {}

  begin() {
    clearTimeout(this.idle)
    this.open()
    return ++this.run
  }

  current(run: number) {
    return run === this.run && !!this.view
  }

  private open() {
    if (this.view) return
    // Kart yüklenirken klavye odağını çalmamalı
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, focusOnNavigation: false } })
    this.view = view
    view.setBackgroundColor('#00000000')
    view.setBounds({ x: 0, y: 0, width: WIDTH + PAD * 2, height: 300 })
    view.setVisible(false)
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.contentView.addChildView(view)
    this.ready = view.webContents.loadFile(PAGE).catch(() => {})
  }

  // Yeni açılan sayfa kartın üstüne binmesin
  raise() {
    if (this.view) this.window.contentView.addChildView(this.view)
  }

  async show(anchor: Rect, layout: 'top' | 'side', card: Card) {
    const run = this.run
    const view = this.view
    if (!view) return
    await this.ready
    if (!this.current(run)) return
    const height = await view.webContents.executeJavaScript(`draw(${JSON.stringify(card)})`).catch(() => 0)
    if (!this.current(run) || !height || this.window.isDestroyed()) return
    const [w, h] = this.window.getContentSize()
    const width = WIDTH + PAD * 2
    const full = Math.ceil(height) + PAD * 2
    const clamp = (v: number, max: number) => Math.round(Math.max(0, Math.min(v, max)))
    const side = layout === 'side'
    const x = side ? anchor.x + anchor.width + 10 - PAD : anchor.x + anchor.width / 2 - width / 2
    const y = side ? anchor.y - PAD : anchor.y + anchor.height + 8 - PAD
    view.setBounds({ x: clamp(x, w - width), y: clamp(y, h - full), width, height: full })
    view.setVisible(true)
  }

  hide() {
    this.run++
    if (!this.view) return
    this.view.setVisible(false)
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.destroy(), 60_000)
  }

  destroy() {
    clearTimeout(this.idle)
    this.run++
    const view = this.view
    this.view = null
    if (!view) return
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
}
