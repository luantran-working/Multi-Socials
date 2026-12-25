# Phát triển và kiểm thử

## Yêu cầu môi trường

| Thành phần | Ghi chú |
|---|---|
| Windows 10/11 64-bit | Ứng dụng chỉ chạy trên Windows (dùng WebView2, Win32, DPAPI, Windows Registry) |
| [Node.js](https://nodejs.org/) 24+ | npm đi kèm |
| [Rust](https://rustup.rs/) stable, toolchain `x86_64-pc-windows-msvc` | `rustc --version`, `cargo --version` |
| Visual Studio Build Tools | Workload **Desktop development with C++** (MSVC linker, Windows SDK) |
| WebView2 Runtime | Có sẵn trên Windows 11; Windows 10 cài từ Microsoft |
| PowerShell | Dùng bởi script kiểm thử (`harness/*.ps1`) |

## Bắt đầu

```powershell
npm ci
npm run app
```

`npm run app` chạy Vite ở `http://localhost:1420` và mở app Tauri ở chế độ phát triển. Giao diện nạp nóng khi sửa file trong `src/`; sửa mã Rust thì Tauri tự build lại.

Dữ liệu khi chạy dev và bản cài dùng chung thư mục `%LOCALAPPDATA%\vn.multisocials.desktop\`. Muốn thử nghiệm an toàn, sao lưu thư mục đó trước hoặc dùng bản `harness` (dữ liệu riêng trong `harness/out/data`).

## Các lệnh

| Lệnh | Việc làm |
|---|---|
| `npm run dev` | Chỉ chạy giao diện trong trình duyệt (không có lõi Tauri) |
| `npm run build` | `tsc --noEmit` + `vite build` ra `dist/` |
| `npm run app` | Chạy app + hot reload |
| `npm run app:build` | Build bản phát hành thường: exe + bộ cài NSIS trong `src-tauri/target/release/bundle/nsis/` (không cần khóa ký) |
| `npm run release:build` | Build kèm updater artifacts (`.sig`), cần biến môi trường khóa ký — xem [RELEASING.md](RELEASING.md) |
| `npm run harness:build` | Build `multi-socials-harness.exe` (`--features harness`, cấu hình `tauri.harness.json`) |
| `npm run harness` | Chạy toàn bộ nhóm kiểm thử giao diện (trừ `soak`) |
| `npm run harness -- updates,snippets` | Chỉ chạy các nhóm được liệt kê |
| `npm run harness -- soak 60` | Chạy thử bền 60 phút, chuyển tài khoản liên tục |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Unit test Rust |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets` | Phân tích tĩnh Rust (nếu đã cài `clippy`) |

## Kiểm thử

### Unit test Rust

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

Bao phủ: đọc/ghi hồ sơ và tương thích dữ liệu cũ, thứ tự nhóm/ghim, kiểm tra URL, giờ Không làm phiền, bố cục ô và zoom, mã hóa sổ khách và bản sao lưu, DPAPI, relay SOCKS5 (kết nối TCP thật trên localhost), vẽ số hiệu badge.

### Harness giao diện (`harness/run.mjs`)

Bộ test này mở **app thật** (bản `harness` có cổng DevTools riêng cho từng webview, `MS_DEBUG_PORT`), dùng dữ liệu tạm trong `harness/out/data`, và điều khiển bằng Chrome DevTools Protocol + PowerShell (`window.ps1`, `menu.ps1`). Nó cần một phiên Windows đang mở khóa và một màn hình đủ rộng; cửa sổ test sẽ hiện lên vài lần.

```powershell
npm run harness:build
npm run harness                    # tất cả nhóm, khoảng 100 mục
npm run harness -- updates         # một nhóm
npm run harness -- updates,screens # nhiều nhóm
```

| Nhóm | Nội dung chính |
|---|---|
| `actions` | Ghim, menu chuột phải, mở cạnh, nhóm, trang chi tiết, xóa cache/phiên, nhân bản, cho ngủ, kéo ra khỏi nhóm ghim |
| `snippets` | Câu trả lời mẫu điền vào ô Lexical và ô chữ thường, không gửi, dự phòng clipboard, không gõ vào ô mật khẩu |
| `book` | Sổ khách hàng, nhắc việc đúng giờ, việc quá giờ lúc app tắt, mã hóa trên đĩa, khóa cùng app |
| `spaces` | Không gian làm việc: mở/đóng tài khoản, giữ đăng nhập, chuyển nhanh liên tiếp |
| `menu`, `clicks` | Menu gốc Windows (đọc qua Win32) và cú bấm thông báo |
| `passwords`, `lock`, `sleeping`, `quiet` | Nhớ mật khẩu, khóa app/tự khóa, tự ngủ, Không làm phiền |
| `isolation`, `launches`, `resize`, `many`, `keys` | Tách phiên, mở app nhiều lần, đổi kích thước, nhiều tài khoản, phím tắt |
| `proxy`, `proxyauth`, `sites`, `notifications` | Proxy HTTP/SOCKS5 có mật khẩu, favicon, thông báo (trang thử tại localhost) |
| `updates` | Server cập nhật giả lập tại `http://127.0.0.1:9412/latest.json`: tự kiểm tra khi khởi động, tab Cập nhật, từ chối chữ ký sai (không cài), 204 = bản mới nhất |
| `screens` | Dựng dữ liệu mẫu, chụp ảnh vào `harness/out/ui-*.png`, kiểm tra mọi tab vừa cửa sổ 900×560, font Onest |
| `facebook` | Đo RAM với trang đăng nhập Facebook thật (không đăng nhập) |
| `soak` | Chạy bền có tham số phút, mặc định 10 |

Lưu ý khi chạy:

- **Không** dùng bản `harness` để đăng nhập tài khoản thật: tính năng `harness` mở cổng DevTools cho từng webview (cổng `9400 + số thứ tự webview`). Bản phát hành không bật tính năng này.
- Cổng `9412` dành riêng cho server cập nhật giả lập, nằm ngoài dải cổng DevTools.
- `screens` và `facebook` truy cập mạng tới Facebook, TikTok, Zalo, Instagram để lấy favicon/trang đăng nhập; mạng chậm có thể làm mục favicon trượt.
- Nhóm `menu`, `screens`, `keys` cần chuột bàn phím thật; đừng dùng chuột trong lúc chạy. Bị người dùng giành cửa sổ thì chạy lại nhóm đó.
- Harness build trỏ updater về `http://127.0.0.1:9412/latest.json` và bật `dangerousInsecureTransportProtocol` **chỉ trong `tauri.harness.json`**; cấu hình thật vẫn dùng HTTPS GitHub Releases và khóa công khai trong `tauri.conf.json`.
- Khi test lỗi, tiến trình con được dọn bằng `taskkill`; dữ liệu test nằm trong `harness/out` (đã gitignore).

### Kiểm tra thủ công trước khi phát hành

- Cài bản mới trên máy đã cài bản cũ; đăng nhập tài khoản thật; gõ tiếng Việt bằng bộ gõ trong ô chat.
- Mở nhiều tài khoản (5–10), đo RAM trong thanh bên.
- Thử nút **Gửi thử** và tin nhắn thật từ Zalo/Discord/Facebook; bấm thông báo.
- Thử proxy thật, khóa app, sao lưu/khôi phục.
- Thử cập nhật từ bản cũ sang bản mới (xem [RELEASING.md](RELEASING.md)).

## Quy ước mã nguồn

- **Rust:** edition 2021; không dùng `unsafe` ngoài phần Win32/COM cần thiết. Lệnh Tauri phải khai báo ở ba nơi: `#[tauri::command]`, `generate_handler!` trong `main.rs`, danh sách trong `build.rs`, và quyền `allow-<tên>` trong `capabilities/ui.json`. Nếu quên `build.rs`, build sẽ báo lỗi quyền; nếu quên capability, giao diện nhận lỗi "not allowed".
- **Giao diện:** React 19 + TypeScript strict (`noUnusedLocals`). Không dùng thư viện UI ngoài; component dùng chung nằm trong `src/ui.tsx`, biểu tượng trong `src/Icon.tsx`. Mọi thao tác lõi đi qua `run(...)` trong `App.tsx` để báo lỗi thống nhất. Chữ trên giao diện là tiếng Việt, câu ngắn, rõ.
- **Không hardcode đường dẫn máy cá nhân, khóa hay mật khẩu.** Khóa ký cập nhật nằm ngoài repo.
- **Không commit** `node_modules`, `dist`, `src-tauri/target`, `src-tauri/gen`, `src-tauri/permissions/autogenerated` (các thư mục sinh tự động đã có trong `.gitignore`) và `harness/out`.
- Thư mục `src-tauri/permissions/autogenerated/` được `build.rs` tạo lại mỗi lần build từ danh sách lệnh.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `cargo build` bị `rustc` crash (`0xc0000005`) | Thử `$env:CARGO_BUILD_JOBS="4"` rồi build lại; cập nhật BIOS/ổn định máy nếu tái diễn |
| Lỗi quyền `... not allowed` trong console giao diện | Thêm lệnh vào `build.rs` và `allow-<tên-lệnh>` vào `capabilities/ui.json`, build lại |
| Cổng 1420 đang bận | Tắt tiến trình Vite cũ (`npm run dev` khác) |
| Harness báo `timed out: sidebar` | Xem app có đang bị cửa sổ khác che hoặc khóa màn hình; chạy lại `npm run harness:build` nếu chưa build |
| Harness `menu`/`keys` chập chờn | Máy đang có người dùng chuột/phím; chạy lại nhóm đó khi rảnh |
| App mở ra trắng trang | Với bản harness, xóa thư mục dữ liệu test trong `harness/out/data/<tên>`; với bản thật, kiểm tra WebView2 Runtime rồi mở lại |
| Build báo thiếu `CreateUpdaterArtifacts`/signature | Bạn đang chạy `release:build` mà thiếu `TAURI_SIGNING_PRIVATE_KEY`; dùng `npm run app:build` nếu không muốn ký |
