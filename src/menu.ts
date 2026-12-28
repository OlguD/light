// Uygulama menüsü ve klavye kısayolları.

import { app, Menu, MenuItemConstructorOptions, Session } from 'electron'
import { installedExtensions, removeExtension, WEB_STORE } from './extensions'
import type { Win } from './tabs'

export interface MenuActions {
  focused(): Win | undefined
  newWindow(incognito: boolean): void
  newTorWindow(): void
  newTab(url?: string): void
  tool(name: ToolName, arg?: string | number): void
  normalSession: Session
}

export function buildMenu(a: MenuActions) {
  const isMac = process.platform === 'darwin'
  const onWin = (fn: (w: Win) => void) => () => {
    const w = a.focused()
    if (w) fn(w)
  }

  const tabNumbers: MenuItemConstructorOptions[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    label: `Sekme ${n}`,
    accelerator: `CmdOrCtrl+${n}`,
    click: onWin((w) => w.selectIndex(n - 1)),
  }))

  const extensionItems: MenuItemConstructorOptions[] = installedExtensions(a.normalSession).map((ext) => ({
    label: ext.name,
    submenu: [{ label: 'Kaldır', click: () => removeExtension(a.normalSession, ext.id, ext.name) }],
  }))

  const settings: MenuItemConstructorOptions = { label: 'Ayarlar…', accelerator: 'CmdOrCtrl+,', click: onWin((w) => w.command({ type: 'settings' })) }
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { label: 'Light Hakkında', role: 'about' },
      { type: 'separator' },
      settings,
      { type: 'separator' },
      { label: 'Servisler', role: 'services' },
      { type: 'separator' },
      { label: "Light'ı Gizle", role: 'hide' },
      { label: 'Diğerlerini Gizle', role: 'hideOthers' },
      { label: 'Tümünü Göster', role: 'unhide' },
      { type: 'separator' },
      { label: "Light'tan Çık", role: 'quit' },
    ],
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [appMenu] : []),
    {
      label: 'Dosya',
      submenu: [
        { label: 'Yeni Sekme', accelerator: 'CmdOrCtrl+T', click: () => a.newTab() },
        { label: 'Yeni Pencere', accelerator: 'CmdOrCtrl+N', click: () => a.newWindow(false) },
        { label: 'Yeni Gizli Pencere', accelerator: 'CmdOrCtrl+Shift+N', click: () => a.newWindow(true) },
        { label: 'Yeni Tor Penceresi', accelerator: 'CmdOrCtrl+Alt+Shift+N', click: () => a.newTorWindow() },
        { type: 'separator' },
        { label: 'Kapatılan Sekmeyi Geri Aç', accelerator: 'CmdOrCtrl+Shift+T', click: () => a.tool('reopen') },
        { label: 'Yer İmi Ekle / Çıkar', accelerator: 'CmdOrCtrl+D', click: () => a.tool('bookmark') },
        { label: 'Yazdır…', accelerator: 'CmdOrCtrl+P', click: () => a.tool('print') },
        { label: 'Sekmeyi Kapat', accelerator: 'CmdOrCtrl+W', click: onWin((w) => w.closeActive()) },
        { label: 'Pencereyi Kapat', accelerator: 'CmdOrCtrl+Shift+W', click: onWin((w) => w.window.close()) },
        ...(isMac ? [] : [{ type: 'separator' as const }, settings, { label: 'Çıkış', role: 'quit' as const }]),
      ],
    },
    { label: 'Düzen', role: 'editMenu' },
    {
      label: 'Görünüm',
      submenu: [
        { label: 'Ara / Adres', accelerator: 'CmdOrCtrl+L', click: onWin((w) => w.command({ type: 'palette', text: w.activeContents?.getURL() ?? '', newTab: false })) },
        { label: 'Komut Paneli', accelerator: 'CmdOrCtrl+K', click: onWin((w) => w.command({ type: 'palette', text: '', newTab: false })) },
        { label: 'Araçlar', accelerator: 'CmdOrCtrl+E', click: onWin((w) => w.command({ type: 'tools' })) },
        { label: 'Sayfada Bul', accelerator: 'CmdOrCtrl+F', click: onWin((w) => w.command({ type: 'find' })) },
        { type: 'separator' },
        { label: 'Yenile', accelerator: 'CmdOrCtrl+R', click: onWin((w) => w.activeContents?.reload()) },
        { label: 'Önbelleksiz Yenile', accelerator: 'CmdOrCtrl+Shift+R', click: onWin((w) => w.activeContents?.reloadIgnoringCache()) },
        { type: 'separator' },
        { label: 'Yakınlaştır', accelerator: 'CmdOrCtrl+=', click: onWin((w) => w.zoom(0.5)) },
        // Türkçe klavyede + ayrı tuştur; ikinci kısayol görünmeden çalışır
        { label: 'Yakınlaştır (+)', accelerator: 'CmdOrCtrl+Plus', visible: false, acceleratorWorksWhenHidden: true, click: onWin((w) => w.zoom(0.5)) },
        { label: 'Uzaklaştır', accelerator: 'CmdOrCtrl+-', click: onWin((w) => w.zoom(-0.5)) },
        { label: 'Gerçek Boyut', accelerator: 'CmdOrCtrl+0', click: onWin((w) => w.zoom(0)) },
        { type: 'separator' },
        { label: 'Sekmeler Üstte / Yanda', accelerator: 'CmdOrCtrl+Shift+L', click: () => a.tool('layout') },
        { label: 'Tam Ekran', role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Araçlar',
      submenu: [
        { label: 'Bölünmüş Ekran', accelerator: 'CmdOrCtrl+\\', click: () => a.tool('split') },
        { label: 'Telefon Önizleme', accelerator: 'CmdOrCtrl+Shift+M', click: () => a.tool('device', 'phone') },
        { label: 'Tablet Önizleme', click: () => a.tool('device', 'tablet') },
        { type: 'separator' },
        { label: 'VPN', accelerator: 'CmdOrCtrl+Alt+V', click: onWin((w) => w.command({ type: 'vpn' })) },
        { label: 'Şifreler', accelerator: 'CmdOrCtrl+Alt+P', click: onWin((w) => w.command({ type: 'passwords' })) },
        { label: 'İndirilenler', accelerator: 'CmdOrCtrl+Alt+L', click: onWin((w) => w.command({ type: 'downloads' })) },
        { label: 'Başka Tarayıcıdan Aktar…', click: onWin((w) => w.command({ type: 'import' })) },
        { type: 'separator' },
        { label: 'Öğeyi İncele', accelerator: 'CmdOrCtrl+Shift+C', click: () => a.tool('inspect') },
        { label: 'Renk Al', accelerator: 'CmdOrCtrl+Alt+C', click: onWin((w) => w.command({ type: 'picker' })) },
        { label: 'Renkler ve Yazı Tipleri', click: onWin((w) => w.command({ type: 'design' })) },
        { label: 'Dönüştürücü', accelerator: 'CmdOrCtrl+Alt+D', click: onWin((w) => w.command({ type: 'convert' })) },
        { label: 'Depolama (Çerezler ve Storage)', click: onWin((w) => w.command({ type: 'storage' })) },
        { label: 'Sayfa Bilgisi', click: onWin((w) => w.command({ type: 'info' })) },
        { type: 'separator' },
        { label: 'Ekran Görüntüsü', accelerator: 'CmdOrCtrl+Shift+S', click: () => a.tool('shot-visible') },
        { label: 'Tam Sayfa Ekran Görüntüsü', accelerator: 'CmdOrCtrl+Alt+Shift+S', click: () => a.tool('shot-full') },
        { type: 'separator' },
        { label: 'Ortam 1', accelerator: 'CmdOrCtrl+Alt+1', click: () => a.tool('env', 0) },
        { label: 'Ortam 2', accelerator: 'CmdOrCtrl+Alt+2', click: () => a.tool('env', 1) },
        { label: 'Ortam 3', accelerator: 'CmdOrCtrl+Alt+3', click: () => a.tool('env', 2) },
        { type: 'separator' },
        { label: 'Site Verisini Temizle', accelerator: 'CmdOrCtrl+Shift+Backspace', click: () => a.tool('clear-site') },
        { label: 'Geliştirici Araçları', accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: () => a.tool('devtools') },
      ],
    },
    {
      label: 'Git',
      submenu: [
        { label: 'Geri', accelerator: 'CmdOrCtrl+[', click: onWin((w) => w.activeContents?.navigationHistory.goBack()) },
        { label: 'İleri', accelerator: 'CmdOrCtrl+]', click: onWin((w) => w.activeContents?.navigationHistory.goForward()) },
        { type: 'separator' },
        { label: 'Sonraki Sekme', accelerator: 'Ctrl+Tab', click: onWin((w) => w.selectRelative(1)) },
        { label: 'Önceki Sekme', accelerator: 'Ctrl+Shift+Tab', click: onWin((w) => w.selectRelative(-1)) },
        ...tabNumbers,
        { label: 'Son Sekme', accelerator: 'CmdOrCtrl+9', click: onWin((w) => w.selectIndex(-1)) },
      ],
    },
    {
      label: 'Eklentiler',
      submenu: [
        { label: 'Chrome Web Store', click: () => a.newTab(WEB_STORE) },
        ...(extensionItems.length ? [{ type: 'separator' as const }, ...extensionItems] : []),
      ],
    },
    { label: 'Pencere', role: 'windowMenu' },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
