<div align="center">

<!-- Animated Header Banner -->
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:4f46e5,50:7c3aed,100:0ea5e9&height=210&section=header&text=Nexus%20Utility&fontSize=46&fontColor=ffffff&fontAlignY=38&desc=Isolated%20Multi-Account%20Discord%20Quest%20%26%20Profile%20Manager%20%E2%80%A2%20By%20ThanhPhat&descSize=16&descAlignY=60&animation=fadeIn" width="100%" alt="Nexus Utility Banner" />

<p>
  <img src="src/renderer/assets/icon.png" alt="Nexus Utility Icon" width="108" height="108" />
  &nbsp;&nbsp;&nbsp;
  <img src="src/renderer/assets/orb-animated.gif" alt="Animated Discord Orb" width="108" />
</p>

<!-- Animated Typing Summary -->
<img src="https://readme-typing-svg.demolab.com?font=Inter&weight=600&size=18&duration=2600&pause=1100&color=818CF8&center=true&vCenter=true&width=720&lines=Multi-Account+Isolated+Discord+Quest+Manager;Live+Banner+Quest+Cards+%26+Animated+Gradient+UI;Anti-Spam+Rate-Limit+Guards+%28Unlimited+Default+%E2%80%A2+2m+Gap%29;GitHub+Auto-Update+%28electron-updater%29+%26+Windows+NSIS;Zero+Telemetry+%E2%80%A2+Local+DPAPI+Encryption+%E2%80%A2+By+ThanhPhat" alt="Feature Typing Animation" />

<br />

<!-- Badges -->
<p>
  <img src="https://img.shields.io/badge/version-1.0.7-4f46e5?style=for-the-badge&logo=electron&logoColor=white" alt="Version" />
  <img src="https://img.shields.io/badge/license-MIT-10b981?style=for-the-badge" alt="MIT License" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-0ea5e9?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/installer-Windows%20NSIS-f97316?style=for-the-badge&logo=electron&logoColor=white" alt="Windows NSIS" />
  <img src="https://img.shields.io/badge/updates-GitHub%20Auto--Update-6366f1?style=for-the-badge&logo=github&logoColor=white" alt="GitHub Auto-Update" />
  <img src="https://img.shields.io/badge/tests-109%2F109%20Passing-7c3aed?style=for-the-badge" alt="Tests" />
  <img src="https://img.shields.io/badge/telemetry-ZERO-14b8a6?style=for-the-badge" alt="Zero Telemetry" />
</p>

<!-- Quick Jump -->
<p>
  <a href="#-english"><b>🇬🇧 English</b></a> &nbsp;·&nbsp;
  <a href="#-tiếng-việt"><b>🇻🇳 Tiếng Việt</b></a> &nbsp;·&nbsp;
  <a href="#-supported-quests--nhiệm-vụ-hỗ-trợ"><b>🎮 Quests / Nhiệm vụ</b></a> &nbsp;·&nbsp;
  <a href="#-rate-limits--safety-guards--giới-hạn-tốc-độ--bảo-vệ"><b>🛡️ Safety / Bảo vệ</b></a> &nbsp;·&nbsp;
  <a href="#-security--bảo-mật"><b>🔒 Security / Bảo mật</b></a> &nbsp;·&nbsp;
  <a href="#-build--release--cài-đặt--phát-hành"><b>⚙️ Build & Release</b></a>
</p>

</div>

---

## 🇬🇧 English

**Nexus Utility** (**By ThanhPhat**) is a multi-language desktop **Discord quest and profile manager** with per-account isolated client profiles, rich live banner quest cards, strict anti-spam rate-limit guards, GitHub auto-updates, and zero third-party telemetry.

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
  - Flicker-free in-place progress bar and remaining-time updates (no full DOM rebuilds).
