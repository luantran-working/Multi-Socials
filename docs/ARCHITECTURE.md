# Kiến trúc

Multi-Socials gồm hai phần: **lõi Rust (Tauri 2)** quản lý cửa sổ, webview, phiên đăng nhập, mạng và dữ liệu; **giao diện React + TypeScript** chạy trong một webview riêng và điều khiển lõi qua lệnh Tauri.

## Tổng quan

```
┌───────────────────────────── Cửa sổ chính (Tauri) ─────────────────────────────┐
│  Webview "ui" (React)                                                          │
│  Thanh bên · Trang cài đặt · Sổ khách · Nhắc việc · Tìm nhanh · Cập nhật       │
│        │ invoke(command)                    ▲ event: state / notice / icons …  │
│        ▼                                    │                                  │
│  Rust: App state, commands, profile, book, notify, updater plugin              │
│        │                                                                       │
│        ├─ Webview con cho mỗi tài khoản (label theo id tài khoản)              │
│        │    • data_directory riêng: sessions/<id>/ (cookie, cache, storage)    │
│        │    • page.js chèn trước script của trang                              │
│        │    • cờ proxy, chặn WebRTC, zoom, tắt tiếng                           │
│        │    • sự kiện tiêu đề, favicon, thông báo → Rust                       │
│        │                                                                       │
│        └─ Proxy relay cục bộ (SOCKS5 có mật khẩu) → internet / proxy người dùng│
└────────────────────────────────────────────────────────────────────────────────┘
```

