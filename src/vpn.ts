// VPN: tarayıcının bütün trafiğini (DNS dahil) şifreli bir tünelden geçirir.
// Sağlayıcı ya Cloudflare WARP'ın yerel proxy'si ya da kullanıcının kendi proxy adresi.
// Tünel koparsa Chromium doğrudan bağlanmaz, istek başarısız olur: gerçek IP sızmaz.

import { app, Session, webContents, WebContents } from 'electron'
import { torSessions } from './sessions'
import { getSettings, saveSettings } from './settings'

const WARP_PROXY = 'socks5://127.0.0.1:40000'
const TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace'

const sessions = new Set<Session>()
const EMPTY = { ip: '', country: '', colo: '', latency: 0, since: 0, warp: false, error: '' }
let info: VpnInfo = { ...base(), ...EMPTY, status: 'off' }
let listener: () => void = () => {}
let timer: NodeJS.Timeout | null = null
let checkId = 0

function base() {
  const v = getSettings().vpn
  return { enabled: v.enabled, provider: v.provider, custom: v.custom }
}

// "socks5://host:1080" ya da "http://kullanıcı:şifre@host:8080" → Chromium proxy kuralı
export function parseProxy(text: string): { rules: string; user?: string; pass?: string } | null {
  let t = text.trim()
  if (!t) return null
  if (!/^[a-z0-9]+:\/\//i.test(t)) t = 'socks5://' + t
  try {
    const u = new URL(t)
    const scheme = u.protocol.replace(':', '').toLowerCase()
    if (!['socks5', 'socks', 'http', 'https'].includes(scheme) || !u.hostname) return null
    // URL, http için 80'i ve https için 443'ü boş gösterir; yazılan metinden oku
    const port = u.port || t.match(/:(\d+)\/?$/)?.[1]
    if (!port) return null
    return {
      rules: `${scheme === 'socks' ? 'socks5' : scheme}://${u.hostname}:${port}`,
      user: u.username ? decodeURIComponent(u.username) : undefined,
      pass: u.password ? decodeURIComponent(u.password) : undefined,
    }
  } catch {
    return null
  }
}

function proxyRules(): string | null {
  const v = getSettings().vpn
  if (!v.enabled) return null
  if (v.provider === 'warp') return WARP_PROXY
  return parseProxy(v.custom)?.rules ?? null
}

// WebRTC, proxy'yi atlayıp UDP ile gerçek IP'yi gösterebilir; VPN açıkken bunu kapat.
function guardRTC(wc: WebContents) {
  if (wc.isDestroyed()) return
  const guarded = getSettings().vpn.enabled || torSessions.has(wc.session)
  wc.setWebRTCIPHandlingPolicy(guarded ? 'disable_non_proxied_udp' : 'default')
}

async function applyTo(ses: Session) {
  const rules = proxyRules()
  if (getSettings().vpn.enabled) {
    // Adres geçersizse var olmayan bir proxy'ye yönlendir: hiçbir şey tünelsiz çıkmasın.
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: rules ?? 'socks5://127.0.0.1:9' })
  } else {
    await ses.setProxy({ mode: 'system' }) // VPN kapalıyken Mac'in kendi proxy ayarı geçerli
  }
  await ses.closeAllConnections()
}

function set(patch: Partial<VpnInfo>) {
  info = { ...info, ...base(), ...patch }
  listener()
}

// Tünelin gerçekten çalıştığını Cloudflare'in "trace" sayfasından doğrula (çıkış IP'si ve ülke).
export async function checkVpn() {
  const v = getSettings().vpn
  const id = ++checkId
  if (!v.enabled) return set({ ...EMPTY, status: 'off' })
  if (v.provider === 'custom' && !parseProxy(v.custom)) {
    return set({ ...EMPTY, status: 'error', error: 'Proxy adresi geçersiz. Örnek: socks5://sunucu.com:1080' })
  }
  const own = v.provider === 'custom' ? parseProxy(v.custom) : null
  if (own?.user && own.rules.startsWith('socks5')) {
    return set({ ...EMPTY, status: 'error', error: 'SOCKS5 proxy kullanıcı adı ve şifreyle çalışmıyor; sağlayıcının HTTP proxy adresini kullan.' })
  }
  if (info.status !== 'on') set({ status: 'connecting', error: '' })

  const ses = [...sessions][0]
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 9000)
    const started = performance.now()
    const res = await ses.fetch(TRACE_URL, { signal: ctrl.signal, cache: 'no-store' } as RequestInit)
    clearTimeout(t)
    const text = await res.text()
    const latency = Math.round(performance.now() - started)
    if (id !== checkId) return
    const field = (k: string) => text.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim() ?? ''
    const warp = ['on', 'plus'].includes(field('warp'))
    if (v.provider === 'warp' && !warp) {
      return set({ ...EMPTY, status: 'error', error: "127.0.0.1:40000'deki proxy WARP üzerinden çıkmıyor." })
    }
    set({
      status: 'on',
      ip: field('ip'),
      country: field('loc'),
      colo: field('colo'),
      latency,
      since: info.status === 'on' && info.since ? info.since : Date.now(),
      warp,
      error: '',
    })
  } catch {
    if (id !== checkId) return
    set({
      ...EMPTY,
      status: 'error',
      error: v.provider === 'warp' ? 'Cloudflare WARP\'a ulaşılamadı.' : 'Proxy sunucusuna ulaşılamadı.',
    })
  }
}

async function applyAll() {
  await Promise.all([...sessions].map(applyTo))
  webContents.getAllWebContents().forEach(guardRTC)
  if (timer) clearInterval(timer)
  timer = null
  if (getSettings().vpn.enabled) timer = setInterval(checkVpn, 30_000)
  checkVpn()
}

export function vpnState(): VpnInfo {
  return info
}

export function onVpnChange(fn: () => void) {
  listener = fn
}

// Her yeni oturum (normal ya da gizli) açılır açılmaz aynı tünele bağlanır.
export async function registerVpnSession(ses: Session) {
  sessions.add(ses)
  await applyTo(ses)
}

export function forgetVpnSession(ses: Session) {
  sessions.delete(ses)
}

export function setVpn(patch: Partial<{ enabled: boolean; provider: VpnProvider; custom: string }>) {
  saveSettings({ vpn: { ...getSettings().vpn, ...patch } })
  set({ ...EMPTY, status: getSettings().vpn.enabled ? 'connecting' : 'off' })
  return applyAll()
}

export function startVpn() {
  app.on('web-contents-created', (_e, wc) => guardRTC(wc))
  // Kendi proxy'sinde kullanıcı adı / şifre isteyen HTTP proxy'ler için
  app.on('login', (e, _wc, _details, auth, callback) => {
    const v = getSettings().vpn
    if (!auth.isProxy || !v.enabled || v.provider !== 'custom') return
    const p = parseProxy(v.custom)
    if (!p?.user) return
    e.preventDefault()
    callback(p.user, p.pass ?? '')
  })
  if (getSettings().vpn.enabled) applyAll()
}