- **VPN Split Tunneling Guide:** One-click path copy (`Nexus Utility.exe` & `DiscordCanary.exe`), reveal in Explorer, setup steps for Kaspersky / ProtonVPN / NordVPN / WARP, and a live **IP / Country check**.
- **Quest Ignore / Hide List (`ignoredQuests`):** Hide unwanted quests per account with one click; ignored quests are skipped by the queue and can be restored anytime from the *Hidden* tab.
- **Safety Indicator & Platform Filters:** Live daily limit pill (`Unlimited` by default, or `X/limit` when configured in Settings: `0`, `4`, `10`, `20`, `50` with a `2m` enrollment gap), platform filters (*All*, *Supported*, *Orbs Only*, *Video*, *Game*, *Console*, *Completed*, *Hidden*), and a dedicated **Ngoài khu vực (Out of Region)** filter tab with expanded country support (`VN`, `SG`, `MY`, `TW`, `HK`, `GB`/`UK`, `DE`, `FR`, `US`, and more) showing target VPN country badges. Console quests (`PLAY_ON_XBOX` / `PLAY_ON_PLAYSTATION`) are excluded from auto-queueing (*Queue All* / *Auto-Queue*) and available via manual console start only.
- **Account Groups & Live Total Orbs:** Organize accounts into groups and start / pause / clear a single group (with 20s stagger). Total Orbs across all accounts, per-group Orbs, and per-account balances are always visible without clicking.
- **Global Quests & VPN Region Breakdown (`api.discordquest.com`):** The sidebar *🌍 Global Quests* dialog includes **current country / VPN detection** (with inline SVG flag & one-click filter), a collapsible **Quest Statistics Panel** (total/active/expired counts, country distribution, task-type bars), **`N Region Stack`** variant grouping, and 3-column banner cards.
- **Rewards, Badges & Profile Tools:** Account banner showcase card, animated avatar (`a_` GIF + hover effect), copyable User ID pill, locally encrypted gift-code archive (`safeStorage`/DPAPI), HypeSquad & Orbs badge management, Orbs balance history, fully local profile GIF generation, and Discord webhook logging with Nexus Utility avatar branding.
- **GitHub Auto-Update (`electron-updater`):** Automatically checks GitHub Releases on `thanhphat2006bl-spec/nexus-utility` via `latest.yml` and `.blockmap` delta packages, supporting background download and one-click restart & install.
- **Smooth, Lag-Free UI:** Indigo / violet / cyan gradient animations, embedded animated Discord Orb logo, zero heavy `backdrop-filter: blur`, `prefers-reduced-motion` support, and **11 languages** (`VI, EN, TR, RU, ZH, ES, PT, DE, FR, PL, UK`).

---

## 🇻🇳 Tiếng Việt

**Nexus Utility** (**By ThanhPhat**) là ứng dụng desktop đa ngôn ngữ giúp **quản lý nhiệm vụ Discord và tùy chỉnh hồ sơ** với profile cô lập cho từng tài khoản, thẻ nhiệm vụ banner trực tiếp, cơ chế chống spam giới hạn tốc độ nghiêm ngặt, tự động cập nhật qua GitHub và hoàn toàn không gửi telemetry.

