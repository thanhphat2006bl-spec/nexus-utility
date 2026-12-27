<div align="center">

<!-- Animated Header Banner -->
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:4f46e5,50:7c3aed,100:0ea5e9&height=210&section=header&text=Cahit%20Projects%20Orb&fontSize=46&fontColor=ffffff&fontAlignY=38&desc=Isolated%20Multi-Account%20Discord%20Quest%20%26%20Profile%20Manager&descSize=17&descAlignY=60&animation=fadeIn" width="100%" alt="Cahit Projects Orb Banner" />

<p>
  <img src="src/renderer/assets/icon.png" alt="Cahit Projects Orb Icon" width="108" height="108" />
  &nbsp;&nbsp;&nbsp;
  <img src="src/renderer/assets/orb-animated.gif" alt="Animated Discord Orb" width="108" />
</p>

<!-- Animated Typing Summary -->
<img src="https://readme-typing-svg.demolab.com?font=Inter&weight=600&size=18&duration=2600&pause=1100&color=818CF8&center=true&vCenter=true&width=720&lines=Multi-Account+Isolated+Discord+Quest+Manager;Live+Banner+Quest+Cards+%26+Animated+Gradient+UI;Anti-Spam+Rate-Limit+Guards+%284%2F24h+%E2%80%A2+12m+Gap%29;Optional+Auto-Claim+%28Off+by+Default%29+%26+Platform+Mapping;Zero+Telemetry+%E2%80%A2+Local+DPAPI+Encryption+%E2%80%A2+MIT+License" alt="Feature Typing Animation" />

<br />

<!-- Badges -->
<p>
  <img src="https://img.shields.io/badge/version-1.0.0-4f46e5?style=for-the-badge&logo=electron&logoColor=white" alt="Version" />
  <img src="https://img.shields.io/badge/license-MIT-10b981?style=for-the-badge" alt="MIT License" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0ea5e9?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/launcher-Rust%20Portable-f97316?style=for-the-badge&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/tests-50%2F50%20JS%20%7C%203%2F3%20Rust-7c3aed?style=for-the-badge" alt="Tests" />
  <img src="https://img.shields.io/badge/telemetry-ZERO-14b8a6?style=for-the-badge" alt="Zero Telemetry" />
</p>

<!-- Quick Jump -->
<p>
  <a href="#-türkçe"><b>🇹🇷 Türkçe</b></a> &nbsp;·&nbsp;
  <a href="#-english"><b>🇬🇧 English</b></a> &nbsp;·&nbsp;
  <a href="#-desteklenen-görevler--supported-quests"><b>🎮 Görevler / Quests</b></a> &nbsp;·&nbsp;
  <a href="#-hız-sınırı-ve-spam-koruması--rate-limits"><b>🛡️ Korumalar</b></a> &nbsp;·&nbsp;
  <a href="#-güvenlik--security"><b>🔒 Güvenlik</b></a> &nbsp;·&nbsp;
  <a href="#-kurulum--derleme--build"><b>⚙️ Kurulum</b></a>
</p>

</div>

---

## 🇹🇷 Türkçe

**Cahit Projects Orb**, her Discord hesabı için izole bir istemci profili oluşturan, canlı banner'lı görev kartlarına sahip, çok dilli bir masaüstü **Discord görev ve profil yönetim** uygulamasıdır.

### ✨ Öne Çıkan Özellikler
- **Çoklu Hesap İzolasyonu:** Her hesap kendi profil klasörü, yerel hata ayıklama portu (`9002+`), kimlik kilidi (`discordId` doğrulaması) ve ayrı görev sırasıyla çalışır.
- **Toplu Hesap Kontrolleri:** 2+ hesapta sol menüden *Hepsini Sırala*, *Hepsini Duraklat*, *Hepsini Başlat*, *Hepsini Temizle*.
- **Otomatik Ödül Toplama (`autoClaim`):** **Varsayılan olarak kapalıdır** (`false`). İsteğe bağlı açıldığında tamamlanmış ve alınmamış ödülleri oturum başına görev başına en fazla 1 kez toplamayı dener; platform eşlemesini (`PlayStation = 3`, `Xbox = 2`, diğerleri `0`) otomatik yapar. CAPTCHA istenirse sıra duraklatılır ve **Discord Penceresini Aç** butonuyla elle çözülür.
- **Otomatik Sıraya Alma (`autoQueueNew`):** **Varsayılan olarak kapalıdır** (`false`). İstemeyen kullanıcılar için uygulama siz başlatmadan hiçbir görev kabul etmez.
- **Zengin Canlı Görev Kartları (2 Sütunlu Izgara):**
  - Doğrudan Discord CDN üzerinden görev **banner'ı** ve **uygulama ikonu**.
  - Ödül adı, **Küre (Orbs)** miktarı ve **Nitro bonus** rozeti.
  - Görev türü, **bitiş süresi geri sayımı**, kabul/ödül durum rozetleri (`Kabul edildi`, `Ödül Hazır`, `✓ Alındı`).
  - Bölge kısıtlı görevlerde **VPN hedef ülke ve bayrak** göstergesi (`US → DE → GB → CA → FR`).
  - Yerinde güncellenen (`DOM thrashing` olmadan) canlı ilerleme çubuğu ve kalan süre.
