// Sayfa açılamayınca boş ekran yerine nedenini ve "Tekrar dene" düğmesini gösterir.
// Chromium'un boş hata belgesinin içine çizilir; adres çubuğunda istenen adres kalır.

const REASONS: [RegExp, string, string][] = [
  [/NAME_NOT_RESOLVED|NAME_RESOLUTION/, 'Site bulunamadı', 'Adresi doğru yazdığını kontrol et.'],
  [/INTERNET_DISCONNECTED|NETWORK_CHANGED/, 'İnternet bağlantısı yok', 'Wi-Fi ya da kablo bağlantını kontrol et.'],
  [/PROXY|SOCKS|TUNNEL/, 'Proxy ya da VPN üzerinden ulaşılamadı', 'Tünel çalışmadığı için sayfa açılmadı; VPN panelinden durumu kontrol et.'],
  [/CONNECTION_REFUSED/, 'Site bağlantıyı kabul etmedi', 'Sunucu çalışmıyor olabilir.'],
  [/TIMED_OUT/, 'Site yanıt vermedi', 'Bağlantı zaman aşımına uğradı.'],
  [/CERT_|SSL/, 'Güvenli bağlantı kurulamadı', 'Sitenin sertifikası geçersiz. Bilgilerin çalınmasın diye sayfa açılmadı.'],
  [/BLOCKED_BY/, 'Sayfa engellendi', 'Bu adres bir engelleme kuralına takıldı.'],
]

export function errorPageCode(url: string, error: string) {
  const [, title, hint] = REASONS.find(([re]) => re.test(error)) ?? [null, 'Sayfa açılamadı', 'Biraz sonra tekrar dene.']
  const data = JSON.stringify({ url, error, title, hint })
  return `(() => {
    const d = ${data}
    document.title = d.title
    document.documentElement.style.cssText = 'height:100%;background:#0b0c10'
    document.body.style.cssText = 'margin:0;height:100%;display:grid;place-items:center;background:#0b0c10;color:#f2f3f6;font:15px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif'
    const el = (tag, css, text) => Object.assign(document.createElement(tag), { textContent: text ?? '', style: css })
    const box = el('div', 'max-width:460px;padding:24px')
    const retry = el('a', 'display:inline-block;margin:18px 0 22px;padding:8px 16px;border-radius:8px;background:#2d63d8;color:#fff;text-decoration:none', 'Tekrar dene')
    retry.href = d.url
    box.append(
      el('h1', 'font-size:22px;font-weight:600;margin:0 0 6px', d.title),
      el('div', 'color:#a6acb8', d.hint),
      el('div', 'color:#a6acb8;margin-top:10px;word-break:break-all', d.url.slice(0, 300)),
      retry,
      el('div', 'color:#727988;font-size:12px', d.error),
    )
    document.body.replaceChildren(box)
  })()`
}