- Mỗi tài khoản đang mở là một **webview con** nằm trong cửa sổ chính. Webview dùng chung tiến trình UI nhưng **WebView2 tạo tiến trình riêng cho từng thư mục dữ liệu**, nên cookie và localStorage của các tài khoản không dùng chung.
- Giao diện không vẽ trong cùng webview với trang mạng xã hội. Khi mở trang (Cài đặt, Sổ khách, Tìm nhanh…), lõi ẩn các webview tài khoản hoặc thu nhỏ vùng nội dung để trang che lên.
- Toàn bộ dữ liệu nằm ở `%LOCALAPPDATA%\vn.multisocials.desktop\`.

## Phần Rust (`src-tauri/src`)

| File | Vai trò |
|---|---|
| `main.rs` | Điểm khởi động: nạp dữ liệu, tạo cửa sổ + webview UI, đăng ký plugin (single-instance, dialog, updater, process, tray), xử lý sự kiện cửa sổ và đăng ký toàn bộ lệnh Tauri |
| `state.rs` | `App` / `Session`: kho dữ liệu đang chạy, bố cục các ô (chia 1/2/4/6/9, tỉ lệ kéo), zoom trang, phát sự kiện `state` cho giao diện, khóa/mở khóa |
| `commands.rs` | Các lệnh cho giao diện: tài khoản, mở/đóng, điều hướng, chia ô, cài đặt, khóa app, sao lưu/khôi phục, dọn thùng rác phiên, tác vụ nền (tự ngủ, tự khóa, nhắc việc) |
| `browser.rs` | Tạo và gắn webview tài khoản, cờ Chromium (proxy, WebRTC), tiêm `page.js`, nhận tiêu đề/favicon/thông báo, quyền thông báo, tắt tiếng, popup đăng nhập, đóng webview an toàn |
| `external.rs` | Mở link trong trình duyệt người dùng đang mở sẵn (ưu tiên trình duyệt mặc định nếu đang chạy); trả về `false` để quay lại cửa sổ riêng khi không có trình duyệt nào |
| `profile.rs` | Mô hình `Profile`, `Store`, `Settings`; đọc/ghi `profiles.json` nguyên tử; sắp xếp nhóm, ghim, đổi chỗ; kiểm tra URL; giờ Không làm phiền; test đơn vị |
| `proxy.rs` | Mô hình proxy HTTP/SOCKS5 theo tài khoản, relay SOCKS5 cục bộ cho proxy có mật khẩu, kiểm tra IP qua proxy |
| `notify.rs` | Đếm số chưa đọc từ tiêu đề và thông báo trang, toast Windows, lịch sử thông báo trong bộ nhớ, badge taskbar/khay, Không làm phiền |
| `icons.rs` | Lấy favicon qua sự kiện WebView2, lưu `icons/<host>.png`, trả data URL cho giao diện |
| `snippets.rs` | Câu trả lời mẫu; chèn vào ô soạn thảo của trang đang xem (mô phỏng thao tác dán), không gửi; dự phòng chép clipboard |
| `book.rs` | Sổ khách hàng và nhắc việc, `book.dat` mã hóa, hẹn giờ báo, mở hội thoại theo khách |
| `workspaces.rs` | Lưu danh sách tài khoản đang mở + kiểu chia ô theo tên không gian |
| `actions.rs` | Menu chuột phải gốc của Windows (tài khoản, nhóm), hành động tài khoản (ghim, nhân bản, chép link, xóa cache/phiên…), thông tin trang |
| `vault.rs` | Mật khẩu khóa app (Argon2id), DPAPI cho mật khẩu proxy, XChaCha20-Poly1305 cho sổ khách và bản sao lưu |
| `memory.rs` | Đo RAM của cây tiến trình app + WebView2 bằng Windows API |
| `page.js` | Script chèn vào mọi trang tài khoản trước script của trang: chuyển `ServiceWorkerRegistration.showNotification` về `Notification` (WebView2 không nhận push qua service worker), bật thông báo máy tính của Discord một lần |
| `build.rs` | Khai báo danh sách lệnh để `tauri-build` sinh quyền `allow-*` cho ACL |

Rust dùng các crate chính: `tauri` (ghim phiên bản, bật `unstable` cho nhiều webview), `tauri-plugin-updater`, `tauri-plugin-process`, `tauri-plugin-dialog`, `tauri-plugin-single-instance`, `webview2-com` và `windows` để làm việc với WebView2/Win32, `argon2`, `chacha20poly1305`, `ureq` (kiểm tra proxy).

## Phần giao diện (`src`)

| File | Vai trò |
|---|---|
| `App.tsx` | Trạng thái toàn cục, định tuyến giữa các trang, lắng nghe sự kiện `state`, phím tắt, thông báo, kiểm tra cập nhật khi khởi động |
| `Sidebar.tsx` | Thanh bên / thanh thu gọn: tìm tài khoản, chia ô, lật trang, nhóm, ghim, kéo thả, menu chuột phải, RAM |
| `Panes.tsx` | Vùng hiển thị webview tài khoản: vách ngăn kéo đổi tỉ lệ, viền màu, thanh tiêu đề, nút tài khoản |
| `Editor.tsx` | Trang thêm/sửa tài khoản (3 tab), cấu hình proxy, xác nhận xóa |
| `SettingsPage.tsx` | Cài đặt 7 tab: Hiển thị, Thông báo, Không gian, Chạy nền, Bảo mật, Sao lưu, Cập nhật |
| `updater.tsx` | Kiểm tra cập nhật từ GitHub Releases, tải/cài bản mới, khởi động lại; tự kiểm tra tối đa mỗi ngày |
| `Search.tsx` | Tìm nhanh `Ctrl+K` không dấu |
| `SnippetsPage.tsx`, `CustomersPage.tsx`, `RemindersPage.tsx`, `NoticesPage.tsx`, `AccountPage.tsx` | Câu mẫu, sổ khách, nhắc việc, lịch sử thông báo, trang chi tiết tài khoản |
| `ui.tsx`, `Icon.tsx`, `api.ts`, `layout.ts` | Bộ component dùng chung (Select, Combobox, Segmented, Switch, PasswordField, Sheet…), bộ biểu tượng vector, kiểu dữ liệu + hàm gọi lệnh, hằng số bố cục |
| `style.css`, `onest.css`, `fonts/` | Giao diện sáng/tối bằng biến CSS; phông Onest tự lưu trong app (OFL 1.1) |

Giao diện và lõi trao đổi qua `invoke(command, args)` (`src/api.ts`) và các sự kiện `listen(...)` (`state`, `notice`, `info`, `pages`, `account`, `reminders`, `search`, `history`, `book`, `icons`).

## Luồng chính

### Mở và bố trí tài khoản
1. `open_profile` tạo (nếu chưa có) webview con với `data_directory = sessions/<id>`, tiêm `page.js`, gắn cờ proxy.
2. `state.rs` tính vị trí các ô từ kích thước cửa sổ, tỉ lệ kéo `ratioX/ratioY`, kiểu chia `grid` (1/2/4/6/9) và trang hiện tại; đặt vị trí webview, zoom trang nếu khung hẹp.
3. Sau mỗi thay đổi, Rust phát sự kiện `state` với `Snapshot` để React vẽ lại thanh bên/khung.
4. Bố cục và tài khoản đang mở được lưu vào `profiles.json` và tự mở lại lần sau (`restore_session`).

### Thông báo
- **Số chưa đọc:** đọc từ tiêu đề trang (`(3) Facebook`) với độ trễ ổn định; Zalo không ghi số nên app đếm theo thông báo trang gửi.
- **Thông báo trang** (WebView2 `NotificationReceived`): app quyết định có hiện toast Windows hay không dựa trên tắt tiếng, Không làm phiền, tài khoản đang xem, thu nhỏ/khay; lưu tối đa 100 mục trong bộ nhớ.
- Quyền thông báo được cấp cho đúng host của tài khoản; Discord được bật thông báo máy tính một lần qua `page.js`.
- Bấm toast: mở cửa sổ, mở tài khoản, chuyển cú bấm cho trang (`click_note`) và xóa badge.

### Proxy
- Proxy HTTP/SOCKS5 không mật khẩu truyền trực tiếp bằng `--proxy-server`; proxy có mật khẩu chạy qua relay SOCKS5 cục bộ trong `proxy.rs`.
- Cờ `--webrtc-ip-handling-policy=disable_non_proxied_udp` chặn WebRTC rò rỉ IP thật (`--force-webrtc-…` không có tác dụng trên WebView2).
- Proxy lỗi thì trang không tải được; không fallback sang mạng thật.

### Câu trả lời mẫu
- Chỉ điền vào ô soạn thảo đang được chọn của tài khoản đang xem, **không gửi**.
- Trang dùng trình soạn thảo phức tạp (Lexical của Messenger, Zalo…) nhận chữ qua mô phỏng dán; nếu trang không nhận, app chép câu vào clipboard và nhắc người dùng `Ctrl+V`.

### Cập nhật
1. `tauri.conf.json` → `plugins.updater`: khóa công khai minisign + endpoint `https://github.com/luantran-working/Multi-Socials/releases/latest/download/latest.json`.
2. Quy trình phát hành (`docs/RELEASING.md`) ký bộ cài NSIS và sinh `latest.json` (do `tauri-action` tạo từ release notes):
   ```json
   {
     "version": "1.5.0",
     "notes": "…",
     "pub_date": "2026-12-25T...",
     "platforms": {
       "windows-x86_64": { "signature": "…", "url": "https://github.com/.../Multi-Socials_1.5.0_x64-setup.exe" }
     }
   }
   ```