- **VPN Bölünmüş Tünelleme (Split Tunneling) Rehberi:** `Orb Farmer.exe` ve `DiscordCanary.exe` yollarını tek tıkla kopyalama, klasörde açma, Kaspersky/ProtonVPN/NordVPN/WARP adımları ve canlı **IP / Ülke kontrolü**.
- **Görev Gizleme & Yoksayma Listesi (`ignoredQuests`):** Her görev kartındaki *Gizle* butonuyla istemediğiniz görevleri gizleyin; gizlenen görevler sıraya alınmaz ve *Gizlenen* sekmesinden tek tıkla geri getirilebilir.
- **Güvenli Mod Göstergesi & Platform Filtreleri:** Görev araç çubuğunda canlı `Güvenli Mod: X/4 · 12 dk ara` sayacı ve *Konsol* dahil platform filtreleri (`Tümü`, `Desteklenen`, `Sadece Orb`, `Video`, `Oyun`, `Konsol`, `Tamamlanan`, `Gizlenen`).
- **Hesap Grupları & Canlı Toplam Orbs:** Hesapları gruplara ayırın, sadece seçili grubu başlatın / duraklatın / temizleyin (20 sn kaydırmalı). Tüm hesapların toplam Orbs bakiyesi, grup toplam Orbs ve hesap bakiyesi tıklamadan üstte sürekli görünür.
- **Global Görevler & VPN Bölge Listesi (`api.discordquest.com`):** Sol menüdeki *🌍 Global Görevler* penceresi **bağlı ülke / VPN tespiti** (`Şu an bu ülkedesin` + SVG bayrak + tek tıkla filtreleme), açılır/kapanır **Görev İstatistikleri Paneli** (toplam/aktif/süresi dolan, ülke dağılımı, görev türü çubukları), aynı görevin ülke varyantlarını **`N Bölge Stack`** altında gruplama ve 3 sütunlu banner kartları sunar.
- **Ödüller, Rozetler & Profil Araçları:** Hesap banner'lı vitrin kartı, hareketli avatar (`a_` GIF + hover efekti), kopyalanabilir Kullanıcı ID rozeti, şifreli yerel hediye kodu arşivi (`safeStorage`/DPAPI), HypeSquad ve Orbs rozet yönetimi, Orbs bakiye geçmişi ve tamamen yerel profil GIF oluşturma.
- **Modern & Kasmayan Arayüz:** İndigo / mor / camgöbeği geçişli animasyonlu tema, yerel animasyonlu Discord Orb logosu, sıfır ağır `backdrop-filter: blur`, `prefers-reduced-motion` desteği ve **10 dil** (TR, EN, RU, ZH, ES, PT, DE, FR, PL, UK).

---

## 🇬🇧 English

**Cahit Projects Orb** is a multi-language desktop **Discord quest and profile manager** with per-account isolated client profiles, rich live banner quest cards, strict anti-spam rate-limit guards, and zero third-party telemetry.

### ✨ Highlights
- **Per-Account Isolation:** Every account runs in its own profile folder, local CDP port (`9002+`), strict `discordId` lock, and independent quest queue.
- **Batch Multi-Account Controls:** When 2+ accounts are added, the sidebar exposes *Queue All*, *Pause All*, *Resume All*, and *Clear All*.
- **Optional Auto-Claim (`autoClaim`):** **Disabled by default** (`false`). When explicitly enabled, it attempts to claim pending completed rewards at most once per quest per session with automatic platform mapping (`PlayStation = 3`, `Xbox = 2`, others `0`). On CAPTCHA verification, the queue pauses and surfaces an **Open Discord Window** button so you can complete verification manually.
- **Optional Auto-Queue (`autoQueueNew`):** **Disabled by default** (`false`). Nothing is enrolled until you choose to run it.
- **Rich Live Quest Cards (2-Column Grid):**
  - Quest **banner** and **app icon** loaded from Discord's official quest CDN path.
  - Reward name, **Orbs** payout, and **Nitro bonus** badge.
  - Task type label, **expiry countdown**, and state badges (`Enrolled`, `Claimable`, `✓ Claimed`).
  - **VPN target country & flag** badges for region-locked quests (`US → DE → GB → CA → FR`).
  - Flicker-free in-place progress bar and remaining-time updates (no full table rebuilds).
