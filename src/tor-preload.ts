// Tor pencerelerindeki her çerçeveye, sayfanın kendi kodundan önce yüklenir: hayalet modu.
// Amaç Tor Browser'daki gibi herkesi aynı göstermek: siteler bu pencereyi
// ekrandan, donanımdan, grafik kartından ya da sesten ayırt edemesin.
// Saat dilimi (UTC) ve dil ana süreçten ayrıca ayarlanır (sessions.ts → hideTimezone).

import { contextBridge } from 'electron'

contextBridge.executeInMainWorld({
  func: () => {
    const define = (obj: object, name: string, get: () => unknown) => {
      try {
        Object.defineProperty(obj, name, { get, configurable: true, enumerable: true })
      } catch {}
    }
    const remove = (obj: object, name: string) => {
      try {
        delete (obj as Record<string, unknown>)[name]
      } catch {}
    }
    const W = window as unknown as Record<string, unknown>

    // ---------- Dil ve işletim sistemi (User-Agent "Windows, İngilizce" diyor) ----------
    const nav = Navigator.prototype
    define(nav, 'language', () => 'en-US')
    define(nav, 'languages', () => Object.freeze(['en-US', 'en']))
    define(nav, 'platform', () => 'Win32')
    remove(nav, 'userAgentData')

    // ---------- Donanım: herkeste aynı ----------
    define(nav, 'hardwareConcurrency', () => 4)
    define(nav, 'deviceMemory', () => 8)
    define(nav, 'maxTouchPoints', () => 0)
    remove(nav, 'getBattery')
    remove(nav, 'connection')
    remove(nav, 'gpu') // WebGPU
    define(nav, 'getGamepads', () => () => [])
    if (navigator.mediaDevices) define(MediaDevices.prototype, 'enumerateDevices', () => () => Promise.resolve([]))

    // ---------- Ekran: ekran = pencere (sayfa alanı zaten standart ölçülere yuvarlanıyor) ----------
    const scr = Screen.prototype
    define(scr, 'width', () => innerWidth)
    define(scr, 'height', () => innerHeight)
    define(scr, 'availWidth', () => innerWidth)
    define(scr, 'availHeight', () => innerHeight)
    define(scr, 'availLeft', () => 0)
    define(scr, 'availTop', () => 0)
    define(scr, 'colorDepth', () => 24)
    define(scr, 'pixelDepth', () => 24)
    define(window, 'devicePixelRatio', () => 1)
    define(window, 'outerWidth', () => innerWidth)
    define(window, 'outerHeight', () => innerHeight)
    for (const k of ['screenX', 'screenY', 'screenLeft', 'screenTop']) define(window, k, () => 0)

    // ---------- Canvas: çizim serbest, piksel okuma boş döner ----------
    // (Grafik kartı ve fontlar canvas çıktısında iz bırakır; Tor Browser da okumayı engeller.)
    const blankCanvas = (w: number, h: number) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      return c
    }
    const C = HTMLCanvasElement.prototype
    const toDataURL = C.toDataURL
    const toBlob = C.toBlob
    C.toDataURL = function (this: HTMLCanvasElement, ...args: [string?, number?]) {
      return toDataURL.apply(blankCanvas(this.width, this.height), args)
    }
    C.toBlob = function (this: HTMLCanvasElement, cb: BlobCallback, ...args: [string?, number?]) {
      return toBlob.call(blankCanvas(this.width, this.height), cb, ...args)
    }
    const blankData = function (_x: number, _y: number, w: number, h: number) {
      return new ImageData(Math.max(1, Math.abs(w | 0)), Math.max(1, Math.abs(h | 0)))
    }
    CanvasRenderingContext2D.prototype.getImageData = blankData as typeof CanvasRenderingContext2D.prototype.getImageData
    if (W.OffscreenCanvasRenderingContext2D) {
      ;(W.OffscreenCanvasRenderingContext2D as typeof OffscreenCanvasRenderingContext2D).prototype.getImageData = blankData as never
    }
    if (W.OffscreenCanvas) {
      ;(W.OffscreenCanvas as typeof OffscreenCanvas).prototype.convertToBlob = function (this: OffscreenCanvas, opts?: ImageEncodeOptions) {
        return new OffscreenCanvas(this.width, this.height).convertToBlob(opts)
      }
    }

    // ---------- WebGL: tamamen kapalı (grafik kartının adı ve çıktısı en güçlü izlerden) ----------
    const getContext = C.getContext
    C.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (/webgl|experimental-webgl|webgpu/i.test(type)) return null
      return (getContext as (...a: unknown[]) => RenderingContext | null).call(this, type, ...rest)
    } as typeof C.getContext
    if (W.OffscreenCanvas) {
      const off = (W.OffscreenCanvas as typeof OffscreenCanvas).prototype
      const offGet = off.getContext
      off.getContext = function (this: OffscreenCanvas, type: string, ...rest: unknown[]) {
        if (/webgl|webgpu/i.test(type)) return null
        return (offGet as (...a: unknown[]) => unknown).call(this, type, ...rest)
      } as typeof off.getContext
    }
    remove(W, 'WebGLRenderingContext')
    remove(W, 'WebGL2RenderingContext')

    // ---------- Ses: çevrimdışı ses işleme ile alınan iz ----------
    remove(W, 'OfflineAudioContext')
    remove(W, 'webkitOfflineAudioContext')

    // ---------- WebRTC: gerçek IP'yi sızdırabilir ----------
    for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate']) remove(W, k)

    // ---------- Zamanlayıcı: 100 ms hassasiyet (Tor Browser'daki gibi) ----------
    const now = performance.now.bind(performance)
    performance.now = () => Math.floor(now() / 100) * 100
  },
})
