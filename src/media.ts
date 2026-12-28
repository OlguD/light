// Sayfada oynayan video ve sesleri yakalar; indirme panelinde "Bu sayfada" başlığıyla listelenir.
// Sadece tek dosya olarak sunulan medya: parça parça gelen yayınlar (HLS/DASH, YouTube gibi) tek dosya değildir.

import { Session, webContents } from 'electron'

const MIN_SIZE = 300 * 1024 // daha küçükleri arayüz sesi, reklam vb.
const found = new Map<number, MediaInfo[]>()
let changed: (wcId: number) => void = () => {}

export const mediaOf = (wcId: number) => found.get(wcId) ?? []
export function onMediaChange(cb: (wcId: number) => void) {
  changed = cb
}

const header = (h: Record<string, string[]> | undefined, name: string) => Object.entries(h ?? {}).find(([k]) => k.toLowerCase() === name)?.[1]?.[0] ?? ''

function fileName(url: string, type: string, title: string): string {
  let name = ''
  try {
    name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
  } catch {}
  if (/^[^.].*\.(mp4|m4v|webm|mov|mkv|mp3|m4a|aac|ogg|oga|ogv|opus|flac|wav)$/i.test(name)) return name
  const ext = { 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/webm': 'webm' }[type] ?? (type.startsWith('audio/') ? 'mp3' : 'mp4')
  return `${title.slice(0, 100) || 'video'}.${ext}`
}

export function watchMedia(ses: Session) {
  ses.webRequest.onResponseStarted({ urls: ['http://*/*', 'https://*/*'] }, (d) => {
    const id = d.webContentsId
    if (id === undefined) return
    if (d.resourceType === 'mainFrame') {
      if (found.delete(id)) changed(id)
      return
    }
    const type = header(d.responseHeaders, 'content-type').split(';')[0].trim().toLowerCase()
    if (!/^(video|audio)\//.test(type) || /mp2t|mpegurl|iso\.segment/.test(type) || (d.statusCode !== 200 && d.statusCode !== 206)) return
    const url = new URL(d.url)
    if (/\.(ts|m4s|m3u8|mpd)$/i.test(url.pathname) || /(^|\.)googlevideo\.com$/.test(url.hostname)) return
    const size = Number(header(d.responseHeaders, 'content-range').split('/')[1]) || Number(header(d.responseHeaders, 'content-length')) || 0
    if (size && size < MIN_SIZE) return
    const list = found.get(id) ?? []
    if (list.some((m) => m.url === d.url) || list.length >= 20) return
    for (const old of found.keys()) if (!webContents.fromId(old)) found.delete(old) // kapanan sekmeler
    found.set(id, [...list, { url: d.url, name: fileName(d.url, type, webContents.fromId(id)?.getTitle() ?? ''), size }])
    changed(id)
  })
}