- **VPN Split Tunneling Guide:** One-click path copy, reveal in Explorer, setup steps for Kaspersky / ProtonVPN / NordVPN / WARP, and a live **IP / Country check**.
- **Quest Ignore / Hide List (`ignoredQuests`):** Hide unwanted quests per account with one click; ignored quests are skipped by the queue and can be restored anytime from the *Gizlenen* tab.
- **Safety Indicator & Platform Filters:** Live `Güvenli Mod: X/4 · 12 dk ara` daily cap pill and platform filters including *Konsol* (`Xbox`/`PlayStation`).
- **Account Groups & Live Total Orbs:** Organize accounts into groups and start / pause / clear a single group (with 20s stagger). Total Orbs across all accounts, per-group Orbs, and per-account balances are always visible without clicking.
- **Global Quests & VPN Region Breakdown (`api.discordquest.com`):** The sidebar *🌍 Global Görevler* dialog includes **current country / VPN detection** (with inline SVG flag & one-click filter), a collapsible **Quest Statistics Panel** (total/active/expired counts, country distribution, task-type bars), **`N Bölge Stack`** variant grouping, and 3-column banner cards.
- **Rewards, Badges & Profile Tools:** Account banner showcase card, animated avatar (`a_` GIF + hover effect), copyable User ID pill, locally encrypted gift-code archive (`safeStorage`/DPAPI), HypeSquad & Orbs badge management, Orbs balance history, and fully local profile GIF generation.
- **Smooth, Lag-Free UI:** Indigo / violet / cyan gradient animations, embedded animated Discord Orb logo, zero heavy `backdrop-filter: blur`, `prefers-reduced-motion` support, and **10 languages** (TR, EN, RU, ZH, ES, PT, DE, FR, PL, UK).

---

## 🎮 Desteklenen Görevler / Supported Quests

| Görev Tipi / Task Type | Açıklama (TR) | Description (EN) | Durum / Status | Gereksinim / Notes |
| :--- | :--- | :--- | :---: | :--- |
| `WATCH_VIDEO` | Video izleme görevi | Watch video quest | ✅ Otomatik / Auto | İlerleme her `20 sn` (`video-progress`) |
| `WATCH_VIDEO_ON_MOBILE` | Mobil video izleme görevi | Watch video on mobile | ✅ Otomatik / Auto | İlerleme her `20 sn` |
| `PLAY_ACTIVITY` | Etkinlik oynama görevi | Play Activity quest | ✅ Otomatik / Auto | Bir ses kanalında olmanız gerekir / Requires voice channel |
| `PLAY_ON_DESKTOP` | Masaüstü oyun görevi | Play on desktop | ✅ Otomatik / Auto | `RunningGameStore` kancası + `35 sn` heartbeat |
| `PLAY_ON_DESKTOP_V2` | Masaüstü oyun görevi | Play on desktop | ✅ Otomatik / Auto | `RunningGameStore` kancası + `35 sn` heartbeat |
| `STREAM_ON_DESKTOP` | Masaüstü yayın görevi | Stream on desktop | ✅ Otomatik / Auto | Ses kanalı + yayın oturumu gerekir / Requires voice channel |
| `PLAY_ON_PLAYSTATION` / `XBOX` | Konsol görevleri | Console quests | ✅ Platform eşlemeli | Ödül platformu otomatik eşlenir (`PS=3`, `Xbox=2`) |
| `ACHIEVEMENT_IN_ACTIVITY` | Etkinlik başarımı | Activity achievement | ⚠️ Elle / Manual | Discord içinde elle tamamlanmalıdır |

> **Sıralama Önceliği / Queue Priority:** Ayarlar ekranından sürükleyip bırakarak özelleştirilebilir (varsayılan: **Ödül → Hız → Tarih** / *Reward → Speed → Date*). VPN gerektiren görevler otomatik olarak sıranın sonuna bırakılır.

---

## 🛡️ Hız Sınırı ve Spam Koruması / Rate Limits

