// Yeni sekme sayfasının kişisel tercihleri ve o sayfaya giden veriler.

import { app, nativeImage } from 'electron'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { topSites } from './history'
import { getSettings, NewTabPrefs, saveSettings } from './settings'
import { summary } from './stats'
import { writeAtomic } from './store'

export const NEW_TAB = pathToFileURL(path.join(__dirname, '..', 'ui', 'newtab.html')).href
const BACKGROUNDS = ['gun', 'gece', 'orman', 'gul', 'kum', 'sade', 'foto']
const photoFile = () => path.join(app.getPath('userData'), 'yeni-sekme-foto')

export function newTabData() {
  const prefs = getSettings().newTab
  let photo: string | null = null
  try {
    photo = `${pathToFileURL(photoFile()).href}?v=${Math.round(fs.statSync(photoFile()).mtimeMs)}`
  } catch {}
  return { prefs, photo, sites: topSites(8, prefs.hidden), stats: summary(), kalkan: getSettings().kalkan.enabled }
}

// Sayfadan gelen her alan denetlenir; bilinmeyen ya da bozuk değer eskisini değiştirmez.
export function saveNewTabPrefs(input: Partial<NewTabPrefs>) {
  const old = getSettings().newTab
  const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
  const flag = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
  const own = Array.isArray(input.own)
    ? input.own
        .map((s) => ({ url: text(s?.url, 2000), title: text(s?.title, 60) }))
        .filter((s) => /^https?:\/\//i.test(s.url) && URL.canParse(s.url))
        .slice(0, 16)
    : old.own
  const dim = Number(input.dim ?? old.dim)
  saveSettings({
    newTab: {
      background: BACKGROUNDS.includes(input.background ?? '') ? input.background! : old.background,
      dim: Number.isFinite(dim) ? Math.min(85, Math.max(0, Math.round(dim))) : old.dim,
      name: input.name === undefined ? old.name : text(input.name, 40),
      clock: flag(input.clock, old.clock),
      stats: flag(input.stats, old.stats),
      sites: ['auto', 'own', 'off'].includes(input.sites ?? '') ? input.sites! : old.sites,
      own,
      hidden: Array.isArray(input.hidden) ? input.hidden.map((h) => text(h, 300)).filter(Boolean).slice(0, 200) : old.hidden,
    },
  })
}

// Seçilen fotoğraf küçültülüp profil klasörüne kopyalanır; asıl dosya taşınsa da arka plan kalır.
export function setPhoto(source: string) {
  let image = nativeImage.createFromPath(source)
  if (image.isEmpty() && process.platform === 'darwin') {
    // iPhone fotoğrafları (HEIC): macOS'in kendi dönüştürücüsüyle JPEG yapılır
    const tmp = photoFile() + '.jpg'
    try {
      execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '2880', source, '--out', tmp], { stdio: 'ignore', timeout: 15_000 })
      image = nativeImage.createFromPath(tmp)
    } catch {}
    fs.rmSync(tmp, { force: true })
  }
  if (image.isEmpty()) {
    // nativeImage'ın açamadığı biçimleri (WebP, AVIF) Chromium'un kendisi gösterebilir
    if (!/\.(webp|avif)$/i.test(source) || fs.statSync(source).size > 30_000_000) return false
    writeAtomic(photoFile(), fs.readFileSync(source))
  } else {
    const { width, height } = image.getSize()
    const scale = Math.min(1, 2880 / Math.max(width, height))
    const small = scale < 1 ? image.resize({ width: Math.round(width * scale), quality: 'best' }) : image
    writeAtomic(photoFile(), small.toJPEG(86))
  }
  saveNewTabPrefs({ background: 'foto' })
  return true
}
