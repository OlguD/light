// Kalkan'ın sayfa tarafı: her çerçeveye yüklenir. Sayfadaki sınıf ve kimlik adlarını toplar,
// Light'tan sadece bunlara uyan gizleme kurallarını ister ve bir <style> olarak ekler.
// Sayfa sonradan büyüdükçe (sonsuz kaydırma vb.) yeni adlar için tekrar sorar.

import { ipcRenderer } from 'electron'

const ids = new Set<string>()
const classes = new Set<string>()
let style: HTMLStyleElement | null = null
let first = true
let asks = 0

function collect(root: ParentNode, outIds: string[], outClasses: string[]) {
  const nodes = root.querySelectorAll ? root.querySelectorAll('[id],[class]') : []
  let n = 0
  for (const el of Array.from(nodes)) {
    if (++n > 6000) break
    if (el.id && !ids.has(el.id)) {
      ids.add(el.id)
      outIds.push(el.id)
    }
    for (const c of Array.from(el.classList)) {
      if (!classes.has(c)) {
        classes.add(c)
        outClasses.push(c)
      }
    }
  }
}

async function ask(newIds: string[], newClasses: string[]) {
  if (!first && !newIds.length && !newClasses.length) return
  if (++asks > 40) return // aşırı değişen sayfada sınır
  const css: string = await ipcRenderer.invoke('kalkan:css', newIds, newClasses, first)
  first = false
  if (!css) return
  if (!style || !style.isConnected) {
    style = document.createElement('style')
    style.setAttribute('data-light-kalkan', '')
    ;(document.head || document.documentElement).append(style)
  }
  style.append(css)
}

function start() {
  const i: string[] = []
  const c: string[] = []
  collect(document, i, c)
  ask(i, c)
  // Sonradan eklenen öğeler: yarım saniyede bir toplu sor
  let pending: Node[] = []
  let timer = 0
  new MutationObserver((records) => {
    for (const r of records) for (const n of Array.from(r.addedNodes)) if (n.nodeType === 1) pending.push(n)
    if (timer || !pending.length) return
    timer = window.setTimeout(() => {
      timer = 0
      const ni: string[] = []
      const nc: string[] = []
      for (const n of pending) {
        const el = n as Element
        if (el.id && !ids.has(el.id)) {
          ids.add(el.id)
          ni.push(el.id)
        }
        for (const cl of Array.from(el.classList ?? [])) if (!classes.has(cl)) {
          classes.add(cl)
          nc.push(cl)
        }
        collect(el, ni, nc)
      }
      pending = []
      if (ni.length || nc.length) ask(ni, nc)
    }, 500)
  }).observe(document.documentElement, { childList: true, subtree: true })
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()

// Bazı siteler sağ tıkı kapatır. ⇧ + sağ tıkta olay sayfaya hiç ulaşmaz, Light'ın menüsü açılır.
window.addEventListener('contextmenu', (e) => e.shiftKey && e.stopImmediatePropagation(), true)
