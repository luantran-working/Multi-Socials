# Chính sách bảo mật

## Báo cáo lỗ hổng

**Đừng mở GitHub Issue công khai cho lỗ hổng bảo mật.** Hãy dùng **GitHub Security Advisories** (tab *Security* → *Report a vulnerability*) của repo [`luantran-working/Multi-Socials`](https://github.com/luantran-working/Multi-Socials/security/advisories/new).

Báo cáo giúp mình gồm: phiên bản app, bước tái hiện, ảnh hưởng và mức độ nghiêm trọng ước lượng. Đây là dự án cá nhân, không có bounty; mình cố gắng phản hồi trong vài ngày và sửa trong bản phát hành kế tiếp. Vui lòng không thử nghiệm trên tài khoản hay dữ liệu của người khác.

## Phiên bản được hỗ trợ

Chỉ bản phát hành mới nhất (và bản vá ngay trước nếu có) được nhận bản sửa bảo mật. App tự cập nhật qua GitHub Releases.

## Mô hình bảo mật

| Lớp | Biện pháp |
|---|---|
| Giao diện | Chỉ webview `ui` được cấp quyền gọi lệnh Tauri (`capabilities/ui.json`). Mọi lệnh phải khai báo tường minh ở `build.rs`; webview của các trang mạng xã hội không có quyền nào |
| Nội dung trang | CSP chặt cho giao diện (`default-src 'self'`, không script ngoài); các trang mạng xã hội chạy trong WebView2 với sandbox của Chromium |
| Cập nhật | Bản cài phải được ký bằng khóa minisign tương ứng khóa công khai nhúng trong app; tải qua HTTPS từ GitHub Releases. Khóa riêng không nằm trong repo |
| Phiên đăng nhập | Mỗi tài khoản một thư mục dữ liệu WebView2 riêng |
| Mật khẩu proxy | Mã hóa bằng Windows DPAPI (gắn với tài khoản Windows) |
| Khóa app | Mật khẩu băm bằng Argon2id |
| Sổ khách, nhắc việc, bản sao lưu | Argon2id (khóa dẫn xuất) + XChaCha20-Poly1305 |
| Mạng | Proxy theo tài khoản; chặn WebRTC lộ IP; không có server của dự án, không telemetry |
| Mở rộng | Phụ thuộc Rust ghim phiên bản trong `Cargo.lock`; npm ghim phiên bản trong `package.json`/`package-lock.json` |

## Giới hạn đã biết (không phải lỗ hổng)

- **Khóa app chỉ là lớp che giao diện.** Người dùng được tài khoản Windows của bạn (hoặc mã độc chạy dưới quyền đó) đọc được `profiles.json`, `book.dat` và cookie phiên trong `%LOCALAPPDATA%\vn.multisocials.desktop\`. Cookie/phiên đăng nhập **không được mã hóa thêm** trên đĩa. Hãy bật BitLocker, khóa màn hình Windows khi rời máy và dùng hồ sơ Windows riêng.
- **Quên mật khẩu khóa app / mật khẩu sao lưu** thì không khôi phục được dữ liệu đã mã hóa.
- **Bộ cài Windows chưa ký code-signing**, nên SmartScreen có thể cảnh báo "Windows protected your PC". Bản cập nhật vẫn được kiểm tra chữ ký minisign trước khi cài. Hãy tải bộ cài từ đúng trang GitHub Releases của repo.
- **Bản `harness`** (bật tính năng Cargo `harness`) mở cổng DevTools trên localhost cho từng webview. Không dùng bản này với tài khoản thật. Bản phát hành chính thức không bật tính năng này.
- **Điều khoản nền tảng:** việc dùng nhiều tài khoản có thể dẫn tới bị nền tảng hạn chế/khóa tài khoản; đây không phải lỗ hổng của app.
- **Lỗ hổng trong WebView2/Chromium, Windows hoặc trang mạng xã hội** nên báo cho nhà cung cấp tương ứng.
- **Tính năng chèn câu trả lời mẫu** mô phỏng thao tác gõ/dán trong trang. Trang độc hại không thể điều khiển app qua tính năng này; app chỉ gửi văn bản do người dùng chọn vào ô đang focus của tài khoản đang xem.

## Phạm vi

Trong phạm vi: vượt quyền từ trang mạng xã hội sang lệnh Tauri, cài bản cập nhật giả mạo/không ký, lộ khóa ký, đọc/ghi file ngoài ý muốn, rò rỉ IP thật khi đã cấu hình proxy, vượt qua khóa app để thấy nội dung trang trong app, XSS trong webview giao diện.

Ngoài phạm vi: tấn công vật lý, người dùng có quyền quản trị/mã độc trên máy, lỗ hổng của bên thứ ba chưa được vá, việc nền tảng khóa tài khoản.