3. Giao diện gọi plugin `@tauri-apps/plugin-updater` (`check`, `downloadAndInstall`), sau đó `@tauri-apps/plugin-process` (`relaunch`) nếu cần.
4. Plugin tải bản cài, **kiểm tra chữ ký** bằng khóa công khai đã nhúng trong app; sai chữ ký thì dừng và báo lỗi. Trên Windows bộ cài chạy ở chế độ `passive`; app tự đóng để cài và mở lại.
5. Kiểm tra tự động khi khởi động tối đa 1 lần/ngày (`localStorage`), lỗi mạng bị bỏ qua. Bấm kiểm tra thủ công luôn hỏi GitHub.
6. Bản build thường không bật `createUpdaterArtifacts`; chỉ `tauri.release.json` (dùng trong CI) bật, nên người đóng góp không cần khóa ký. Bản `harness` trỏ updater về server thử nghiệm localhost.

## Bảo mật

- **Tách quyền theo webview:** `src-tauri/capabilities/ui.json` chỉ áp dụng cho webview có nhãn `ui`. Các webview trang mạng xã hội không có quyền gọi bất kỳ lệnh Tauri nào. Mọi lệnh đều phải được khai báo trong `build.rs` và capability; lệnh nào không khai báo thì không gọi được.
- **CSP** của webview UI chỉ cho phép tài nguyên nội bộ (`default-src 'self'`, ảnh `data:`).
- **Cập nhật:** chỉ webview UI có quyền `updater:default` và `process:allow-restart`; mọi bản cài phải có chữ ký khớp khóa công khai trong app. Khóa riêng không nằm trong repo.
- **Tính năng `harness`** (chỉ bật khi build kiểm thử) mở cổng DevTools cho từng webview để bộ test điều khiển app. Không bật trong bản phát hành và không dùng với tài khoản thật.
- **Mã hóa:** mật khẩu proxy bằng Windows DPAPI; sổ khách/nhắc việc (`book.dat`) và bản sao lưu bằng khóa dẫn xuất từ mật khẩu (Argon2id) + XChaCha20-Poly1305; mật khẩu khóa app băm bằng Argon2id. Cookie/phiên đăng nhập do WebView2 lưu theo từng thư mục, không mã hóa thêm.

Chi tiết chính sách báo lỗi bảo mật: [SECURITY.md](../SECURITY.md).

## Kiểm thử

- **Unit test Rust:** `cargo test --manifest-path src-tauri/Cargo.toml` (hồ sơ, sổ khách, vault, proxy relay, bố cục, thông báo, mã hóa…).
- **Harness giao diện (`harness/run.mjs`):** build riêng (`--features harness`) với thư mục dữ liệu tạm `harness/out/data/*`; mở cổng DevTools cho từng webview và điều khiển app thật qua Chrome DevTools Protocol. Có các nhóm kiểm tra: `actions`, `snippets`, `book`, `spaces`, `menu`, `passwords`, `quiet`, `isolation`, `launches`, `resize`, `proxy`, `facebook`, `accounts`, `proxyauth`, `notifications`, `clicks`, `sites`, `lock`, `sleeping`, `keys`, `many`, `updates`, `screens`, `soak`. Server HTTP nội bộ giả lập trang mạng xã hội, proxy và server cập nhật.
- Bộ `screens` chụp ảnh giao diện và kiểm tra mọi tab cài đặt vừa cửa sổ nhỏ nhất.
