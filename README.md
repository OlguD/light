<p align="center"><img src="build/icon.png" width="96" alt="Hafif simgesi" /></p>

<h1 align="center">Hafif</h1>

<p align="center">Tarayıcı dediğin bu kadar: eklentiler, gizli pencere ve geliştirici araçları.<br />Reklam engelleyici, VPN ve Tor içinde. Gerisi kapıda.</p>

<p align="center"><a href="https://olgud.github.io/light/">Tanıtım sayfası</a> · <a href="https://github.com/OlguD/light/releases/latest">Son sürüm</a></p>

![Hafif'te açık bir sayfa](site/img/sayfa.webp)

## İndir

| Sistem | Dosya |
|---|---|
| macOS (Apple Silicon) | [Hafif-mac-arm64.dmg](https://github.com/OlguD/light/releases/latest/download/Hafif-mac-arm64.dmg) |
| Windows 10/11 (64 bit) | [Hafif-Setup-x64.exe](https://github.com/OlguD/light/releases/latest/download/Hafif-Setup-x64.exe) |
| Linux (64 bit) | [AppImage](https://github.com/OlguD/light/releases/latest/download/Hafif-linux-x86_64.AppImage) · [.deb](https://github.com/OlguD/light/releases/latest/download/Hafif-linux-amd64.deb) |

**macOS:** Hafif henüz Apple imzalı değil. İlk açılışta uyarı çıkınca Tamam de, sonra Sistem Ayarları › Gizlilik ve Güvenlik'te "Yine de Aç"a bas. Yeni sürüm çıkınca Hafif haber verir ve indirir.
**Windows / Linux (AppImage):** Güncellemeler arka planda iner, yeniden başlatınca kurulur.

## Kaynaktan çalıştırma

```bash
npm install
npm start          # geliştirme
npm run dist       # bu sistem için kurulum paketi (release/ klasörüne)
```

Sayfaları Chromium motoru çizer (Electron üzerinden); bu proje etrafındaki kabuk ve özellikler.

## Sürüm yayınlama

`package.json` içindeki sürümü artırıp main'e göndermek yeterli:

```bash
npm version patch --no-git-tag-version   # 0.1.0 → 0.1.1
git commit -am "Hafif 0.1.1" && git push
```

GitHub Actions sürümü açar, üç sistem için paketleri derleyip Releases'a yükler (`.github/workflows/release.yml`). Tanıtım sayfası `site/` klasöründen GitHub Pages'e yayınlanır (`pages.yml`).

## Kısayollar (Mac'te ⌘, Windows/Linux'ta Ctrl)

| Kısayol | İş |
|---|---|
| ⌘T / ⌘W | Yeni sekme / sekmeyi kapat |
| ⌘⇧T | Kapatılan sekmeyi geri aç |
| ⌘F | Sayfada bul (↵ sonraki, ⇧↵ önceki) |
| ⌘L / ⌘K | Adres / komut paneli (sekme de bulur) |
| ⌘E | Araçlar paneli |
| ⌘N / ⌘⇧N | Yeni pencere / gizli pencere |
| ⌘\ | Bölünmüş ekran |
| ⌘⇧M | Telefon önizleme |
| ⌘⇧S / ⌘⌥⇧S | Ekran görüntüsü / tam sayfa (panoya + İndirilenler) |
| ⌘⌥1 / 2 / 3 | Ortam geçişi (ör. Yerel / Test / Canlı) |
| ⌘⇧⌫ | Bu sitenin çerez, önbellek ve depolamasını sil |
| ⌘⇧L | Sekmeler üstte / yanda |
| ⌥⌘I veya F12 | Geliştirici araçları |
| ⌘D | Yer imi ekle / çıkar |
| ⌘P | Yazdır |
| ⌥⌘V | VPN |
| ⌥⌘P | Şifreler |
| ⌥⇧⌘N | Tor penceresi |
| Ctrl+Tab, ⌘1…⌘9 | Sekmeler arası geçiş |

## Kalkan (reklam ve izleyici engelleyici)

Varsayılan olarak açık. EasyList, EasyPrivacy ve uBlock Origin listelerini kullanır (Ghostery'nin açık kaynak motoru);
hem istekleri keser hem de sayfadaki reklam kutularını gizler. Listeler ilk açılışta indirilir ve haftada bir yenilenir.
Adres çubuğunun yanındaki kalkan simgesi bu sayfada kaç şeyin engellendiğini gösterir; tıklayınca site bazında ya da tamamen kapatabilirsin.

## Sekmeler

- **Oturum:** Kapatıp açınca pencereler ve sekmeler geri gelir. Sadece son baktığın sekme yüklenir, diğerleri tıklayınca.
- **Sabitlenmiş sekmeler:** Sekmeye sağ tıkla → Sekmeyi sabitle. Başta küçük bir simge olarak durur.
- **Sekme uyutma:** Bir süredir bakmadığın sekmeler bellekten atılır (varsayılan 30 dk, Araçlar'dan değişir). Ses çalan sekmeler uyutulmaz.
- **Geçmiş:** ⌘K / ⌘L'de yazarken daha önce girdiğin adresler önerilir. Gizli pencereler kaydedilmez.

## Geliştirici modu

Varsayılan olarak kapalı; kapalıyken Yerel/Test/Canlı düğmeleri, cihaz önizleme, site verisini temizleme ve geliştirici araçları satırı görünmez.
Araçlar (⌘E) → Pencere → Geliştirici modu ile açılır. Kısayollar (F12, ⌥⌘I) her zaman çalışır.

## VPN

Araç çubuğundaki küre simgesi ya da ⌥⌘V. Açıkken tarayıcının bütün trafiği (normal ve gizli pencereler, DNS dahil) tünelden geçer; simgede çıkış ülkesi görünür.

- **Cloudflare WARP (ücretsiz):** WARP uygulamasını kur, Ayarlar › Gelişmiş › Proxy'yi yapılandır'dan yerel proxy'yi aç (port 40000), bağlantı modunu "WARP yerel proxy üzerinden" yap. Hafif `127.0.0.1:40000`'e bağlanır ve trafiğin gerçekten WARP'tan çıktığını doğrular.
- **Kendi proxy'm:** `socks5://sunucu:1080` ya da `http://kullanıcı:şifre@sunucu:8080`. Ücretli bir VPN'in SOCKS5 adresi buraya girilir.
- Tünel koparsa sayfalar doğrudan açılmaz (gerçek IP sızmaz); WebRTC yalnızca tünel üzerinden çalışır. `localhost` her zaman doğrudan açılır.
- Sadece tarayıcıyı kapsar, bilgisayardaki diğer uygulamalar etkilenmez.

## Şifreler

Giriş yapınca Hafif kaydetmeyi sorar; giriş alanına tıklayınca kayıtlı hesapları gösterir. Kasa sistem anahtarlığıyla (macOS Anahtar Zinciri, Windows DPAPI, Linux Secret Service) şifrelenip `sifreler.bin` dosyasında tutulur.

- Şifre sayfaya sadece kullanıcı menüden bir hesabı gerçekten tıklayınca ve sadece kaydedildiği siteye gider; sayfanın kendi kodu menüye erişemez.
- Panelde (⌥⌘P) şifreyi göstermek ve kopyalamak için Mac'te Touch ID sorulur; kopyalanan şifre 30 sn sonra panodan silinir.
- Gizli pencerede kaydetme sorulmaz, Tor penceresinde şifre özelliği hiç çalışmaz.
- Chrome, Edge ve Brave'in "şifreleri dışa aktar" CSV dosyası içe aktarılabilir; dışa aktarma da aynı biçimdedir.
- Linux'ta GNOME Keyring ya da KWallet yoksa kasa kapalı kalır (şifreler düz metne yakın saklanmasın diye).

## Yer imleri ve aktarma

⌘D ya da adres çubuğundaki yıldızla eklenir; komut panelinde (⌘K) aranır. Araçlar › Başka tarayıcıdan aktar: Chrome, Brave, Edge ve Arc profillerinden yer imleri ve geçmiş okunur (tarayıcı açıkken de çalışır).

## Varsayılan tarayıcı ve güncellemeler

Araçlar › Varsayılan tarayıcı yap. Windows'ta sistem ayarları açılır, oradan Hafif seçilir. Hafif tek örnek çalışır; dışarıdan tıklanan bağlantılar açık pencerede yeni sekme olur.

## Tor penceresi

Dosya › Yeni Tor Penceresi (⌥⇧⌘N) ya da Araçlar panelinden. Trafik Tor ağında üç gönüllü sunucudan geçer; siteler gerçek IP adresini, internet sağlayıcısı da girilen siteleri görmez.

- **Kurulum gerekmez:** İlk açılışta Tor Expert Bundle torproject.org'dan indirilir ve Tor Browser Developers anahtarıyla (`EF6E 286D DA85 EA2A 4BA7 DE68 4E2C 6E87 9329 8290`) imzası doğrulanır. İmza tutmazsa kurulmaz. Paket uygulamanın kullanıcı klasöründe `tor/` altında durur.
- Tor bağlanana kadar hiçbir istek dışarı çıkmaz; bu sırada girilen adres bağlanınca açılır.
- Panelde devre (giriş, orta, çıkış sunucusu ve ülkeleri), çıkış ülkesi seçimi ve **Yeni kimlik** (yeni devre + çerezlerin silinmesi) var.
- WebRTC kapalı, konum/kamera/bildirim izinleri hiç verilmez, tarayıcı kendini İngilizce Windows Chrome olarak tanıtır.
- Son Tor penceresi kapanınca tor süreci durur ve pencerenin bütün verisi silinir.
- Sistemde kurulu bir tor kullanmak için: `HAFIF_TOR_BIN=/yol/tor npm start`.
- Sınırı: IP ve konum gizlenir, ama Tor Browser kadar parmak izi koruması yoktur. Hayati anonimlik gereken işlerde Tor Browser kullanılmalı.

## Yeni sekme

Saat, en sık girdiğin 8 site (geçmişten, gizli pencereler hariç) ve altında Kalkan'ın haftalık özeti:
bu hafta engellenen reklam ve izleyici sayısı, yaklaşık indirilmeyen veri ve uyutulan sekmelerin boşalttığı bellek.
Veriler `istatistik.json` ve `gecmis.json` dosyalarında, uygulamanın kullanıcı klasöründe tutulur.

## Ortamlar

Araçlar (⌘E) → Ortam → Düzenle. Bir projenin localhost, test ve canlı adreslerini gir.
O adreslerden birindeyken tek tıkla diğerine geçersin; sayfa yolu ve parametreler korunur.
Ayarlar `ayarlar.json` dosyasında, uygulamanın kullanıcı klasöründe tutulur.

## JSON

`application/json` dönen her adres otomatik olarak renkli, katlanabilir görünür. "Ham" ile orijinal metne, "Kopyala" ile biçimli hâline ulaşırsın.

## Dosyalar

| Dosya | İş |
|---|---|
| `src/main.ts` | Giriş: pencereleri, oturumları, eklentileri bağlar |
| `src/tabs.ts` | Pencere, sekmeler, yerleşim, bölünmüş ekran, cihaz önizleme |
| `src/tools.ts` | Site rengi, site verisini silme, tam sayfa görüntü, JSON ve kaydırma çubuğu |
| `src/settings.ts` | Ayarlar (düzen, ortamlar, Kalkan, uyutma) |
| `src/passwords.ts` / `src/pw-preload.ts` | Şifre kasası ve sayfadaki doldurma / kaydetme betiği |
| `src/bookmarks.ts` / `src/importer.ts` | Yer imleri, Chrome/Brave/Edge/Arc'tan aktarma |
| `src/updater.ts` | Güncellemeler (GitHub Releases) |
| `src/tor.ts` | Tor: indirme, imza doğrulama, süreç ve control port (devre, yeni kimlik, çıkış ülkesi) |
| `src/vpn.ts` | VPN: proxy tüneli, bağlantı doğrulama, IP sızıntı koruması |
| `ui/vpn-map.js` | VPN ve Tor panellerindeki noktalı dünya haritası (dotted-map, MIT) |
| `src/adblock.ts` | Kalkan: reklam ve izleyici engelleyici |
| `src/history.ts` | Geçmiş ve öneriler |
| `src/restore.ts` | Oturumu kaydet / geri yükle |
| `src/stats.ts` | Yeni sekmedeki istatistikler |
| `src/sessions.ts` | Normal / gizli oturum, site izinleri |
| `src/extensions.ts` | Chrome eklenti desteği ve Web Store |
| `src/menu.ts` | Menü ve kısayollar |
| `src/preload.ts` | Arayüz ile ana süreç arasındaki köprü |
| `src/ui.ts`, `ui/` | Cam arayüz, komut paneli, araçlar paneli |

Arayüz fontu Instrument Sans (SIL Open Font License), `ui/fonts` içinde gelir.
