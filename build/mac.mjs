// macOS paketi (Apple Silicon): Electron.app'ten Light.app, .zip ve .dmg üretir. Dış paket kullanmaz.
// `node build/mac.mjs --yukle` dosyaları GitHub sürümüne de yükler (gh gerekir).

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { buildAsar, pkg, root, sha512 } from './asar.mjs'

const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] })
const out = path.join(root, 'release')
const dir = path.join(out, 'mac-arm64')
const app = path.join(dir, 'Light.app')
const ID = 'io.github.olgud.light'
const LANGUAGES = ['tr.lproj', 'en.lproj']

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Bu betik Apple Silicon Mac ister')

// Electron 45 kendini ilk kullanımda indirir
const dist = path.join(root, 'node_modules/electron/dist')
if (!fs.existsSync(path.join(dist, 'Electron.app'))) execFileSync(process.execPath, [path.join(root, 'node_modules/electron/install.js')], { stdio: 'inherit' })

fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })
run('/bin/cp', '-Rc', path.join(dist, 'Electron.app'), app)

const contents = path.join(app, 'Contents')
const frameworks = path.join(contents, 'Frameworks')
const resources = path.join(contents, 'Resources')

function editPlist(file, change) {
  const p = JSON.parse(run('/usr/bin/plutil', '-convert', 'json', '-o', '-', file))
  change(p)
  fs.writeFileSync(file, JSON.stringify(p))
  run('/usr/bin/plutil', '-convert', 'xml1', file)
}

// Yardımcı süreçler
for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
  const name = `Light Helper${suffix}`
  const helper = path.join(frameworks, `${name}.app`)
  fs.renameSync(path.join(frameworks, `Electron Helper${suffix}.app`), helper)
  fs.renameSync(path.join(helper, 'Contents/MacOS', `Electron Helper${suffix}`), path.join(helper, 'Contents/MacOS', name))
  editPlist(path.join(helper, 'Contents/Info.plist'), (p) => {
    p.CFBundleExecutable = p.CFBundleDisplayName = name
    p.CFBundleIdentifier = `${ID}.helper${suffix && '.' + suffix.slice(2, -1)}`
    p.CFBundleVersion = pkg.version
  })
}

fs.renameSync(path.join(contents, 'MacOS/Electron'), path.join(contents, 'MacOS/Light'))
editPlist(path.join(contents, 'Info.plist'), (p) => {
  delete p.ElectronAsarIntegrity
  Object.assign(p, {
    CFBundleDisplayName: 'Light',
    CFBundleName: 'Light',
    CFBundleExecutable: 'Light',
    CFBundleIdentifier: ID,
    CFBundleIconFile: 'icon.icns',
    CFBundleShortVersionString: pkg.version,
    CFBundleVersion: pkg.version,
    CFBundleURLTypes: [{ CFBundleTypeRole: 'Editor', CFBundleURLName: 'Web page', CFBundleURLSchemes: ['http', 'https'] }],
    CFBundleDocumentTypes: [
      { CFBundleTypeExtensions: ['html', 'htm'], CFBundleTypeIconFile: 'icon.icns', CFBundleTypeName: 'HTML document', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Default' },
    ],
    LSApplicationCategoryType: 'public.app-category.productivity',
    NSHumanReadableCopyright: '© 2026 Light',
    NSCameraUsageDescription: 'When a site asks for the camera',
    NSMicrophoneUsageDescription: 'When a site asks for the microphone',
    NSLocationUsageDescription: 'When a site asks for your location',
  })
})

// Kullanılmayanlar: diğer Chromium dilleri ve ekran kartı olmayan makineler için yazılım çizicisi
const engine = path.join(frameworks, 'Electron Framework.framework/Versions/A')
for (const d of [resources, path.join(engine, 'Resources')])
  for (const f of fs.readdirSync(d)) if (f.endsWith('.lproj') && !LANGUAGES.includes(f)) fs.rmSync(path.join(d, f), { recursive: true })
for (const f of ['libvk_swiftshader.dylib', 'vk_swiftshader_icd.json']) fs.rmSync(path.join(engine, 'Libraries', f))

for (const f of ['default_app.asar', 'electron.icns']) fs.rmSync(path.join(resources, f), { force: true })
fs.writeFileSync(path.join(resources, 'app.asar'), buildAsar())
fs.copyFileSync(path.join(root, 'build/icon.icns'), path.join(resources, 'icon.icns'))
fs.copyFileSync(path.join(dist, 'LICENSE'), path.join(resources, 'LICENSE.electron.txt'))
fs.copyFileSync(path.join(dist, 'LICENSES.chromium.html'), path.join(resources, 'LICENSES.chromium.html'))

run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', app)
run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)

const zip = path.join(out, 'Light-mac-arm64.zip')
const dmg = path.join(out, 'Light-mac-arm64.dmg')
for (const f of [zip, dmg]) fs.rmSync(f, { force: true })
run('/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, zip)

const stage = fs.mkdtempSync(path.join(out, 'dmg-'))
run('/bin/cp', '-Rc', app, path.join(stage, 'Light.app'))
fs.symlinkSync('/Applications', path.join(stage, 'Applications'))
for (let i = 1; ; i++) {
  try {
    run('/usr/bin/hdiutil', 'create', '-quiet', '-ov', '-volname', 'Light', '-srcfolder', stage, '-format', 'ULMO', dmg)
    break
  } catch (err) {
    if (i === 3) throw err // disk sistemi ara sıra "meşgul" der
  }
}
fs.rmSync(stage, { recursive: true })

// Güncelleyicinin okuduğu özetler
const files = [zip, dmg].map((f) => ({ name: path.basename(f), size: fs.statSync(f).size, hash: sha512(fs.readFileSync(f)) }))
const yml = path.join(out, 'latest-mac.yml')
fs.writeFileSync(yml, `version: ${pkg.version}\nfiles:\n${files.map((f) => `  - url: ${f.name}\n    sha512: ${f.hash}\n    size: ${f.size}\n`).join('')}`)
for (const f of files) console.log(`${f.name} ${(f.size / 1e6).toFixed(1)} MB`)

// .dmg en son: sürüm akışı Mac paketinin tamam olduğunu ondan anlar
if (process.argv.includes('--yukle'))
  for (const f of [yml, zip, dmg]) execFileSync('gh', ['release', 'upload', `v${pkg.version}`, f, '--clobber'], { stdio: 'inherit', cwd: root })