### ✨ Tính năng nổi bật
- **Cô lập từng tài khoản:** Mỗi tài khoản chạy trên thư mục profile riêng, cổng CDP cục bộ (`9002+`), khóa xác minh `discordId` chặt chẽ và hàng đợi nhiệm vụ độc lập.
- **Điều khiển hàng loạt đa tài khoản:** Khi thêm từ 2 tài khoản trở lên, thanh bên hiển thị các nút *Xếp hàng tất cả*, *Tạm dừng tất cả*, *Tiếp tục tất cả* và *Xóa tất cả*.
- **Tự động nhận thưởng tùy chọn (`autoClaim`):** **Mặc định tắt** (`false`). Khi được bật thủ công, ứng dụng tự động nhận các phần thưởng đã hoàn thành tối đa 1 lần cho mỗi nhiệm vụ trong một phiên và tự ánh xạ nền tảng (`PlayStation = 3`, `Xbox = 2`, khác `0`). Nếu gặp CAPTCHA, hàng đợi tự tạm dừng và hiện nút **Mở cửa sổ Discord** để bạn xác minh thủ công.
- **Tự động xếp hàng tùy chọn (`autoQueueNew`):** **Mặc định tắt** (`false`). Không tự nhận nhiệm vụ nào cho đến khi bạn chủ động bấm chạy.
- **Thẻ nhiệm vụ trực tiếp giàu thông tin (Lưới 2 cột):**
  - **Banner** nhiệm vụ và **icon ứng dụng** tải trực tiếp từ CDN chính thức của Discord.
  - Tên phần thưởng, số lượng **Orbs** và huy hiệu **Nitro bonus**.
  - Nhãn loại nhiệm vụ, **đếm ngược thời gian hết hạn** và huy hiệu trạng thái (`Đã nhận nhiệm vụ`, `Sẵn sàng nhận thưởng`, `✓ Đã nhận`).
  - Huy hiệu **quốc gia VPN mục tiêu & cờ** cho các nhiệm vụ giới hạn khu vực (`US → DE → GB → CA → FR`).
  - Thanh tiến độ và thời gian còn lại cập nhật trực tiếp tại chỗ, không giật lag hay dựng lại toàn bộ DOM.
- **Hướng dẫn Split Tunneling cho VPN:** Sao chép nhanh đường dẫn (`Nexus Utility.exe` & `DiscordCanary.exe`), mở thư mục cài đặt, hướng dẫn từng bước cho Kaspersky / ProtonVPN / NordVPN / WARP và kiểm tra **IP / Quốc gia** trực tiếp.
- **Ẩn & bỏ qua nhiệm vụ (`ignoredQuests`):** Ẩn các nhiệm vụ không muốn làm theo từng tài khoản chỉ với một cú nhấp; nhiệm vụ bị ẩn sẽ không được đưa vào hàng đợi và có thể khôi phục bất kỳ lúc nào ở tab *Đã ẩn*.
- **Chỉ báo Chế độ an toàn & Bộ lọc nền tảng:** Thanh trạng thái giới hạn ngày trực tiếp (`Không giới hạn` mặc định, hoặc `X/giới hạn` khi cấu hình trong Cài đặt: `0`, `4`, `10`, `20`, `50` cùng giãn cách `2 phút`), bộ lọc đầy đủ (*Tất cả*, *Hỗ trợ*, *Chỉ Orbs*, *Video*, *Game*, *Console*, *Hoàn thành*, *Đã ẩn*), cùng tab **Ngoài khu vực (Out of Region)** riêng biệt với bản đồ quốc gia mở rộng (`VN`, `SG`, `MY`, `TW`, `HK`, `GB`/`UK`, `DE`, `FR`, `US`, v.v.) hiển thị huy hiệu quốc gia VPN mục tiêu. Nhiệm vụ Console (`PLAY_ON_XBOX` / `PLAY_ON_PLAYSTATION`) được loại trừ khỏi tự động xếp hàng (*Xếp hàng tất cả* / *Tự động xếp hàng*) và chỉ chạy khi bấm thủ công.
- **Nhóm tài khoản & Tổng Orbs trực tiếp:** Phân loại tài khoản theo nhóm, khởi chạy / tạm dừng / xóa riêng từng nhóm (giãn cách 20 giây). Tổng Orbs toàn bộ tài khoản, Orbs theo nhóm và số dư từng tài khoản luôn hiển thị ngay phía trên.
- **Nhiệm vụ toàn cầu & Phân bổ vùng VPN (`api.discordquest.com`):** Hộp thoại *🌍 Nhiệm vụ toàn cầu* ở thanh bên tích hợp **nhận diện quốc gia / VPN hiện tại** (kèm cờ SVG và bộ lọc 1 chạm), **Bảng thống kê nhiệm vụ** thu gọn được (tổng/đang hoạt động/hết hạn, phân bổ quốc gia, biểu đồ loại nhiệm vụ), gom nhóm **`Nhóm N khu vực`** và thẻ banner 3 cột.
- **Phần thưởng, Huy hiệu & Công cụ Hồ sơ:** Thẻ giới thiệu banner tài khoản, avatar động (`a_` GIF + hiệu ứng hover), nút sao chép User ID, kho lưu mã quà tặng mã hóa cục bộ (`safeStorage`/DPAPI), quản lý huy hiệu HypeSquad & Orbs, lịch sử số dư Orbs, tạo GIF hồ sơ hoàn toàn trên máy và ghi log webhook Discord kèm avatar thương hiệu Nexus Utility.
- **Tự động cập nhật từ GitHub (`electron-updater`):** Tự động kiểm tra GitHub Releases trên `thanhphat2006bl-spec/nexus-utility` qua `latest.yml` và gói cập nhật vi sai `.blockmap`, hỗ trợ tải nền và khởi động lại để cài đặt trong một lần bấm.
- **Giao diện mượt mà, không giật lag:** Chủ đề gradient Indigo / Violet / Cyan, logo Discord Orb động tích hợp sẵn, loại bỏ `backdrop-filter: blur` nặng nề, hỗ trợ `prefers-reduced-motion` và **11 ngôn ngữ** (`VI, EN, TR, RU, ZH, ES, PT, DE, FR, PL, UK`).

