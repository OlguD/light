// Oturum: kapanışta açık olan pencere ve sekmeleri hatırlar.

import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomic } from './store'

export interface SavedTab {
  url: string
  title: string
  favicon: string | null
  pinned: boolean
}

export interface SavedWindow {
  tabs: SavedTab[]
  active: number
  bounds?: Electron.Rectangle
}

const file = () => path.join(app.getPath('userData'), 'oturum.json')
let timer: NodeJS.Timeout | null = null

export function loadSession(): SavedWindow[] {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'))
    return Array.isArray(data) ? data.filter((w) => w.tabs?.length) : []
  } catch {
    return []
  }
}

// Sık çağrılır; diske en fazla saniyede bir yazar.
export function saveSession(get: () => SavedWindow[], now = false) {
  const write = () => {
    timer = null
    writeAtomic(file(), JSON.stringify(get()))
  }
  if (now) {
    if (timer) clearTimeout(timer)
    return write()
  }
  if (!timer) timer = setTimeout(write, 1000)
}
