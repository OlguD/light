// Yeni sekme sayfasına küçük bir köprü açar. Başka hiçbir sayfada bir şey yapmaz;
// ana süreç de isteğin gerçekten yeni sekme sayfasından geldiğini ayrıca denetler.

import { contextBridge, ipcRenderer } from 'electron'

if (location.protocol === 'file:' && location.pathname.endsWith('/ui/newtab.html')) {
  contextBridge.exposeInMainWorld('light', {
    load: () => ipcRenderer.invoke('newtab:load'),
    save: (prefs: unknown) => ipcRenderer.invoke('newtab:save', prefs),
    pickPhoto: () => ipcRenderer.invoke('newtab:photo'),
    resetStats: () => ipcRenderer.invoke('newtab:reset-stats'),
    onData: (cb: (data: unknown) => void) => {
      ipcRenderer.on('newtab:data', (_e, data) => cb(data))
    },
  })
}