---

## 🎮 Supported Quests / Nhiệm vụ hỗ trợ

| Task Type / Loại nhiệm vụ | Description (EN) | Mô tả (VI) | Status / Trạng thái | Notes / Yêu cầu |
| :--- | :--- | :--- | :---: | :--- |
| `WATCH_VIDEO` | Watch video quest | Nhiệm vụ xem video | ✅ Auto / Tự động | Progress sent every `20s` (`video-progress`) / Cập nhật mỗi `20 giây` |
| `WATCH_VIDEO_ON_MOBILE` | Watch video on mobile | Xem video trên di động | ✅ Auto / Tự động | Progress sent every `20s` / Cập nhật mỗi `20 giây` |
| `PLAY_ACTIVITY` | Play Activity quest | Chơi Activity | ✅ Auto / Tự động | Requires being in a voice channel / Cần tham gia kênh thoại |
| `PLAY_ON_DESKTOP` | Play on desktop | Chơi game trên máy tính | ✅ Auto / Tự động | `RunningGameStore` hook + `35s` heartbeat |
| `PLAY_ON_DESKTOP_V2` | Play on desktop (V2) | Chơi game trên máy tính (V2) | ✅ Auto / Tự động | `RunningGameStore` hook + `35s` heartbeat |
| `STREAM_ON_DESKTOP` | Stream on desktop | Phát trực tiếp màn hình | ✅ Auto / Tự động | Requires voice channel + stream session / Cần kênh thoại + stream |
| `PLAY_ON_PLAYSTATION` / `XBOX` | Console quests | Nhiệm vụ Console | ⚠️ Manual Start / Thủ công | Excluded from auto-queue; manual start only & platform mapped (`PS = 3`, `Xbox = 2`) |
| `ACHIEVEMENT_IN_ACTIVITY` | Activity achievement | Thành tựu Activity | ⚠️ Manual / Thủ công | Must be completed manually in Discord / Cần tự hoàn thành trong Discord |

> **Queue Priority / Thứ tự ưu tiên hàng đợi:** Customizable via drag-and-drop in Settings (default: **Reward → Speed → Date**). Region-locked quests requiring a VPN are automatically placed at the end of the queue.
> Có thể tùy chỉnh bằng cách kéo thả trong Cài đặt (mặc định: **Phần thưởng → Tốc độ → Ngày hết hạn**). Các nhiệm vụ yêu cầu VPN tự động được xếp xuống cuối hàng đợi.

