# Lộ trình và nhật ký thiết kế

Tài liệu này ghi lại các quyết định thiết kế và những gì đã/chưa làm, để người đóng góp hiểu vì sao dự án được xây như hiện tại. Xem thêm [CHANGELOG.md](../CHANGELOG.md) để biết từng bản có gì.

## 1. Quyết định nền tảng

| Hạng mục | Quyết định |
|---|---|
| Hiển thị | Nhúng trong app, thanh bên chuyển tài khoản; mỗi tài khoản một webview con, một thư mục dữ liệu riêng |
| Công nghệ | Tauri 2 (Rust) + React + TypeScript + WebView2 của Windows. Không dùng Electron |
| Người dùng | Cá nhân, dữ liệu nằm trên máy, không có server |
| Quy mô | Dưới 10 tài khoản mở đồng thời |
| Lưu trữ | File JSON ghi nguyên tử (`profiles.json`) + sổ khách mã hóa (`book.dat`); không cần cơ sở dữ liệu cho vài chục tài khoản |
| Nền tảng hỗ trợ | Windows 10/11 64-bit |

### Ngoài phạm vi

- Giả mạo fingerprint, tạo tài khoản hàng loạt, tự động đăng nhập/đăng bài/nhắn tin/kết bạn.
- Đồng bộ đám mây hoặc server trung gian.
- macOS/Linux trong tương lai gần (mã nguồn dùng trực tiếp Win32, DPAPI, Registry, WebView2).
- Nhiều tab trong cùng một tài khoản, trình quản lý tải xuống, tiện ích Chrome.

## 2. Rủi ro kỹ thuật và cách xử lý

| Rủi ro | Cách xử lý |
|---|---|
| Nhiều webview trong một cửa sổ còn thuộc cờ `unstable` của Tauri; từng có lỗi trắng trang trên Windows | Ghim phiên bản Tauri; có bộ test mở app nhiều lần, kiểm tra điểm ảnh từng ô và giữ phiên (nhóm `launches`, `isolation`) |
| Mỗi thư mục dữ liệu WebView2 chạy tiến trình riêng → tốn RAM | Cho tài khoản ngủ, đóng tài khoản không dùng; hiển thị RAM thực trên thanh bên. Đo với trang đăng nhập Facebook: 2 tài khoản ≈ 444 MB, 5 ≈ 949 MB, 10 ≈ 1,8 GB |
| Tài khoản ngủ không báo tin | Chọn theo từng tài khoản (mặc định tắt), nhắc rõ trong Cài đặt |
| WebView2 không nhận thông báo đẩy qua service worker | Chuyển `showNotification` của service worker về `Notification` trong `page.js`; lấy số chưa đọc từ tiêu đề trang, Zalo đếm theo thông báo |
| Chromium không hỗ trợ SOCKS5 có mật khẩu | Relay SOCKS5 cục bộ (`proxy.rs`) |
| WebRTC lộ IP thật | `--webrtc-ip-handling-policy=disable_non_proxied_udp` (bản `--force-` không có tác dụng trên WebView2) |
| Google có thể chặn đăng nhập trong webview nhúng | Đăng nhập bằng email/số điện thoại |
| Nền tảng có thể khóa tài khoản theo chính sách | Tách phiên không ngăn được việc này; tài liệu nêu rõ trách nhiệm tuân thủ điều khoản nền tảng |

## 3. Các giai đoạn

### Giai đoạn 0 — Bản thử kỹ thuật (đạt)
Hai tài khoản Facebook nhúng cạnh nhau; kiểm tra 20 lần mở app với 5 tài khoản không trắng trang, tách phiên, giữ đăng nhập sau khi khởi động lại, proxy theo tài khoản, số chưa đọc từ tiêu đề, đo RAM.

### Giai đoạn 1 — Lõi (đạt)
Thêm/sửa/xóa tài khoản, mẫu sẵn nền tảng, thanh bên, điều hướng, popup đăng nhập; nhóm, màu, ghi chú, tìm kiếm, kéo thả, `Ctrl+1..9`; chia ô; thu gọn thanh bên; favicon lấy từ trang; trang tự thu nhỏ khi khung hẹp.

### Giai đoạn 2 — Tính năng ưu tiên (đạt)
Chia màn hình và kéo đổi tỉ lệ; thông báo Windows + số chưa đọc + taskbar/khay; proxy HTTP/SOCKS5 kèm kiểm tra; tự ngủ để tiết kiệm RAM.

### Giai đoạn 3 — Khóa app và sao lưu (đạt)
Khóa bằng mật khẩu Argon2id, tự khóa khi không dùng; xuất/nhập cấu hình mã hóa (không gồm phiên đăng nhập).

### Giai đoạn 4 — Hoàn thiện (đạt)
Bộ cài NSIS, khởi động cùng Windows, sáng/tối, kiểm thử tách phiên/proxy/rò rỉ WebRTC, chạy liên tục 20 phút.

## 4. Mở rộng sau 1.0.0

Người dùng chính dùng app cho cả ba việc: chat bán hàng, quản lý Page và nick cá nhân.

| Bản | Nội dung | Trạng thái |
|---|---|---|
| 1.1.0 | Câu trả lời mẫu, Tìm nhanh `Ctrl+K`, Không làm phiền, lịch sử thông báo, Nhớ mật khẩu | Xong |
| 1.3.0 | Sổ khách hàng, Nhắc việc, Không gian làm việc, Mở link bằng tài khoản khác | Xong |
| 1.4.0 | Ghim, menu chuột phải gốc Windows, trang chi tiết tài khoản, sửa thông báo Zalo/Discord/Telegram/WhatsApp | Xong |
| 1.5.0 | Cập nhật có ký số qua GitHub Releases, tài liệu công khai, dọn mã nguồn | Xong |

## 5. Việc còn để ngỏ

- Chạy thử bền 24 giờ (`npm run harness -- soak 1440`); đã chạy 20 phút liên tục không lỗi và RAM không tăng dần.
- Ma trận kiểm thử thủ công với tài khoản thật: đăng nhập Facebook/Zalo, gõ tiếng Việt bằng bộ gõ, màn hình tỉ lệ khác 100%, bấm thông báo từ tin nhắn thật, nút khay hệ thống, cài đặt và cập nhật trên máy sạch.
- Ký code cho bộ cài Windows để bớt cảnh báo SmartScreen (cần chứng chỉ code signing).
- Quốc tế hóa giao diện (hiện chỉ tiếng Việt).
- Các ý tưởng chưa chọn: nhiều tab trong một tài khoản, quản lý tải xuống, tiện ích Chrome, đồng bộ giữa nhiều máy.

## 6. Tài liệu tham khảo

- [Tauri: WebviewBuilder](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html)
- [WebView2: user data folder](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder)
- [WebView2: performance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance)
- [Chromium: proxy](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)
- [Tauri Updater plugin](https://v2.tauri.app/plugin/updater/)
- [tauri-action](https://github.com/tauri-apps/tauri-action)
