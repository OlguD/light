// Kalkan'ın filtre motoru: EasyList biçimindeki listeleri okur, istekleri ve sayfadaki
// reklam kutularını eşleştirir. Dış paket yok.
//
// Ağ kuralları üç yerde dizinlenir, böylece her istek için on binlerce değil birkaç kural denenir:
//  - "||alan.adı^" gibi saf alan adı kuralları: alan adına göre
//  - diğer kalıplar: kalıptaki en uzun güvenli kelimeye göre (adresteki kelimelerle aranır)
//  - kelimesi olmayan az sayıdaki kural: her istekte
// Gizleme kuralları: alan adına özel olanlar alan adına göre; genel olanlar ilk sınıf/kimlik
// adına göre dizinlenir ve sadece sayfada gerçekten bulunan sınıf/kimlikler için gönderilir.

// ---------- Kaynak türleri ----------

const T = {
  script: 1, image: 2, stylesheet: 4, object: 8, xhr: 16, subdocument: 32, ping: 64,
  media: 128, font: 256, websocket: 512, other: 1024, document: 2048,
}
const ALL = 2047 // belge (ana sayfa) hariç hepsi

const OPTION_TYPES: Record<string, number> = {
  script: T.script, image: T.image, stylesheet: T.stylesheet, css: T.stylesheet, object: T.object,
  xmlhttprequest: T.xhr, xhr: T.xhr, subdocument: T.subdocument, frame: T.subdocument, ping: T.ping, beacon: T.ping,
  media: T.media, font: T.font, websocket: T.websocket, other: T.other, document: T.document, doc: T.document,
}

// Electron'un kaynak türü → bizim tür biti
const ELECTRON_TYPES: Record<string, number> = {
  mainFrame: T.document, subFrame: T.subdocument, stylesheet: T.stylesheet, script: T.script, image: T.image,
  font: T.font, object: T.object, xhr: T.xhr, ping: T.ping, cspReport: T.ping, media: T.media, webSocket: T.websocket,
}

// Desteklemediğimiz (isteği değiştiren ya da çok özel) seçenekler: bu kurallar atlanır
const SKIP_OPTIONS = /^(redirect|redirect-rule|removeparam|queryprune|csp|replace|rewrite|popup|popunder|cname|header|permissions|urltransform|uritransform|badfilter|empty|mp4|denyallow|to|method|inline-script|inline-font|sitekey|genericblock|webrtc|rewrite)(=|$)/

// ---------- Alan adı yardımcıları ----------

// "a.b.example.co.uk" → "example.co.uk" (yaygın ikinci düzey uzantılar için yaklaşık hesap)
const SLD = new Set('co.uk org.uk ac.uk gov.uk com.tr net.tr org.tr gov.tr edu.tr com.au net.au org.au co.jp ne.jp or.jp co.nz co.za com.br com.mx com.ar com.cn com.hk com.tw co.kr co.in co.id com.sg com.my com.ua com.pl co.il'.split(' '))
export function siteOf(host: string): string {
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host
  const parts = host.split('.')
  if (parts.length <= 2) return host
  const last2 = parts.slice(-2).join('.')
  return SLD.has(last2) ? parts.slice(-3).join('.') : last2
}

const hostOf = (url: string) => {
  const m = url.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^:/?#]+)/i)
  return m ? m[1].toLowerCase() : ''
}

// host kendisi ya da bir alt alan adı mı?
const under = (host: string, domain: string) => host === domain || (host.endsWith(domain) && host[host.length - domain.length - 1] === '.')

function* suffixes(host: string) {
  let h = host
  for (;;) {
    yield h
    const i = h.indexOf('.')
    if (i < 0) return
    h = h.slice(i + 1)
  }
}

// ---------- Ağ kuralları ----------

interface NetRule {
  exception: boolean
  important: boolean
  types: number
  party: 0 | 1 | 3 // 0 fark etmez, 1 birinci taraf, 3 üçüncü taraf
  include?: string[] // domain= (sayfanın alan adı)
  exclude?: string[]
  host?: string // saf alan adı kuralı ise
  pattern?: string
  matchCase?: boolean
  re?: RegExp | null
  page?: 'document' | 'elemhide' | 'generichide' // sayfa düzeyindeki istisnalar
}