| Ayar / Setting | Değer / Value | Amaç / Purpose |
| :--- | :---: | :--- |
| `MAX_DAILY_ENROLLMENTS` | **4 / 24 saat** | Günlük görev kabul spamını sınırlar / Caps daily enrollments |
| `DRIP_MIN_INTERVAL` | **12 dk / 12 min** | İki görev kabulü arası minimum bekleme / Gap between enrollments |
| `DRIP_POLL_INTERVAL` | **30 sn / 30 s** | Sıra kontrol aralığı / Queue poll cadence |
| `pollInterval` | **15 sn / 15 s** | İstemci durum yoklama aralığı / State poll interval |
| `intervalMs` | **5 sn / 5 s** | Aktif görev içi doğrulama okuması / In-quest read check |
| `video-progress` | **20 sn / 20 s** | Video ilerleme isteği aralığı / Video progress cadence |
| `heartbeat` | **35 sn / 35 s** | Oyun/Yayın/Etkinlik heartbeat aralığı / Heartbeat cadence |
| `429` / `401` / `403` / CAPTCHA | **Otomatik Duraklat** | Sırayı hemen durdurur, `retry_after` süresine uyar |
| `autoQueueNew` / `autoClaim` | **Kapalı (`false`)** | Varsayılan güvenli mod / Safe defaults |
| `badgeVariety` / `badgeTime` | **Kapalı (`false`)** | Rozet kasma varsayılan olarak kapalı / Disabled by default |

> **Önemli / Important Notice:** Bu korumalar gereksiz ve aşırı API isteklerini azaltır; ancak Discord'un Kullanım Koşulları otomasyon araçlarını yasaklayabilir ve hesap kısıtlaması/uyarısı riski her zaman kullanıcıya aittir. Uyarı almış bir hesapta otomasyon kullanmamanız önerilir.

---

## 🔒 Güvenlik / Security

- **Zero Telemetry / Sıfır Telemetri:** Uygulama tamamen yerel çalışır; herhangi bir harici telemetri, duyuru yoklaması veya hata raporu göndermez (`automaticErrorReports: false`).
- **No Hardcoded Secrets:** Kaynak kodda, `app.asar` içinde veya masaüstü paketinde sabit token, API anahtarı veya webhook bulunmaz.
- **Strict Renderer Isolation:** `contextIsolation: true`, `nodeIntegration: false`, sıkı CSP (`script-src 'self'`), `innerHTML` kaçış koruması (`esc()`) ve kısıtlanmış `app:openFolder` / `app:openExternal` izin listesi.
- **Local Encrypted Storage:** Hesap oturumları ve ödül kodu arşivi yalnızca yerel cihazda (`%APPDATA%/orb-farmer/data`) işletim sisteminin `safeStorage` / DPAPI şifrelemesiyle saklanır.

---

## ⚙️ Kurulum & Derleme / Build

```powershell
# Bağımlılıkları kur / Install dependencies
npm install

# Sözdizimi ve çalışma zamanı bağımlılık kontrolü (116 JS dosyası)
npm run check

# Birim testleri (50/50 çevrimdışı)
npm test

# app.asar paketleme / Package app.asar
npm run build

# Tek dosya taşınabilir EXE (Rust başlatıcı + Electron + gömülü ikon/meta veri)
npm run dist

# Geliştirme modunda başlat / Start app
npm start
```

- Taşınabilir EXE bütünlük kontrolü: `"Cahit Projects Orb.exe" --verify-bundle`
- Rust başlatıcı testleri: `cargo test --locked --manifest-path scripts/portable-launcher/Cargo.toml`

---

## 📁 Proje Yapısı / Project Structure

```text
source/
├── package.json                 # Uygulama meta verileri ve npm scriptleri
├── LICENSE                      # MIT Lisansı
├── README.md                    # TR / EN dokümantasyon
├── scripts/
│   ├── check.cjs                # JS sözdizimi ve bağımlılık denetimi
│   ├── package.cjs              # app.asar paketleme ve bütünlük hash güncelleme
│   ├── portable.cjs             # Rust + 7-Zip tek EXE derleyici
│   └── portable-launcher/       # Rust başlatıcı, app.rc (ikon & VERSIONINFO), build.rs
├── src/
│   ├── main/                    # Electron ana süreç (quests, nativeQuestController, discordTraffic, ipc, store...)
│   ├── shared/                  # Dil sözlükleri (10 dil) ve görev ayarları
│   └── renderer/                # Arayüz (index.html, app.js, redesign.css, profile-maker, assets/)
└── tests/                       # 50 çevrimdışı birim testi
```

---

## 📄 Lisans / License

Bu proje **Cahit Projects** tarafından [MIT Lisansı](LICENSE) altında lisanslanmıştır.  
This project is licensed under the [MIT License](LICENSE) by **Cahit Projects**.

<div align="center">

<!-- Animated Footer Wave -->
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0ea5e9,50:7c3aed,100:4f46e5&height=120&section=footer&text=Made%20by%20Cahit%20Projects&fontSize=18&fontColor=e2e8f0&fontAlignY=68" width="100%" alt="Footer" />

</div>
