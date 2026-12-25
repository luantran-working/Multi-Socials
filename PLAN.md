# Multi-Socials: Kế hoạch phát triển

App Windows dùng cá nhân, mở nhiều tài khoản mạng xã hội cùng lúc trong một cửa sổ, mỗi tài khoản có phiên đăng nhập riêng.

## 1. Đã chốt (25/12/2026)

| Hạng mục | Quyết định |
|---|---|
| Hiển thị | Nhúng trong app, sidebar chuyển tài khoản |
| Nền tảng | Tauri 2 (Rust) + React + TypeScript, dùng WebView2 của Windows. Không dùng Electron |
| Người dùng | Cá nhân, dữ liệu nằm trên máy, không server |
| Quy mô | Dưới 10 tài khoản mở đồng thời |
| Tính năng thêm | Thông báo tập trung, chia màn hình, proxy theo tài khoản, khóa app và sao lưu |

Ngoài phạm vi: giả mạo fingerprint, tạo tài khoản hàng loạt, tự động đăng bài/nhắn tin/kết bạn.

## 2. Kiến trúc

- **Cửa sổ chính** có một webview giao diện (React) và một webview con cho mỗi tài khoản đang mở.
- **Tách phiên:** mỗi tài khoản một `data_directory` riêng. Cookie, localStorage và cache không dùng chung.
- **Rust** quản lý vòng đời webview, vị trí và kích thước, proxy, thông báo, mã hóa.
- **File JSON** (`profiles.json`, ghi nguyên tử) lưu profile, nhóm, cài đặt; dưới vài chục tài khoản thì không cần SQLite. Mật khẩu proxy mã hóa bằng Windows DPAPI.
- **Bảo mật:** webview của trang mạng xã hội không được cấp quyền gọi lệnh Tauri; chỉ webview giao diện được cấp.

Dữ liệu một profile: `id, tên, nền tảng, url, màu, nhóm, ghi chú, thứ tự, proxy, bật thông báo, tự ngủ`.

## 3. Rủi ro kỹ thuật

