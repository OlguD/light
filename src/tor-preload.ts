// Tor pencerelerindeki her çerçeveye yüklenir: sayfa, sistemin dilini ve işletim sistemini göremesin.
// (Oturumun User-Agent'ı "Windows, İngilizce" der; JavaScript tarafı da aynısını söylemeli.)

import { contextBridge } from 'electron'

contextBridge.executeInMainWorld({
  func: () => {
    const fake = (name: string, value: unknown) =>
      Object.defineProperty(Navigator.prototype, name, { get: () => value, configurable: true, enumerable: true })
    fake('language', 'en-US')
    fake('languages', Object.freeze(['en-US', 'en']))
    fake('platform', 'Win32')
    delete (Navigator.prototype as unknown as Record<string, unknown>).userAgentData
  },
})
