// Chrome eklentileri: Chrome Web Store'dan kurulum ve chrome.* API desteği.
// Sadece normal oturumda çalışır; gizli pencerede eklenti yok (Chrome'un varsayılanı gibi).

import { BrowserWindow, dialog, Session, WebContents } from 'electron'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { installChromeWebStore, uninstallExtension } from 'electron-chrome-web-store'
import type { TabHooks, Win } from './tabs'

export const WEB_STORE = 'https://chromewebstore.google.com/'

export interface WindowAccess {
  all(): Win[]
  focused(): Win | undefined
  create(url?: string): Win
}

export async function setupExtensions(ses: Session, windows: WindowAccess): Promise<TabHooks> {
  const fromBrowserWindow = (bw: Electron.BaseWindow) => windows.all().find((w) => w.window === bw)

  const extensions = new ElectronChromeExtensions({
    session: ses,
    async createTab(details) {
      const win = windows.all().find((w) => w.window.id === details.windowId) ?? windows.focused() ?? windows.create()
      const wc = win.createTab(details.url, { active: details.active !== false })!
      return [wc, win.window]
    },
    selectTab(wc, bw) {
      fromBrowserWindow(bw)?.selectContents(wc)
    },
    removeTab(wc, bw) {
      fromBrowserWindow(bw)?.closeContents(wc)
    },
    async createWindow(details) {
      const url = Array.isArray(details.url) ? details.url[0] : details.url
      return windows.create(url).window
    },
    removeWindow(bw) {
      if (!bw.isDestroyed()) bw.close()
    },
  })

  // Eklenti simgelerinin araç çubuğunda görünmesi için.
  ElectronChromeExtensions.handleCRXProtocol(ses)

  await installChromeWebStore({
    session: ses,
    async beforeInstall(details) {
      const win = details.browserWindow
      if (!win || win.isDestroyed()) return { action: 'deny' }
      const perms = details.manifest.permissions?.join(', ')
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        message: `"${details.localizedName}" eklensin mi?`,
        detail: perms ? `İzinler: ${perms}` : undefined,
        icon: details.icon,
        buttons: ['İptal', 'Eklentiyi ekle'],
        defaultId: 1,
        cancelId: 0,
      })
      return { action: response === 1 ? 'allow' : 'deny' }
    },
  })

  // MV3 eklentilerin arka plan servislerini başlat.
  await Promise.all(
    ses.extensions.getAllExtensions().map((ext) => {
      const bg = ext.manifest?.background
      if (ext.manifest?.manifest_version === 3 && bg?.service_worker) {
        return ses.serviceWorkers.startWorkerForScope(ext.url).catch((err) => console.error(err))
      }
    }),
  )

  return {
    created: (wc: WebContents, win: BrowserWindow) => extensions.addTab(wc, win),
    selected: (wc: WebContents) => extensions.selectTab(wc),
    contextMenuItems: (wc, params) => extensions.getContextMenuItems(wc, params),
  }
}

export function installedExtensions(ses: Session) {
  return ses.extensions
    .getAllExtensions()
    .map((ext) => ({ id: ext.id, name: ext.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function removeExtension(ses: Session, id: string, name: string) {
  const win = BrowserWindow.getFocusedWindow()
  const opts = {
    type: 'question' as const,
    message: `"${name}" kaldırılsın mı?`,
    buttons: ['İptal', 'Kaldır'],
    defaultId: 0,
    cancelId: 0,
  }
  const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  if (response === 1) await uninstallExtension(id, { session: ses })
}
