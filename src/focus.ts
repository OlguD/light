// Odak modu: seçilen siteler, süre bitene kadar örtülür. Sayfa kapatılmaz ya da yeniden yüklenmez;
// arayüz üstünü kapatır, ses ve video durur. Süre bitince her şey bırakıldığı yerdedir.
// Bitiş anı ayarlarda durur, Light kapatılıp açılsa da sürer.

import { domainToUnicode } from 'node:url'
import { getSettings, saveSettings } from './settings'

export const FOCUS_MINUTES = [15, 25, 50, 90]

let timer: NodeJS.Timeout | undefined
let changed: (ended: boolean) => void = () => {}

// Saat geri alınırsa odak sonsuza kadar sürmesin
export function focusActive() {
  const f = getSettings().focus
  const now = Date.now()
  return now < f.until && now >= f.started - 60_000
}

export const focusState = (): FocusInfo => {
  const f = getSettings().focus
  return { ...f, sites: f.sites.map(domainToUnicode), active: focusActive() }
}

// "https://www.youtube.com/watch" → "youtube.com"; geçersizse boş
export function siteOf(input: string): string {
  const s = input.trim().toLowerCase()
  if (!s || /\s/.test(s)) return ''
  const url = /^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : 'https://' + s
  if (!URL.canParse(url)) return ''
  const u = new URL(url)
  const host = u.hostname.replace(/^www\./, '').replace(/\.$/, '')
  return /^https?:$/.test(u.protocol) && (host.includes('.') || host === 'localhost') ? host : ''
}

// Bu adres şu an örtülü mü? Örtülüyse listedeki sitenin adı döner.
export function focusBlocks(url: string): string {
  if (!focusActive() || !URL.canParse(url)) return ''
  const u = new URL(url.replace(/^view-source:/, ''))
  if (!/^https?:$/.test(u.protocol)) return ''
  const host = u.hostname.replace(/\.$/, '')
  return domainToUnicode(getSettings().focus.sites.find((s) => host === s || host.endsWith('.' + s)) ?? '')
}

export function startFocusTimer(cb: (ended: boolean) => void) {
  changed = cb
  arm()
}

function arm() {
  clearTimeout(timer)
  const left = getSettings().focus.until - Date.now()
  if (!getSettings().focus.until) return
  if (!focusActive()) {
    saveSettings({ focus: { ...getSettings().focus, until: 0, started: 0 } })
    return changed(true)
  }
  // Bilgisayar uyursa zamanlayıcı da uyur: en geç 15 saniyede bir saate bakılır
  timer = setTimeout(arm, Math.min(left + 50, 15_000))
}

export function startFocus(minutes: number) {
  const f = getSettings().focus
  if (focusActive() || !f.sites.length || !FOCUS_MINUTES.includes(minutes)) return
  const now = Date.now()
  saveSettings({ focus: { ...f, minutes, started: now, until: now + minutes * 60_000 } })
  arm()
  changed(false)
}

export function stopFocus() {
  if (!focusActive()) return
  clearTimeout(timer)
  saveSettings({ focus: { ...getSettings().focus, until: 0, started: 0 } })
  changed(true)
}

// Odak sürerken listeden site çıkarılamaz, eklenebilir
export function setFocusSites(input: unknown) {
  const f = getSettings().focus
  const next = (Array.isArray(input) ? input : []).map((s) => siteOf(String(s))).filter(Boolean)
  const sites = [...new Set(focusActive() ? [...f.sites, ...next] : next)].slice(0, 100)
  saveSettings({ focus: { ...f, sites } })
  changed(false)
}