---

## 🛡️ Rate Limits & Safety Guards / Giới hạn tốc độ & Bảo vệ

| Setting / Thiết lập | Value / Giá trị | Purpose (EN) | Mục đích (VI) |
| :--- | :---: | :--- | :--- |
| `dailyEnrollLimit` | **Unlimited (`0`) / Không giới hạn (`0`)** | Configurable 24h quest enrollment cap in Settings (`0`, `4`, `10`, `20`, `50`) | Giới hạn nhận nhiệm vụ 24 giờ cấu hình trong Cài đặt (`0`, `4`, `10`, `20`, `50`; mặc định không giới hạn) |
| `DRIP_MIN_INTERVAL` | **2 min / 2 phút** | Minimum gap between enrollments | Thời gian chờ tối thiểu giữa 2 lần nhận nhiệm vụ |
| `DRIP_POLL_INTERVAL` | **30s / 30 giây** | Queue poll cadence | Chu kỳ kiểm tra hàng đợi |
| `pollInterval` | **15s / 15 giây** | Client state poll interval | Chu kỳ kiểm tra trạng thái client |
| `intervalMs` | **5s / 5 giây** | In-quest read check | Chu kỳ đọc xác minh khi đang chạy nhiệm vụ |
| `video-progress` | **20s / 20 giây** | Video progress request cadence | Chu kỳ gửi tiến độ xem video |
| `heartbeat` | **35s / 35 giây** | Game/Stream/Activity heartbeat cadence | Chu kỳ gửi heartbeat cho Game/Stream/Activity |
| `429` / `401` / `403` / CAPTCHA | **Auto-Pause / Tự tạm dừng** | Stops queue immediately and honors `retry_after` | Dừng hàng đợi ngay lập tức và tuân thủ `retry_after` |
| `autoQueueNew` / `autoClaim` | **Off (`false`) / Tắt** | Safe defaults | Chế độ mặc định an toàn |
| `badgeVariety` / `badgeTime` | **Off (`false`) / Tắt** | Badge farming disabled by default | Cày huy hiệu mặc định tắt |

> **Important Notice / Lưu ý quan trọng:** These guards reduce unnecessary API traffic; however, Discord's Terms of Service prohibit automation tools and any account action or restriction risk remains the user's responsibility. Do not use automation on accounts with prior warnings.
> Các lớp bảo vệ giúp giảm lưu lượng API dư thừa; tuy nhiên Điều khoản dịch vụ của Discord cấm công cụ tự động hóa và mọi rủi ro đối với tài khoản hoàn toàn do người dùng tự chịu trách nhiệm. Không nên dùng cho tài khoản đã từng bị cảnh báo.

---

## 🔒 Security / Bảo mật

- **Zero Telemetry / Không Telemetry:** Runs 100% locally with zero external analytics, announcement polling, or crash reporting (`automaticErrorReports: false`). / *Ứng dụng chạy hoàn toàn cục bộ, không gửi dữ liệu phân tích, thông báo hay báo cáo lỗi ra ngoài.*
- **No Hardcoded Secrets / Không chứa khóa bí mật:** No embedded tokens, API keys, or webhooks exist anywhere in the source code or packaged builds. / *Không có token, API key hay webhook nhúng sẵn trong mã nguồn hoặc bản đóng gói.*
- **Strict Renderer Isolation / Cô lập Renderer chặt chẽ:** Enforces `contextIsolation: true`, `nodeIntegration: false`, strict CSP (`script-src 'self'`), `innerHTML` escaping (`esc()`), and allowlisted `app:openFolder` / `app:openExternal` handlers. / *Áp dụng `contextIsolation: true`, `nodeIntegration: false`, CSP nghiêm ngặt, chống XSS và giới hạn đường dẫn mở thư mục/liên kết.*
- **Local Encrypted Storage / Lưu trữ mã hóa cục bộ:** Account sessions and the reward-code archive are stored only on your local machine using OS `safeStorage` / DPAPI encryption. / *Phiên tài khoản và kho mã quà tặng chỉ được lưu trên máy cục bộ bằng mã hóa `safeStorage` / DPAPI của hệ điều hành.*

