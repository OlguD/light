// Arayüz sayfasına (ui/index.html) güvenli bir "browser" nesnesi açar.

import { contextBridge, ipcRenderer } from 'electron'

const incognito = process.argv.includes('--incognito')


const api: BrowserAPI = {
  incognito,
  tor: process.argv.includes('--tor'),
  platform: process.platform,
  newTab: (url) => ipcRenderer.send('tab:new', url),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  selectTab: (id) => ipcRenderer.send('tab:select', id),
  navigate: (input) => ipcRenderer.send('navigate', input),
  back: () => ipcRenderer.send('nav', 'back'),
  forward: () => ipcRenderer.send('nav', 'forward'),
  reload: () => ipcRenderer.send('nav', 'reload'),
  stop: () => ipcRenderer.send('nav', 'stop'),
  openOverlay: (sharp) => ipcRenderer.invoke('overlay:open', sharp),
  showOverlay: () => ipcRenderer.send('overlay:show'),
  closeOverlay: () => ipcRenderer.send('overlay:close'),
  tool: (name, arg) => ipcRenderer.send('tool', name, arg),
  getEnvironments: () => ipcRenderer.invoke('env:get'),
  saveEnvironments: (groups) => ipcRenderer.send('env:save', groups),
  toastAction: (id) => ipcRenderer.send('toast:action', id),
  suggest: (text) => ipcRenderer.invoke('history:suggest', text),
  bookmarks: (text) => ipcRenderer.invoke('bookmarks:search', text),
  removeBookmark: (url) => ipcRenderer.send('bookmarks:remove', url),
  blockedDays: () => ipcRenderer.invoke('stats:days'),
  passwords: () => ipcRenderer.invoke('pw:list'),
  passwordAction: (action, id) => ipcRenderer.invoke('pw:action', action, id),
  importSources: () => ipcRenderer.invoke('import:sources'),
  importFrom: (name) => ipcRenderer.invoke('import:run', name),
  designSummary: () => ipcRenderer.invoke('design:summary'),
  capturePage: () => ipcRenderer.invoke('design:capture'),
  download: (url) => ipcRenderer.send('design:download', url),
  copy: (text) => ipcRenderer.send('clip:write', text),
  readStore: (kind) => ipcRenderer.invoke('store:read', kind),
  writeStore: (kind, action, key, value) => ipcRenderer.invoke('store:write', kind, action, key, value),
  pageInfo: () => ipcRenderer.invoke('info:get'),
  downloads: () => ipcRenderer.invoke('dl:list'),
  downloadAction: (id, action) => ipcRenderer.send('dl:action', id, action),
  pageVideos: () => ipcRenderer.invoke('media:page'),
  addDownloads: (urls, fromPage) => ipcRenderer.send('dl:add', urls, fromPage),
  videoDetails: (url) => ipcRenderer.invoke('video:details', url),
  downloadVideo: (url, option, clip) => ipcRenderer.send('video:get', url, option, clip),
  videoTime: () => ipcRenderer.invoke('video:time'),
  previewTab: (id, anchor) => ipcRenderer.send('tab:preview', id, anchor),
  hidePreview: () => ipcRenderer.send('tab:preview-hide'),
  focusSites: (sites) => ipcRenderer.send('focus:sites', sites),
  readShot: () => ipcRenderer.invoke('shot:read'),
  saveShot: (id, data) => ipcRenderer.invoke('shot:save', id, data),
  gallery: () => ipcRenderer.invoke('gallery:get'),
  downloadMedia: (urls) => ipcRenderer.send('gallery:download', urls),
  clearDownloads: () => ipcRenderer.send('dl:clear'),
  openDownloadsFolder: () => ipcRenderer.send('dl:folder'),
  onDownloads: (cb) => {
    ipcRenderer.on('downloads', (_e, list: DownloadInfo[]) => cb(list))
  },
  tabMenu: (id) => ipcRenderer.send('tab:menu', id),
  find: (text, forward, findNext) => ipcRenderer.send('find', text, forward, findNext),
  stopFind: () => ipcRenderer.send('find:stop'),
  onFindResult: (cb) => {
    ipcRenderer.on('find-result', (_e, active: number, matches: number) => cb(active, matches))
  },
  onState: (cb) => {
    ipcRenderer.on('state', (_e, state: UIState) => cb(state))
  },
  onCommand: (cb) => {
    ipcRenderer.on('command', (_e, cmd: UICommand) => cb(cmd))
  },
  onToast: (cb) => {
    ipcRenderer.on('toast', (_e, text: string, action?: { id: string; label: string }, duration?: number) => cb(text, action, duration))
  },
}

contextBridge.exposeInMainWorld('browser', api)