const BAD_TOKENS = new Set(['http', 'https', 'www', 'com', 'net', 'org', 'html', 'js', 'png', 'jpg', 'gif', 'php'])

function compile(rule: NetRule): RegExp | null {
  try {
    let p = rule.pattern!
    let src = ''
    if (p.startsWith('||')) {
      src = '^[a-z][a-z0-9+.-]*:\\/+(?:[^\\/?#]*\\.)?'
      p = p.slice(2)
    } else if (p.startsWith('|')) {
      src = '^'
      p = p.slice(1)
    }
    let end = ''
    if (p.endsWith('|')) {
      end = '$'
      p = p.slice(0, -1)
    }
    for (const ch of p) {
      if (ch === '*') src += '.*'
      else if (ch === '^') src += '(?:[^\\w.%-]|$)'
      else src += ch.replace(/[.+?${}()|[\]\\/]/g, '\\$&')
    }
    return new RegExp(src + end, rule.matchCase ? '' : 'i')
  } catch {
    return null
  }
}

// Kalıptaki, adresteki bir kelimeyle birebir eşleşmesi gereken en uzun kelime
function tokenOf(pattern: string): string {
  const p = pattern.toLowerCase()
  const startAnchored = p.startsWith('|')
  const body = p.replace(/^\|\|?/, '')
  const endAnchored = body.endsWith('|')
  let best = ''
  for (const m of body.matchAll(/[a-z0-9%]{2,}/g)) {
    const t = m[0]
    const i = m.index!
    const before = i === 0 ? (startAnchored ? '|' : '') : body[i - 1]
    const after = i + t.length === body.length ? (endAnchored ? '|' : '') : body[i + t.length]
    if (!before || before === '*' || !after || after === '*') continue // parçalı olabilir, güvenli değil
    if (BAD_TOKENS.has(t)) continue
    if (t.length > best.length) best = t
  }
  return best
}

// ---------- Gizleme (kozmetik) kuralları ----------

