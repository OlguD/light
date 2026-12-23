// JSON görüntüleyici: application/json sayfalarını renkli ve katlanabilir gösterir.
// Tarayıcı tarafından sayfaya eklenir; sayfanın kendi koduyla karışmaz.

(() => {
  if (document.getElementById('hafif-json')) return
  const raw = document.body.innerText
  if (raw.length > 8_000_000) return // çok büyük yanıtları olduğu gibi bırak

  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return
  }

  const css = `
  html,body{margin:0;background:#0d0f14;color:#e6e8ee}
  #hafif-json{font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  #hafif-json .bar{position:sticky;top:0;display:flex;gap:6px;align-items:center;padding:10px 16px;background:rgba(13,15,20,.92);backdrop-filter:blur(12px);border-bottom:1px solid #1f232c;font:500 12.5px system-ui,sans-serif;z-index:1}
  #hafif-json .bar button{font:inherit;color:#c9cdd6;background:transparent;border:0;border-radius:6px;padding:6px 10px;cursor:pointer}
  #hafif-json .bar button:hover{background:#1c2029}
  #hafif-json .bar button.on{background:#2a3142;color:#fff}
  #hafif-json .bar .info{margin-left:auto;color:#7b8291}
  #hafif-json .tree{padding:14px 20px 40px}
  #hafif-json pre{margin:0;padding:14px 20px;white-space:pre-wrap;word-break:break-all}
  #hafif-json details{margin-left:18px}
  #hafif-json .tree>details{margin-left:0}
  #hafif-json summary{cursor:pointer;list-style:none;margin-left:-14px}
  #hafif-json summary::before{content:'▸';display:inline-block;width:14px;color:#5d6575;transition:transform .12s}
  #hafif-json details[open]>summary::before{transform:rotate(90deg)}
  #hafif-json details[open]>summary .peek{display:none}
  #hafif-json .row{margin-left:18px}
  #hafif-json .k{color:#8fb4ff}
  #hafif-json .s{color:#a5d98b}
  #hafif-json .n{color:#f2b56b}
  #hafif-json .b{color:#d79cf2}
  #hafif-json .z{color:#7b8291}
  #hafif-json .peek{color:#5d6575}
  #hafif-json .s a{color:inherit}
  `

  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }

  function value(v) {
    if (v === null) return el('span', 'z', 'null')
    if (typeof v === 'string') {
      const s = el('span', 's')
      if (/^https?:\/\/\S+$/.test(v)) {
        const a = el('a', '', JSON.stringify(v))
        a.href = v
        s.append(a)
      } else s.textContent = JSON.stringify(v)
      return s
    }
    if (typeof v === 'number') return el('span', 'n', String(v))
    if (typeof v === 'boolean') return el('span', 'b', String(v))
    return null
  }

  function node(key, v, last) {
    const comma = last ? '' : ','
    const label = (parent) => {
      if (key !== null) {
        parent.append(el('span', 'k', JSON.stringify(key)), ': ')
      }
    }
    const simple = value(v)
    if (simple) {
      const row = el('div', 'row')
      label(row)
      row.append(simple, comma)
      return row
    }
    const isArr = Array.isArray(v)
    const entries = isArr ? v.map((x, i) => [i, x]) : Object.entries(v)
    const [open, close] = isArr ? ['[', ']'] : ['{', '}']
    const d = el('details')
    d.open = true
    const sum = el('summary')
    label(sum)
    sum.append(open, el('span', 'peek', ` ${entries.length} ${isArr ? 'öğe' : 'alan'} ${close}${comma}`))
    d.append(sum)
    entries.forEach(([k, x], i) => d.append(node(isArr ? null : k, x, i === entries.length - 1)))
    d.append(el('div', '', close + comma))
    return d
  }

  const root = el('div')
  root.id = 'hafif-json'
  const style = el('style')
  style.textContent = css

  const bar = el('div', 'bar')
  const prettyBtn = el('button', 'on', 'Biçimli')
  const rawBtn = el('button', '', 'Ham')
  const copyBtn = el('button', '', 'Kopyala')
  const size = raw.length > 1024 ? `${(raw.length / 1024).toFixed(1)} KB` : `${raw.length} B`
  bar.append(prettyBtn, rawBtn, copyBtn, el('span', 'info', `JSON · ${size}`))

  const tree = el('div', 'tree')
  tree.append(node(null, data, true))
  const pre = el('pre', '', JSON.stringify(data, null, 2))
  pre.style.display = 'none'

  prettyBtn.onclick = () => {
    tree.style.display = ''
    pre.style.display = 'none'
    prettyBtn.className = 'on'
    rawBtn.className = ''
  }
  rawBtn.onclick = () => {
    tree.style.display = 'none'
    pre.style.display = ''
    rawBtn.className = 'on'
    prettyBtn.className = ''
  }
  copyBtn.onclick = async () => {
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
    copyBtn.textContent = 'Kopyalandı'
    setTimeout(() => (copyBtn.textContent = 'Kopyala'), 1400)
  }

  root.append(bar, tree, pre)
  document.head.append(style)
  document.body.replaceChildren(root)
})()
