<p align="center"><img src="build/icon.png" width="96" alt="Light icon" /></p>

<h1 align="center">Light</h1>

<p align="center">All a browser needs to be: private windows, developer tools and design tools, with no third-party code.<br />Ad blocker, VPN, Tor and a password manager built in. Everything else stays out.</p>

<p align="center"><a href="https://olgud.github.io/light/">Website</a> · <a href="https://github.com/OlguD/light/releases/latest">Latest release</a></p>

![Light showing a web page](site/img/sayfa.webp)

> The app interface is in Turkish for now. The website is available in English and Turkish.

## Download

| System | File |
|---|---|
| macOS (Apple Silicon) | [Light-mac-arm64.dmg](https://github.com/OlguD/light/releases/latest/download/Light-mac-arm64.dmg) |
| Windows 10/11 (64-bit) | [Light-Setup-x64.exe](https://github.com/OlguD/light/releases/latest/download/Light-Setup-x64.exe) |
| Linux (64-bit) | [AppImage](https://github.com/OlguD/light/releases/latest/download/Light-linux-x86_64.AppImage) · [.deb](https://github.com/OlguD/light/releases/latest/download/Light-linux-amd64.deb) |

**macOS:** Light isn't signed by Apple yet. On first launch click OK on the warning, then open System Settings › Privacy & Security and click "Open Anyway". Keep Light in the Applications folder so it can update itself.
**macOS / Windows / Linux (AppImage):** updates download in the background and install on restart. Settings › Check now does the same on demand.

## What's inside

- **Private windows** and **DevTools**
- **Ad and tracker blocker**, on by default (EasyList, EasyPrivacy and uBlock Origin lists on Light's own filter engine: about 115,000 network rules, ~15 µs per request; element hiding is sent only for class and id names the page actually uses)
- **VPN** through Cloudflare WARP or your own SOCKS5/HTTP proxy; if the tunnel drops, pages don't load and the real IP doesn't leak
- **Tor window**: Tor is downloaded on first use and verified with the Tor Browser Developers signing key; pick the exit country, get a new identity in one click
- **Ghost mode** in Tor windows: the page area snaps to standard sizes (letterboxing); screen, pixel ratio, CPU, memory, time zone (UTC), language and OS look the same for everyone; canvas readback is blank; WebGL, WebGPU, offline audio and WebRTC are off; timers are rounded to 100 ms. Three security levels: Standard, Safer (no JavaScript on non-HTTPS sites), Safest (no JavaScript anywhere). It makes tracking much harder, but Tor Browser is still the choice when anonymity is life-critical
- **Password manager**: vault encrypted with the system keychain; a password only goes to its own site and only when you pick it; CSV import/export
- **Fast download manager**: large files download over up to 6 connections at once (a finished connection takes over half of the largest remaining part), queue, speed limit, paste a list of links, folders by file type, picks up videos and audio playing on the page, pause and resume, survives restarts, keeps VPN/Tor/private settings; no third-party code
- **Bookmarks and import** from Chrome, Brave, Edge and Arc (bookmarks and history)
- **Command box** (⌘K) for addresses, search, open tabs, bookmarks and history
- **Tab sleeping**, session restore, pinned tabs, split view, tabs on top or on the side
- **Images and videos** (⌥⌘G): everything on the page in one grid; open any of them full size, zoom, step through with the arrow keys, pick several and download them together
- **YouTube downloads** (optional, off by default): Light fetches the open-source [yt-dlp](https://github.com/yt-dlp/yt-dlp) on first use, checks its developers' signature, and joins picture and sound itself, so ffmpeg isn't needed. Only download videos you own or have permission to save. Not available in Tor windows
- **Videos from other sites**: open the downloads panel on a page with a video and pick a quality. Light recognises plain files, HLS and DASH streams by itself and joins picture and sound into one MP4. Copy-protected (DRM) and live streams aren't downloaded
- **Clips**: on YouTube, Instagram and most other sites, pick a start and an end and only that part is downloaded, cut to the exact moment without re-encoding
- **Tab previews**: rest the pointer on a tab to see a small picture of the page (kept in memory only)
- **Focus mode** (⌥⌘O): cover distracting sites for 15 to 90 minutes. Open pages aren't closed or reloaded, just hidden and muted until the time is up
- **Screenshot editor** (⌥⌘E): arrows, boxes, text, crop and blur. The blur is made of random blocks, so what's under it can't be recovered
- **Design tools**: inspect any element (font, colors, contrast grade, spacing; click to copy clean CSS, hold ⌥ to measure the distance to the selected element), a magnified color picker, the page's palette and fonts, and a converter for JWT, Base64, URL, timestamps and JSON
- **Storage and page info**: view, edit and delete a site's cookies, localStorage and sessionStorage; see the social share card, SEO checks, the site's technologies, server headers and load timings
- **Developer mode**: switch between Local / Test / Live of the same page, JSON viewer, device preview, clear site data, full-page screenshots

Light is not as fingerprint-resistant as Tor Browser. For high-stakes anonymity, use Tor Browser.

## Shortcuts (⌘ on macOS, Ctrl on Windows/Linux)

| Shortcut | Action |
|---|---|
| ⌘T / ⌘W | New tab / close tab |
| ⌘⇧T | Reopen closed tab |
| ⌘L / ⌘K | Address / command box |
| ⌘F | Find in page |
| ⌘D | Add / remove bookmark |
| ⌘P | Print |
| ⌘E | Tools menu |
| ⌘, | Settings |
| ⌘N / ⌘⇧N / ⌥⇧⌘N | New window / private window / Tor window |
| ⌥⌘V | VPN |
| ⌥⌘P | Passwords |
| ⌥⌘L | Downloads |
| ⌥⌘G | Images and videos on the page |
| ⌘\ | Split view |
| ⌘⇧M | Phone preview |
| ⌘⇧S / ⌥⇧⌘S | Screenshot / full-page screenshot |
| ⌘⇧C | Inspect element (fonts, colors, CSS, distances) |
| ⌥⌘C | Color picker |
| ⌥⌘D | Converter (JWT, Base64, URL, timestamps, JSON) |
| ⌥⌘1 / 2 / 3 | Switch environment |
| ⌘⇧⌫ | Clear this site's data |
| ⌘⇧L | Tabs on top / on the side |
| ⌥⌘I or F12 | Developer tools |

## Run from source

```bash
npm install
npm start          # development
npm run dist       # macOS app, .zip and .dmg (into release/), no third-party packager
npm ci --prefix build/win-linux && npm run dist:win-linux   # Windows / Linux installers
```

Pages are rendered by Chromium (through Electron); this project is the shell and the features around it.

To use a system Tor instead of the bundled download: `LIGHT_TOR_BIN=/path/to/tor npm start`.

## Releasing

Bump the version in `package.json` and push to `main`:

```bash
npm version patch --no-git-tag-version   # 0.2.0 → 0.2.1
git commit -am "Light 0.2.1" && git push
```

GitHub Actions creates the release, builds macOS, Windows and Linux installers and uploads them (`.github/workflows/release.yml`). The website in `site/` is published to GitHub Pages (`pages.yml`).

## Files

| File | What it does |
|---|---|
| `src/main.ts` | Entry: windows, sessions, IPC |
| `src/tabs.ts` | Window, tabs, layout, split view, device preview |
| `src/adblock.ts`, `src/filters.ts`, `src/kalkan-preload.ts` | Ad and tracker blocker: list updates, the filter engine, in-page element hiding |
| `src/vpn.ts` | VPN: proxy tunnel, connection check, leak protection |
| `src/tor.ts`, `src/pgp.ts` | Tor: download, OpenPGP signature check (RSA, Node crypto), process and control port |
| `src/passwords.ts` / `src/pw-preload.ts` | Password vault and the in-page fill / save script |
| `src/bookmarks.ts` / `src/importer.ts` | Bookmarks; import from Chrome, Brave, Edge, Arc |
| `src/updater.ts` | Updates from GitHub Releases, checked against the release's SHA-512 |
| `src/downloads.ts` | Download manager: parallel parts, pause and resume |
| `src/design.ts`, `ui/design-*.js`, `ui/page-info.js` | Design and developer tools |
| `src/history.ts`, `src/restore.ts`, `src/stats.ts` | History, session restore, new tab stats |
| `src/sessions.ts` | Sessions, permissions and the Tor window's ghost mode |
| `src/menu.ts`, `src/preload.ts`, `src/ui.ts`, `ui/` | Menus, bridge and the glass interface |
| `site/` | Website (English and Turkish) |

No bundled runtime dependencies: everything above is Light's own code on top of Electron. Tor and yt-dlp are separate programs, downloaded only if you use them.

Fonts: Space Grotesk (SIL Open Font License). World map: dotted-map (MIT).