const PROCEDURAL = /:(has-text|-abp-|matches-css|matches-path|matches-attr|matches-media|xpath|upward|remove|style|watch-attr|min-text-length|others|shadow|if|if-not|nth-ancestor|contains)\b|:-abp|\+js\(|^\^/

// ---------- Motor ----------

export class FilterEngine {
  private hostRules = new Map<string, NetRule[]>()
  private tokenRules = new Map<string, NetRule[]>()
  private anyRules: NetRule[] = []
  private pageRules: NetRule[] = []
  private specific = new Map<string, string[]>() // alan adı → seçiciler
  private specificExceptions = new Map<string, Set<string>>()
  private genericByKey = new Map<string, string[]>() // "#kimlik" / ".sınıf" → seçiciler
  private genericAlways: string[] = []
  private genericExceptions = new Set<string>()
  private genericNegated: { selector: string; exclude: string[] }[] = []
  networkCount = 0
  cosmeticCount = 0

  // Listeyi satır satır ekler. Uzun listelerde ana süreç donmasın diye arada nefes alır.
  async add(text: string) {
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      this.addLine(lines[i].trim())
      if (i % 4000 === 3999) await new Promise((r) => setImmediate(r))
    }
  }

  private addLine(line: string) {
    if (!line || line.startsWith('!') || line.startsWith('[')) return
    const cos = line.match(/^([^#\s]*)(##|#@#)(.+)$/)
    if (cos) return this.addCosmetic(cos[1], cos[2] === '#@#', cos[3])
    if (/#[?$%@]?[?$%]?#/.test(line)) return // genişletilmiş sözdizimleri: desteklenmiyor
    this.addNetwork(line)
  }

  private addCosmetic(domains: string, exception: boolean, selector: string) {
    if (PROCEDURAL.test(selector)) return
    const list = domains ? domains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean) : []
    const inc = list.filter((d) => !d.startsWith('~') && !d.includes('*'))
    const exc = list.filter((d) => d.startsWith('~')).map((d) => d.slice(1))
    if (list.length && !inc.length && !exc.length) return
    this.cosmeticCount++
    if (exception) {
      if (!inc.length) this.genericExceptions.add(selector)
      for (const d of inc) {
        const set = this.specificExceptions.get(d) ?? new Set()
        set.add(selector)
        this.specificExceptions.set(d, set)
      }
      return
    }
    if (inc.length) {
      for (const d of inc) {
        const arr = this.specific.get(d) ?? []
        arr.push(selector)
        this.specific.set(d, arr)
      }
      return
    }
    if (exc.length) return void this.genericNegated.push({ selector, exclude: exc })
    // Genel: ilk sınıf ya da kimliğe göre dizinle
    const key = selector.match(/^([#.])([\w-]+)(?=$|[\s.#[:>+~,])/)
    if (key && !selector.includes(',')) {
      const k = key[1] + key[2]
      const arr = this.genericByKey.get(k) ?? []
      arr.push(selector)
      this.genericByKey.set(k, arr)
    } else this.genericAlways.push(selector)
  }

  private addNetwork(line: string) {
    let exception = false
    if (line.startsWith('@@')) {
      exception = true
      line = line.slice(2)
    }
    let pattern = line
    let options = ''
    const dollar = line.lastIndexOf('$')
    if (dollar > 0) {
      pattern = line.slice(0, dollar)
      options = line.slice(dollar + 1)
    }
    if (/^\/.*\/$/.test(pattern)) return // düzenli ifade kuralları: desteklenmiyor
    const rule: NetRule = { exception, important: false, types: 0, party: 0 }
    let negTypes = 0
    for (const raw of options ? options.split(',') : []) {
      const opt = raw.trim().toLowerCase()
      if (!opt) continue
      if (SKIP_OPTIONS.test(opt)) return
      if (opt === 'important') rule.important = true
      else if (opt === 'match-case') rule.matchCase = true
      else if (opt === 'third-party' || opt === '3p' || opt === 'strict3p') rule.party = 3
      else if (opt === '~third-party' || opt === '1p' || opt === 'first-party' || opt === 'strict1p') rule.party = 1
      else if (opt === 'all') rule.types |= ALL
      else if (opt.startsWith('domain=') || opt.startsWith('from=')) {
        const ds = opt.slice(opt.indexOf('=') + 1).split('|')
        if (ds.some((d) => d.includes('/') || d.includes('*'))) return
        rule.include = ds.filter((d) => !d.startsWith('~'))
        rule.exclude = ds.filter((d) => d.startsWith('~')).map((d) => d.slice(1))
        if (!rule.include.length) delete rule.include
        if (!rule.exclude.length) delete rule.exclude
      } else if (exception && (opt === 'elemhide' || opt === 'ehide')) rule.page = 'elemhide'
      else if (exception && (opt === 'generichide' || opt === 'ghide')) rule.page = 'generichide'
      else if (opt.startsWith('~') && OPTION_TYPES[opt.slice(1)] !== undefined) negTypes |= OPTION_TYPES[opt.slice(1)]
      else if (OPTION_TYPES[opt] !== undefined) rule.types |= OPTION_TYPES[opt]
      else if (opt === 'specifichide' || opt === 'shide' || opt === 'stealth' || opt === 'content') return
      else return // bilinmeyen seçenek: kuralı yanlış uygulamaktansa atla
    }
    if (rule.types === T.document && exception) rule.page = 'document'
    if (rule.page) {
      if (!pattern && !rule.include) return
      rule.pattern = pattern || '*'
      this.pageRules.push(rule)
      return
    }
    if (!rule.types) rule.types = ALL
    if (negTypes) rule.types &= ~negTypes
    rule.types &= ALL // ana sayfa engellenmez (sayfa yerine boş ekran çıkardı)
    if (!rule.types) return
    if (!pattern || pattern === '*' || pattern.length < 3) return // her şeyi engelleyecek kadar geniş

    this.networkCount++
    // Saf alan adı kuralı: ||alan.adı^ ya da ||alan.adı/
    const pure = pattern.match(/^\|\|([a-z0-9.-]+)(\^|\/|\^\|)?$/i)
    if (pure && !rule.matchCase) {
      rule.host = pure[1].toLowerCase()
      const arr = this.hostRules.get(rule.host) ?? []
      arr.push(rule)
      this.hostRules.set(rule.host, arr)
      return
    }
    rule.pattern = pattern
    const token = tokenOf(pattern)
    if (token) {
      const arr = this.tokenRules.get(token) ?? []
      arr.push(rule)
      this.tokenRules.set(token, arr)
    } else this.anyRules.push(rule)
  }

  // ---------- Eşleştirme ----------

  private applies(rule: NetRule, url: string, type: number, pageHost: string, thirdParty: boolean) {
    if (!(rule.types & type)) return false
    if (rule.party === 3 && !thirdParty) return false
    if (rule.party === 1 && thirdParty) return false
    if (rule.include && !rule.include.some((d) => under(pageHost, d))) return false
    if (rule.exclude && rule.exclude.some((d) => under(pageHost, d))) return false
    if (rule.host) return true // alan adı eşleşmesi aranırken zaten sağlandı
    if (rule.re === undefined) rule.re = compile(rule)
    return !!rule.re && rule.re.test(url)
  }

  // Bir istek engellensin mi? pageUrl: sekmedeki sayfanın adresi
  match(url: string, electronType: string, pageUrl: string): boolean {
    const type = ELECTRON_TYPES[electronType] ?? T.other
    if (type === T.document) return false
    const host = hostOf(url)
    if (!host) return false
    const pageHost = hostOf(pageUrl) || host
    const thirdParty = siteOf(host) !== siteOf(pageHost)
    let blocked = false
    let important = false
    let excepted = false
    const visit = (rules: NetRule[] | undefined) => {
      if (!rules) return
      for (const r of rules) {
        if (r.exception ? excepted : blocked && (important || !r.important)) continue
        if (!this.applies(r, url, type, pageHost, thirdParty)) continue
        if (r.exception) excepted = true
        else {
          blocked = true
          if (r.important) important = true
        }
      }
    }
    for (const h of suffixes(host)) visit(this.hostRules.get(h))
    const lower = url.toLowerCase()
    for (const t of new Set(lower.split(/[^a-z0-9%]+/))) if (t.length >= 2) visit(this.tokenRules.get(t))
    visit(this.anyRules)
    return blocked && (important || !excepted)
  }

  // Sayfa düzeyindeki istisnalar (@@...$document / $elemhide / $generichide)
  pageException(pageUrl: string, kind: 'document' | 'elemhide' | 'generichide'): boolean {
    const host = hostOf(pageUrl)
    for (const r of this.pageRules) {
      if (r.page !== kind && !(kind === 'generichide' && r.page === 'elemhide') && r.page !== 'document') continue
      if (r.include && !r.include.some((d) => under(host, d))) continue
      if (r.exclude && r.exclude.some((d) => under(host, d))) continue
      if (r.re === undefined) r.re = compile(r)
      if (r.re?.test(pageUrl)) return true
    }
    return false
  }

  // Bir çerçeve için gizleme CSS'i: alan adına özel kurallar + sayfada bulunan sınıf/kimliklere ait genel kurallar
  cosmetics(frameUrl: string, ids: string[], classes: string[], includeAlways: boolean): string {
    const host = hostOf(frameUrl)
    if (!host || this.pageException(frameUrl, 'elemhide')) return ''
    const out = new Set<string>()
    const skip = new Set<string>()
    for (const h of suffixes(host)) {
      this.specific.get(h)?.forEach((s) => out.add(s))
      this.specificExceptions.get(h)?.forEach((s) => skip.add(s))
    }
    if (!this.pageException(frameUrl, 'generichide')) {
      for (const id of ids) this.genericByKey.get('#' + id)?.forEach((s) => out.add(s))
      for (const c of classes) this.genericByKey.get('.' + c)?.forEach((s) => out.add(s))
      if (includeAlways) {
        this.genericAlways.forEach((s) => out.add(s))
        for (const g of this.genericNegated) if (!g.exclude.some((d) => under(host, d))) out.add(g.selector)
      }
    }
    let css = ''
    // Her seçici ayrı kural: geçersiz bir seçici sadece kendini düşürür
    for (const s of out) if (!skip.has(s) && !this.genericExceptions.has(s)) css += `${s}{display:none!important}\n`
    return css
  }
}