| Rủi ro | Cách xử lý |
|---|---|
| Nhiều webview trong một cửa sổ còn thuộc cờ `unstable` của Tauri; issue [#10011](https://github.com/tauri-apps/tauri/issues/10011) báo lỗi trắng trang trên Windows và vẫn mở | Làm bản thử ở Giai đoạn 0 trước mọi thứ khác. Ghim chính xác phiên bản Tauri |
| Mỗi thư mục dữ liệu riêng chạy một tiến trình trình duyệt riêng, tốn RAM. Tauri giảm phần vỏ app, còn các trang web vẫn nặng như trên Chrome/Edge | Đo RAM thực tế; giảm bộ nhớ hoặc tạm ngưng tài khoản không dùng |
| Tài khoản bị tạm ngưng sẽ không báo tin mới | Cho chọn theo từng tài khoản: luôn chạy hoặc tự ngủ |
| Sự kiện thông báo của WebView2 chỉ được tài liệu hóa cho loại non-persistent; thông báo đẩy qua service worker có thể không nhận được | Lấy số chưa đọc từ tiêu đề trang, ví dụ `(3) Facebook`, làm nguồn chính |
| Chromium không hỗ trợ SOCKS5 có mật khẩu | Đã làm proxy trung gian cục bộ (`src-tauri/src/proxy.rs`) |
| Google có thể chặn đăng nhập trong webview nhúng | Đăng nhập mạng xã hội bằng email/số điện thoại thay vì nút Google |
| Nền tảng có thể khóa tài khoản theo chính sách của họ | Tách phiên không ngăn được việc này; ưu tiên Business Suite khi quản lý Page |

## 4. Giai đoạn

### Giai đoạn 0: Bản thử kỹ thuật
Hai tài khoản Facebook nhúng cạnh nhau, sidebar tối giản.

**Đạt khi:**
- Mở/đóng app 20 lần không bị trắng trang
- Hai tài khoản đăng nhập song song; khởi động lại vẫn còn đăng nhập
- Đổi kích thước cửa sổ, đổi DPI, gõ tiếng Việt và chuyển focus đều ổn
- Hai profile đi qua hai proxy khác nhau
- Đọc được số chưa đọc; ghi lại RAM khi mở 2, 5 và 10 tài khoản

**Không đạt:** thử mỗi tài khoản một cửa sổ Tauri không viền, ghim vào vùng nội dung của cửa sổ chính. Vẫn là Tauri, tránh được phần nhiều webview trong một cửa sổ.

**Kết quả (25/12/2026):** phần tự động đạt hết, giữ kiến trúc nhiều webview trong một cửa sổ.

| Tiêu chí | Kết quả |
|---|---|
| 20 lần mở app, mỗi lần 5 tài khoản (trang test) | 0 lần trắng trang, sẵn sàng sau khoảng 1,2 giây |
| Tách phiên, giữ phiên sau khi khởi động lại | Đạt (trang test) |
| Đổi kích thước, phóng to, thu nhỏ, chia đôi | Đạt ở tỉ lệ màn hình 100% |
| Mỗi tài khoản một proxy; proxy chết thì không tải trang | Đạt |
| Số chưa đọc từ tiêu đề trang | Đạt (tiêu đề giả lập) |
| RAM, trang đăng nhập Facebook | 2 tài khoản 444 MB, 5 tài khoản 949 MB, 10 tài khoản 1.803 MB |
| Đăng nhập Facebook thật, gõ tiếng Việt, focus, DPI khác 100% | **Chưa kiểm tra, cần làm bằng tay** |

Hai điều cần nhớ khi viết tiếp:
- Truyền `additional_browser_args` làm wry bỏ qua `proxy_url`; proxy phải đặt bằng `--proxy-server`.
- `--force-webrtc-ip-handling-policy` không có tác dụng trên WebView2 159 và để lộ IP thật. Phải dùng `--webrtc-ip-handling-policy`.

Chạy lại: `npm run harness:build`, rồi `npm run harness`. Không đăng nhập tài khoản thật vào bản harness vì nó mở cổng gỡ lỗi.

### Giai đoạn 1: Lõi
- Thêm, sửa, xóa profile; xóa kèm dữ liệu phiên có xác nhận
- Mẫu sẵn: Facebook, Messenger, Zalo, Instagram, TikTok, X và URL tùy chỉnh
- Sidebar, quay lại/tới/tải lại, popup đăng nhập, tải file
- Nhóm, màu, ghi chú, tìm kiếm, kéo thả thứ tự, phím tắt `Ctrl+1..9`
- Chia 1, 2, 4, 6, 9 ô; mở nhiều hơn số ô thì lật trang bằng `Ctrl+Page Up/Down`
- Thu gọn thanh bên bằng `Ctrl+Shift+B`; biểu tượng tài khoản lấy từ trang web
- Trang tự thu nhỏ khi khung hẹp hơn 800px, thanh cuộn mỏng nằm đè lên trang

### Giai đoạn 2: Tính năng ưu tiên
- **Chia màn hình:** 1, 2 hoặc 4 ô, kéo đổi tỉ lệ, nhớ bố cục
- **Thông báo:** số chưa đọc trên sidebar, taskbar và khay hệ thống; thông báo Windows, bấm vào mở đúng tài khoản; tắt tiếng từng tài khoản
- **Proxy:** HTTP/SOCKS5 theo profile, nút kiểm tra IP. Proxy lỗi thì chặn tải trang, không tự chuyển sang mạng thật
- **Tiết kiệm RAM:** tự ngủ sau thời gian không dùng

### Giai đoạn 3: Khóa app và sao lưu
- Khóa bằng mật khẩu (Argon2id), tự khóa khi không dùng. Đây là khóa giao diện: người có quyền vào tài khoản Windows vẫn mở được thư mục dữ liệu
- Xuất/nhập cấu hình profile, mã hóa bằng mật khẩu. Không gồm phiên đăng nhập, nên sang máy mới phải đăng nhập lại

### Giai đoạn 4: Hoàn thiện
- Bộ cài Windows, khởi động cùng Windows, giao diện sáng/tối
- Kiểm thử tách phiên, rò rỉ proxy (gồm WebRTC), chạy liên tục 24 giờ

## 5. Tình trạng (25/12/2026)

Đã viết xong mã của Giai đoạn 1 đến 4 (1.0.0) và cả ba đợt ở mục 6 (1.1.0, 1.3.0). Lần chạy trọn bộ `npm run harness` của 1.3.0 đạt 72/75; ba mục trượt (chuyển không gian liên tiếp, đề nghị nhớ mật khẩu, tự khóa) đạt khi chạy lại riêng sau khi sửa. Chuyển tài khoản liên tục 20 phút không lỗi (đo ở 1.0.0).

**Chưa kiểm tra:**
- Đăng nhập tài khoản thật, gõ tiếng Việt bằng bộ gõ, màn hình tỉ lệ khác 100%
- Bấm vào thông báo Windows, biểu tượng khay, số trên taskbar, khởi động cùng Windows, hộp thoại chọn file sao lưu
- Chạy bộ cài trên máy; bộ cài chưa ký số nên SmartScreen có thể cảnh báo
- Chạy 24 giờ: `npm run harness -- soak 1440`

**Lệnh:** `npm run app` (chạy khi phát triển), `npm run app:build` (exe và bộ cài), `npm run harness:build` rồi `npm run harness` (kiểm thử).

Máy phát triển hay làm rustc crash `0xc0000005`; đặt `CARGO_BUILD_JOBS=4` thì build ổn hơn.

## 6. Mở rộng sau 1.0 (chọn ngày 25/12/2026)

Anh dùng app cho cả ba việc: chat bán hàng, quản lý Page và nick cá nhân.

### Đợt 1 (bản 1.1.0): đã viết xong 25/12/2026
- **Câu trả lời mẫu** (`Ctrl+Shift+K`): điền vào ô chat đang chọn, **không bao giờ tự gửi**. App giả lập thao tác dán; trang không nhận thì chép vào clipboard. Đã thử trên Lexical (khung soạn thảo của Messenger) và ô chữ thường; chưa thử trên Messenger, Zalo đã đăng nhập
- **Tìm nhanh** (`Ctrl+K`): tài khoản, câu mẫu, lệnh, cài đặt; gõ không dấu vẫn ra
- **Không làm phiền:** tạm tắt 30 phút, 1 giờ, tới 7 giờ sáng; lịch hằng ngày cho tất cả hoặc một nhóm. Tắt cả tiếng của tài khoản không đang xem
- **Lịch sử thông báo:** 100 tin gần nhất, chỉ giữ trong bộ nhớ vì là tin nhắn riêng
- **Nhớ mật khẩu:** dùng tính năng của WebView2, tắt được trong Cài đặt, Bảo mật

### Đợt 2 và 3 (bản 1.3.0): đã viết xong 25/12/2026
- **Sổ khách hàng:** tên, SĐT, ghi chú, nhãn, tài khoản đang chat và link hội thoại; lưu nhanh bằng nút trên khung tài khoản. App không tự quét danh sách bạn bè hay tin nhắn. Zalo Web không có link riêng cho từng cuộc chat nên chỉ mở được đúng tài khoản
- **Nhắc việc:** nội dung, giờ, tài khoản, khách hàng (không bắt buộc). Tới giờ báo bằng thông báo Windows, kể cả khi đang bật Không làm phiền; việc quá giờ lúc app tắt sẽ báo khi mở lại
- Hai phần trên nằm trong `book.dat`, mã hóa bằng Windows DPAPI, có trong bản sao lưu
- **Không gian làm việc:** lưu bộ tài khoản đang mở và kiểu chia ô (Cài đặt, Không gian); đổi bằng nút ở đầu thanh bên hoặc `Ctrl+K`. Tài khoản ngoài không gian bị đóng, vẫn giữ đăng nhập
- **Mở link bằng nick khác:** trong menu chuột phải của trang, cho cả link và trang đang xem

### Đợt 4 (bản 1.4.0): thao tác với tài khoản
- **Ghim:** nhóm "Đã ghim" luôn ở đầu, tài khoản vẫn giữ nhóm gốc; `Ctrl+1..9` theo thứ tự mới. Kéo ra khỏi nhóm này là bỏ ghim
- **Menu chuột phải** ở thanh bên và đầu khung: mở, mở cạnh, chi tiết, ghim, chuyển nhóm, tắt tiếng, tải lại, chép link, sửa, nhân bản, cho ngủ, đóng, xóa. Ở tên nhóm: xem, tắt tiếng, đóng cả nhóm. Dùng menu gốc của Windows vì các trang nằm đè lên giao diện
- **Trang chi tiết:** trang đang xem, RAM, dung lượng, khách hàng, việc cần nhắc, thông báo; xóa bộ nhớ đệm hoặc phiên đăng nhập
- **Sửa thông báo:** Zalo, Discord, Telegram, WhatsApp không báo vì trang chưa được cấp quyền thông báo. App nay tự cấp quyền cho trang của chính tài khoản, bật thông báo máy tính của Discord một lần, chuyển thông báo gửi qua service worker về dạng app nhận được (`src/page.js`), và cho trang biết khi cửa sổ thu nhỏ hoặc nằm ở khay. Bấm thông báo thì trang nhận được cú bấm. Zalo không ghi số chưa đọc vào tiêu đề nên app đếm theo thông báo. Có nút gửi thử trong Cài đặt

Chưa chọn: nhiều tab trong một tài khoản, quản lý tải xuống, tiện ích Chrome.

## 7. Tài liệu tham khảo
- [Tauri WebviewBuilder](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html)
- [WebView2 user data folder](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder)
- [WebView2 performance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance)
- [Chromium proxy](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)
