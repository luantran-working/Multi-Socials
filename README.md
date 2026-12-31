# Multi-Socials

[![CI](https://github.com/luantran-working/Multi-Socials/actions/workflows/ci.yml/badge.svg)](https://github.com/luantran-working/Multi-Socials/actions/workflows/ci.yml)
[![Release](https://github.com/luantran-working/Multi-Socials/actions/workflows/release.yml/badge.svg)](https://github.com/luantran-working/Multi-Socials/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Mở nhiều tài khoản mạng xã hội cùng lúc trong **một ứng dụng Windows**: mỗi tài khoản có một phiên đăng nhập riêng (cookie, bộ nhớ đệm, localStorage tách biệt), hiển thị cạnh nhau trong cùng cửa sổ. Dành cho người bán hàng, quản lý nhiều Page và nick cá nhân trên Facebook, Messenger, Zalo, Instagram, TikTok, X.

App viết bằng **Tauri 2 (Rust) + React + TypeScript**, dùng **WebView2** có sẵn của Windows nên nhẹ hơn Electron. Dữ liệu nằm trên máy, không có server, không thu thập số liệu.

![Giao diện Multi-Socials, hai tài khoản](docs/assets/app-light.png)

## Tính năng

### Tài khoản và phiên đăng nhập
- Mẫu sẵn Facebook, Messenger, Zalo, Instagram, TikTok, X và URL tùy chỉnh.
- Thêm, sửa, nhân bản, xóa (xóa kèm dữ liệu phiên sau khi xác nhận), nhóm, ghi chú, màu riêng cho từng tài khoản.
- Kéo thả sắp xếp, ghim tài khoản lên đầu, tìm không dấu, `Ctrl+1..9` mở nhanh.
- Biểu tượng tài khoản lấy trực tiếp từ trang web (favicon), kèm màu và chữ viết tắt để phân biệt nhiều nick cùng nền tảng.
- Thanh bên thu gọn chỉ còn biểu tượng (`Ctrl+Shift+B`), có ô tìm tài khoản (`Ctrl+F`).

### Màn hình
- Chia **1, 2, 4, 6 hoặc 9 ô**, kéo vách đổi kích thước; bố cục được nhớ giữa các lần mở.
- Mở nhiều tài khoản hơn số ô thì lật trang bằng `‹ 1/2 ›` hoặc `Ctrl+Page Up/Down`.
- Trang tự thu nhỏ cho vừa khung hẹp (tắt được trong Cài đặt), thanh cuộn mỏng nổi trên trang.
- Cửa sổ nhỏ nhất 900×560; mọi trang cài đặt vừa cửa sổ nhỏ nhất, không có thanh cuộn.

### Thông báo
- Thông báo Windows khi có tin mới, bấm vào mở đúng tài khoản (và đưa cú bấm cho trang nếu trang hỗ trợ).
- Số chưa đọc trên thanh bên và biểu tượng taskbar; lịch sử 100 thông báo gần nhất (chỉ giữ trong bộ nhớ).
- Hỗ trợ quyền thông báo cho Zalo, Discord, Telegram, WhatsApp; tự đếm số chưa đọc cho Zalo.
- Tắt tiếng từng tài khoản hoặc cả nhóm; **Không làm phiền** tạm thời (30 phút, 1 giờ, tới 7 giờ sáng) hoặc lịch hằng ngày.
- Thu nhỏ xuống khay hệ thống vẫn nhận thông báo; nút **Gửi thử** trong Cài đặt › Thông báo.

### Công cụ hằng ngày
- **Câu trả lời mẫu** (`Ctrl+Shift+K`): điền câu vào ô chat đang chọn, **không bao giờ tự gửi**; trang không nhận thì chép vào clipboard kèm nhắc `Ctrl+V`.
- **Tìm nhanh** (`Ctrl+K`): tài khoản, khách hàng, câu mẫu, việc cần nhắc, không gian làm việc, cài đặt; gõ không dấu vẫn ra.
- **Sổ khách hàng:** tên, số điện thoại, nhãn, ghi chú, tài khoản và link hội thoại; điền sẵn từ trang đang mở.
- **Nhắc việc:** đến giờ báo bằng thông báo Windows, kể cả khi đang Không làm phiền; việc quá giờ lúc app tắt sẽ báo khi mở lại.
- **Không gian làm việc:** lưu bộ tài khoản đang mở và cách chia ô, chuyển bằng một bấm ở thanh bên.
- **Mở link bằng tài khoản khác:** qua menu chuột phải trên link hoặc trang.
- **Link mở bằng trình duyệt đang dùng:** bấm link từ trang mạng xã hội sẽ mở trong trình duyệt bạn đang mở sẵn (ưu tiên trình duyệt mặc định nếu đang chạy); khi không có trình duyệt nào đang mở thì link mở trong cửa sổ riêng như trước. Tắt được trong Cài đặt › Hiển thị.
- **Trang chi tiết tài khoản:** trang đang xem, RAM, dung lượng, khách hàng, việc cần nhắc; xóa bộ nhớ đệm hoặc phiên đăng nhập.
- **Menu chuột phải** gốc của Windows trên tài khoản, nhóm và đầu khung.

### Mạng, bảo mật và dữ liệu
- **Proxy HTTP / SOCKS5** theo từng tài khoản (có hoặc không mật khẩu), nút kiểm tra IP. Proxy lỗi thì chặn tải trang, không tự chuyển sang mạng thật; chặn rò rỉ WebRTC.
- **Cho tài khoản ngủ** sau thời gian không dùng, hoặc ngủ ngay, để tiết kiệm RAM.
- **Khóa app bằng mật khẩu** (Argon2id), tự khóa khi không dùng máy.
- **Sao lưu / khôi phục** cấu hình được mã hóa bằng mật khẩu.
- Giao diện sáng/tối, chạy nền khi đóng cửa sổ, khởi động cùng Windows.

### Cập nhật
- **Cập nhật trong app từ GitHub Releases:** Cài đặt › Cập nhật (hoặc `Ctrl+K` → "Cập nhật ứng dụng").
- Tự kiểm tra tối đa mỗi ngày một lần khi mở app; có bản mới thì hiện thông báo ở thanh dưới và chấm đỏ trên nút Cài đặt.
- Bản cài được **ký số** (minisign); app kiểm tra chữ ký trước khi cài. Cài xong app tự đóng và mở lại, tài khoản giữ nguyên đăng nhập.
- **Lưu ý:** các bản từ 1.4.0 trở về trước chưa có cơ chế cập nhật — cần cài 1.5.0 thủ công một lần. Từ 1.5.0 trở đi, các bản sau được cập nhật tự động.

| Cài đặt (7 tab, vừa cửa sổ nhỏ nhất) | Sổ khách hàng |
|---|---|
| ![Cài đặt, giao diện tối](docs/assets/app-settings.png) | ![Sổ khách hàng](docs/assets/customers.png) |

![Cập nhật trong ứng dụng](docs/assets/app-update.png)

## Tải và cài đặt

1. Tải bộ cài mới nhất tại [GitHub Releases](https://github.com/luantran-working/Multi-Socials/releases/latest) (`Multi-Socials_x.y.z_x64-setup.exe`).
2. Chạy bộ cài. Bộ cài **chưa ký code-signing** nên Windows SmartScreen có thể cảnh báo: chọn **Thông tin thêm → Vẫn chạy**.
3. Cài cho tài khoản Windows hiện tại (không cần quyền quản trị). Bạn có thể chọn thư mục cài.
4. Mở app, bấm **Thêm tài khoản**, chọn nền tảng và đăng nhập như bình thường. Mỗi tài khoản có phiên riêng.

**Yêu cầu:** Windows 10/11 64-bit, WebView2 Runtime (có sẵn trên Windows 11 và Windows 10 có Microsoft Edge; nếu thiếu, tải [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)).

## Phím tắt

| Phím | Tác dụng |
|---|---|
| `Ctrl+K` | Tìm nhanh tài khoản, khách hàng, câu mẫu, cài đặt |
| `Ctrl+Shift+K` | Chỉ tìm câu trả lời mẫu để điền vào ô chat đang chọn |
| `Ctrl+1..9` | Mở tài khoản theo thứ tự trên thanh bên |
| `Ctrl+Page Up` / `Ctrl+Page Down` | Lật trang khi mở nhiều tài khoản hơn số ô |
| `Ctrl+Shift+B` | Thu gọn / mở rộng thanh bên |
| `Ctrl+Shift+L` | Khóa app ngay (khi đã bật mật khẩu) |
| `Ctrl+F` | Đưa con trỏ vào ô tìm tài khoản ở thanh bên |
| `Ctrl` + lăn chuột | Phóng to / thu nhỏ trang đang xem |
| `Alt+↑` / `Alt+↓` | Đổi thứ tự tài khoản đang chọn trong nhóm |
| `Esc` | Đóng trang, hộp thoại hoặc lớp tìm nhanh |

## Dữ liệu được lưu ở đâu?

`%LOCALAPPDATA%\vn.multisocials.desktop\`

| File / thư mục | Nội dung |
|---|---|
| `profiles.json` | Danh sách tài khoản, nhóm, cài đặt (ghi nguyên tử, không mất khi thoát đột ngột) |
| `sessions\<id>\` | Dữ liệu WebView2 của từng tài khoản: cookie, localStorage, cache. Xóa thư mục là đăng xuất tài khoản đó |
| `book.dat` | Sổ khách hàng và nhắc việc, mã hóa bằng Windows DPAPI + mật khẩu khóa app (nếu có) |
| `ui\` | Dữ liệu của webview giao diện |
| `icons\` | Favicon tải từ trang, theo tên miền |
| `icon.png` | Biểu tượng dùng cho thông báo Windows |

- **Không có tài khoản người dùng, không telemetry, không gửi dữ liệu đi đâu** ngoài các trang web bạn tự đăng nhập, proxy bạn cấu hình và GitHub khi kiểm tra/tải bản cập nhật.
- Mật khẩu proxy lưu bằng Windows DPAPI; khóa app và bản sao lưu dùng Argon2id + XChaCha20-Poly1305.
- Phiên đăng nhập (cookie) **không được mã hóa thêm** trên ổ đĩa: ai truy cập được tài khoản Windows của bạn có thể đọc chúng. Khóa app chỉ bảo vệ giao diện; nên bật BitLocker và khóa màn hình Windows khi rời máy.
- Không có đồng bộ đám mây. Bản sao lưu chỉ gồm cấu hình, không gồm phiên đăng nhập — sang máy mới cần đăng nhập lại.

Chi tiết: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) và [SECURITY.md](SECURITY.md).

## Lưu ý và giới hạn

- **RAM:** mỗi tài khoản là một tiến trình WebView2 riêng. Đo với trang đăng nhập Facebook: 2 tài khoản ≈ 444 MB, 5 tài khoản ≈ 949 MB, 10 tài khoản ≈ 1,8 GB. Nên dùng **Cho tài khoản ngủ** hoặc đóng bớt tài khoản không dùng.
- **Đăng nhập:** thỉnh thoảng Google chặn đăng nhập trong webview nhúng — hãy đăng nhập Facebook/Zalo bằng email hoặc số điện thoại.
- **TikTok** đôi khi trả lỗi 403 ở lần mở đầu tiên của tài khoản mới; bấm tải lại là vào được.
- **Zalo Web** không có link riêng cho từng cuộc chat, nên từ sổ khách hàng app mở đúng tài khoản Zalo và bạn tự tìm tên khách.
- **Điều khoản nền tảng:** tự chịu trách nhiệm khi dùng nhiều tài khoản. App không giả mạo fingerprint, không tạo tài khoản hàng loạt, không tự động đăng bài/nhắn tin/kết bạn.
- **Nền tảng:** chỉ Windows 64-bit. Bộ cài chưa ký số; bản cập nhật có ký số và được kiểm tra chữ ký.
- **Kiểm thử:** 26 unit test Rust và bộ kiểm thử giao diện trên app thật (`harness/`). Một số tình huống cần tài khoản thật (đăng nhập Facebook/Zalo, gõ tiếng Việt bằng bộ gõ, thông báo từ tin nhắn thật) được kiểm tra thủ công, xem [CHANGELOG.md](CHANGELOG.md).

## Phát triển

Yêu cầu: Windows 10/11, [Node.js](https://nodejs.org/) 24+, [Rust](https://rustup.rs/) stable (MSVC toolchain), Visual Studio Build Tools với workload **Desktop development with C++**, WebView2 Runtime.

```powershell
npm ci
npm run app        # chạy khi phát triển (hot reload giao diện)
npm run app:build  # đóng gói exe + bộ cài NSIS vào src-tauri/target/release/bundle/nsis
npm run build      # chỉ kiểm tra kiểu và build giao diện
```

Kiểm thử:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml   # unit test Rust
npm run harness:build                             # bản test, mở cổng DevTools riêng cho từng webview
npm run harness                                   # chạy bộ kiểm thử giao diện trên app thật
npm run harness -- screens                        # chụp ảnh giao diện vào harness/out
```

> Bản `harness` mở cổng gỡ lỗi trên localhost, **không dùng để đăng nhập tài khoản thật**. Bản phát hành không bật tính năng `harness`.

Cấu trúc chi tiết: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Hướng dẫn phát triển và kiểm thử: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) · Phát hành bản mới: [docs/RELEASING.md](docs/RELEASING.md) · Lộ trình: [docs/ROADMAP.md](docs/ROADMAP.md).

## Phát hành bản mới

Bản phát hành được tạo tự động bởi GitHub Actions khi đẩy tag `vX.Y.Z` (ví dụ `v1.5.0`): workflow build, ký số bộ cài, tạo GitHub Release ở dạng **nháp** kèm `latest.json`. Khi bạn bấm **Publish release**, app trên mọi máy sẽ thấy bản mới trong vòng một ngày (hoặc ngay khi bấm "Kiểm tra cập nhật").

Quy trình đầy đủ, cách tạo khóa ký và cấu hình GitHub Secrets: [docs/RELEASING.md](docs/RELEASING.md).

## Đóng góp

Báo lỗi và đề xuất tính năng qua [GitHub Issues](https://github.com/luantran-working/Multi-Socials/issues). Trước khi gửi báo cáo bảo mật, đọc [SECURITY.md](SECURITY.md). Chi tiết khác: [CONTRIBUTING.md](CONTRIBUTING.md).

## English (short)

**Multi-Socials** is a Windows desktop app (Tauri 2 + WebView2 + React) that runs several social-media accounts side by side in one window, each in its own isolated session. Features include saved replies, quick search (`Ctrl+K`), a customer book, reminders, workspaces, per-account HTTP/SOCKS5 proxies, Windows notifications, per-account sleep, app lock, encrypted backup and **signed in-app updates delivered through GitHub Releases**. All data stays on the local machine; there is no backend or telemetry. The UI is in Vietnamese. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/RELEASING.md](docs/RELEASING.md) (docs in Vietnamese).

## Giấy phép

[MIT](LICENSE) © 2026 luantran-working.

Phông chữ [Onest](https://fonts.google.com/specimen/Onest) đi kèm theo giấy phép [SIL Open Font License 1.1](src/fonts/OFL.txt). Các thương hiệu Facebook, Messenger, Zalo, Instagram, TikTok, X thuộc chủ sở hữu tương ứng; dự án không liên kết với các nền tảng này.