---

## ⚙️ Build & Release / Cài đặt & Phát hành

```powershell
# Install dependencies / Cài đặt thư viện phụ thuộc
npm install

# Syntax and runtime dependency check (127 JS files) / Kiểm tra cú pháp & phụ thuộc
npm run check

# Run offline unit tests (109/109 passing) / Chạy unit test ngoại tuyến
npm test

# Start application in development mode / Chạy ứng dụng ở chế độ phát triển
npm start

# Build Windows NSIS installer (output EXE) / Đóng gói bộ cài đặt Windows NSIS
npm run build:exe

# Build & publish atomic GitHub Release (requires GH_TOKEN or gh auth)
# Đóng gói & phát hành tự động lên GitHub Releases
npm run release
```

- **GitHub Actions CI/CD:** Pushing a version tag (`v*`, e.g. `v1.0.0`) or dispatching [`.github/workflows/release.yml`](.github/workflows/release.yml) automatically runs `npm run check`, `npm test`, and `node scripts/release.cjs --skip-checks` on `windows-latest` to publish `Nexus Utility Setup <version>.exe`, `.blockmap`, and `latest.yml` as a single atomic GitHub Release for `electron-updater`.
- **Tự động phát hành qua GitHub Actions:** Khi push tag phiên bản (`v*`) hoặc chạy thủ công workflow [`.github/workflows/release.yml`](.github/workflows/release.yml), CI sẽ tự động kiểm tra, chạy test và xuất bản bộ cài đặt Windows NSIS cùng `latest.yml` / `.blockmap` lên GitHub Releases phục vụ `electron-updater`.

---

## 📁 Project Structure / Cấu trúc dự án

```text
nexus-utility/
├── .github/
│   └── workflows/
│       └── release.yml          # GitHub Actions CI/CD Windows NSIS release workflow
├── package.json                 # App metadata, electron-builder NSIS config & npm scripts
├── LICENSE                      # MIT License
├── README.md                    # English / Vietnamese documentation
├── scripts/
│   ├── check.cjs                # JS syntax & runtime dependency checker (127 files)
│   ├── executable-integrity.cjs # Bundle integrity helper
│   ├── package.cjs              # app.asar packaging & hash updater
│   ├── portable.cjs             # Portable packaging script
│   ├── release.cjs              # Atomic GitHub Release builder & uploader
│   └── start.cjs                # Development launcher
├── src/
│   ├── preload.js               # Context-isolated IPC preload bridge
│   ├── main/                    # Electron main process (quests, questRegionFilter, questRetryBudget, webhookLogger, updater, discordTraffic, ipc, store...)
│   ├── shared/                  # Language dictionaries (11 languages) & quest settings
│   └── renderer/                # UI (index.html, app.js, redesign.css, profile-maker, assets/)
└── tests/                       # 109 offline unit tests across 15 test suites (incl. webhook-avatar.test.cjs, console-and-region-ui.test.cjs)
```

---

## 📄 License / Giấy phép

Licensed under the [MIT License](LICENSE) — **Nexus Utility · By ThanhPhat**.  
Phát hành theo [Giấy phép MIT](LICENSE) — **Nexus Utility · By ThanhPhat**.

<div align="center">

<!-- Animated Footer Wave -->
<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0ea5e9,50:7c3aed,100:4f46e5&height=120&section=footer&text=By%20ThanhPhat&fontSize=18&fontColor=e2e8f0&fontAlignY=68" width="100%" alt="Footer" />

</div>
