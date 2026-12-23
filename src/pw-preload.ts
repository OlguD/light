// Sayfalara yüklenen küçük betik: giriş alanına odaklanınca kayıtlı hesapları gösterir,
// form gönderilince şifreyi kaydetmeyi önerir. Sayfanın kendi kodu bu menüye erişemez
// (kapalı shadow root) ve şifre sadece kullanıcının gerçek tıklamasıyla gelir.

import { ipcRenderer } from 'electron'

type Account = { id: string; username: string }

const USERNAME_TYPES = new Set(['text', 'email', 'tel', ''])

function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
}

const passwordFields = () => Array.from(document.querySelectorAll<HTMLInputElement>("input[type=password]")).filter(visible)

// Şifre alanından önce gelen en yakın görünür metin/e-posta alanı kullanıcı adıdır.
function usernameFor(pw: HTMLInputElement): HTMLInputElement | null {
  const scope: ParentNode = pw.form ?? document
  const inputs = Array.from(scope.querySelectorAll<HTMLInputElement>("input"))
  const index = inputs.indexOf(pw)
  for (let i = index - 1; i >= 0; i--) {
    const el = inputs[i]
    if (USERNAME_TYPES.has(el.type) && visible(el)) return el
  }
  return null
}

function loginPair(el: HTMLInputElement) {
  if (el.type === 'password') return { user: usernameFor(el), pw: el }
  if (!USERNAME_TYPES.has(el.type)) return null
  const pw = passwordFields().find((p) => usernameFor(p) === el)
  return pw ? { user: el, pw } : null
}

// React/Vue gibi kütüphaneler değişikliği görsün diye değer yerel setter ile yazılır.
const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
function setValue(el: HTMLInputElement | null, value: string) {
  if (!el) return
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

// ---------- Hesap menüsü ----------

let host: HTMLElement | null = null
let root: ShadowRoot | null = null

function hideMenu() {
  host?.remove()
  host = null
}

function showMenu(anchor: HTMLInputElement, accounts: Account[], pair: { user: HTMLInputElement | null; pw: HTMLInputElement }) {
  hideMenu()
  host = document.createElement('light-sifre')
  root = host.attachShadow({ mode: 'closed' })
  const r = anchor.getBoundingClientRect()
  root.innerHTML = `<style>
    .m { position: fixed; z-index: 2147483647; min-width: 240px; max-width: 340px; padding: 4px;
         border-radius: 9px; background: #1c1e25; color: #f3f4f7; box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 12px 32px rgba(0,0,0,.45);
         font: 13px/1.3 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
    .h { padding: 6px 9px 5px; color: #8e93a3; font-size: 11.5px; }
    button { all: unset; box-sizing: border-box; display: flex; gap: 9px; align-items: center; width: 100%;
             padding: 7px 9px; border-radius: 6px; cursor: default; }
    button:hover, button:focus-visible { background: rgba(255,255,255,.09); }
    .k { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 5px; background: #2d63d8; color: #fff; font-size: 11px; font-weight: 600; flex: none; }
    .u { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .d { margin-left: auto; color: #8e93a3; letter-spacing: 1px; }
  </style>`
  const menu = document.createElement('div')
  menu.className = 'm'
  menu.style.left = `${Math.max(4, r.left)}px`
  menu.style.top = `${r.bottom + 4}px`
  const head = document.createElement('div')
  head.className = 'h'
  head.textContent = 'Light · kayıtlı hesaplar'
  menu.append(head)
  for (const a of accounts) {
    const b = document.createElement('button')
    const k = document.createElement('span')
    k.className = 'k'
    k.textContent = (a.username || '?').slice(0, 1).toUpperCase()
    const u = document.createElement('span')
    u.className = 'u'
    u.textContent = a.username || '(kullanıcı adı yok)'
    const d = document.createElement('span')
    d.className = 'd'
    d.textContent = '••••••'
    b.append(k, u, d)
    // Sayfanın sahte tıklamaları sayılmaz
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', async (e) => {
      if (!e.isTrusted) return
      hideMenu()
      const cred = await ipcRenderer.invoke('pw:fill', a.id)
      if (!cred) return
      setValue(pair.user, cred.username)
      setValue(pair.pw, cred.password)
      lastFilled = cred.password
    })
    menu.append(b)
  }
  root.append(menu)
  document.documentElement.append(host)
}

let accounts: Promise<Account[]> | null = null
const loadAccounts = () => (accounts ??= ipcRenderer.invoke('pw:accounts').catch(() => []))

document.addEventListener(
  'focusin',
  async (e) => {
    const el = e.target
    if (!(el instanceof HTMLInputElement) || !e.isTrusted) return
    const pair = loginPair(el)
    if (!pair || (pair.user?.value && pair.pw.value)) return
    const list = await loadAccounts()
    if (list.length && document.activeElement === el) showMenu(el, list, pair)
  },
  true,
)
document.addEventListener('focusout', () => setTimeout(() => {
  if (host && !host.matches(':focus-within')) hideMenu()
}, 150), true)
document.addEventListener('keydown', (e) => e.key === 'Escape' && hideMenu(), true)
addEventListener('scroll', hideMenu, true)

// ---------- Kaydetme önerisi ----------

let lastFilled = ''
let lastOffer = 0

function offer() {
  const pw = passwordFields().find((p) => p.value)
  if (!pw || pw.value === lastFilled || Date.now() - lastOffer < 3000) return
  lastOffer = Date.now()
  ipcRenderer.send('pw:offer', { username: usernameFor(pw)?.value ?? '', password: pw.value })
}

document.addEventListener('submit', () => offer(), true)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.isTrusted && loginPair(e.target)) offer()
  },
  true,
)
// Form kullanmayan sayfalar için: şifre doluyken bir düğmeye basılırsa
document.addEventListener(
  'click',
  (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return
    if (e.target.closest('button, input[type=submit], [role=button]') && passwordFields().some((p) => p.value)) offer()
  },
  true,
)
