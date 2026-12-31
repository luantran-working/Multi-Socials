# Lịch sử thay đổi

Các thay đổi đáng chú ý của Multi-Socials. Phiên bản theo [Semantic Versioning](https://semver.org/).

## [1.7.0] - 2026-12-31

### Thêm mới

- **Mở link ra trình duyệt đang mở:** link bấm từ trang mạng xã hội mở thành tab trong trình duyệt bạn đang mở sẵn (ưu tiên trình duyệt mặc định nếu đang chạy); khi không có trình duyệt nào đang mở thì link mở trong cửa sổ riêng của ứng dụng.
- **Cài đặt mới trong tab Hiển thị:** công tắc **Mở link ra trình duyệt đang mở**; tắt đi để luôn mở link trong cửa sổ riêng như trước.

### Thay đổi

- Popup đăng nhập (cửa sổ mở kèm kích thước riêng) vẫn mở trong cửa sổ riêng để giữ phiên đăng nhập của tài khoản.

## [1.6.0] - 2026-12-28

### Thêm mới

- **Bộ chọn ngày giờ (`DateTimePicker` / `DatePicker`) riêng:** thay thế ô `datetime-local` mặc định của hệ thống ở mục Nhắc việc bằng popup lịch tiếng Việt đồng bộ theme sáng/tối, lịch tuần từ T2 đến CN, chọn nhanh tháng/năm, chọn giờ/phút 24h, nút **Xóa**, **Bây giờ**, **Xong**.
- **Chọn tài khoản trong Không gian làm việc:** mục Cài đặt › Không gian cho phép tick chọn/bỏ chọn bất kỳ tài khoản nào (kể cả tài khoản đang đóng), có nút chọn nhanh **Đang mở**, **Tất cả**, **Bỏ chọn** và nút **Sửa** để chỉnh lại không gian đã lưu.
- **Mở rộng bộ component UI dùng chung:** thêm `Input`, `SearchInput` (icon kính lúp + nút xóa tuỳ chỉnh), `TextArea`, `TextAreaField`, `Button`, `Chip`, `Badge`, `EmptyState`, `Status` kèm icon và biến thể `variant="dialog"` cho `Sheet`.

### Thay đổi

- **Cài đặt dạng Dialog:** bấm Cài đặt mở thành hộp thoại modal giữa màn hình có nền mờ thay vì thay thế toàn bộ trang; bấm ra ngoài hoặc nhấn `Escape` để đóng.
- **Chuẩn hoá `placeholder` trên toàn app:** bắt buộc `placeholder` ở mức TypeScript cho các ô nhập (`Input`, `TextField`, `SearchInput`, `TextArea`, `TextAreaField`, `PasswordField`, `Combobox`) và bổ sung placeholder tiếng Việt cho các form còn thiếu (Khách hàng, Cài đặt, Màn hình khóa, Proxy).

### Sửa lỗi

- Căn chỉnh lại icon và chữ trong tất cả button (ví dụ nút **Gửi thử** ở Cài đặt › Thông báo).

## [1.5.0] - 2026-12-25

### Thêm mới

- **Cập nhật trong ứng dụng qua GitHub Releases:** mục Cài đặt › Cập nhật (hoặc `Ctrl+K` → "Cập nhật ứng dụng") kiểm tra bản mới, tải, cài và khởi động lại. Bản cài được ký số và kiểm tra chữ ký trước khi cài.
- **Tự kiểm tra hằng ngày:** khi mở app, tối đa một lần mỗi ngày, app hỏi GitHub Releases. Có bản mới thì hiện thông báo ở thanh dưới (nút "Xem bản mới") và chấm đỏ trên nút Cài đặt. Mất mạng hoặc chưa có bản phát hành thì im lặng.
- **Quy trình phát hành tự động:** GitHub Actions tạo bản nháp GitHub Release kèm bộ cài NSIS, file chữ ký `.sig` và `latest.json`; phát hành bản nháp là bật cập nhật cho mọi máy đang dùng.
- **Tài liệu:** README đầy đủ, hướng dẫn kiến trúc, phát triển, phát hành và chính sách bảo mật trong thư mục [`docs/`](docs/).

### Thay đổi

- Trang Cài đặt có thêm tab **Cập nhật**; các tab hiện có giữ nguyên.
- Dọn mã nguồn: bỏ các file quyền tự sinh khỏi Git (được tạo lại khi build), thêm `.gitignore` cho khóa ký và file tạm.
- Build thường (`npm run app:build`) không cần khóa ký; chỉ bản phát hành mới bật updater artifacts (`src-tauri/tauri.release.json`).

## [1.4.0] - 2026-12-25

### Thêm mới

- **Ghim tài khoản:** nhóm "Đã ghim" luôn ở đầu thanh bên; tài khoản vẫn thuộc nhóm gốc.
- **Menu chuột phải gốc của Windows** trên tài khoản, tên nhóm và đầu khung xem: mở, mở cạnh, chi tiết, ghim, chuyển nhóm, tắt tiếng, tải lại, chép link, sửa, nhân bản, cho ngủ, đóng, xóa; với nhóm: xem, tắt tiếng, đóng cả nhóm.
- **Trang chi tiết tài khoản:** trang đang xem, RAM, dung lượng, khách hàng, việc cần nhắc, thông báo gần đây; xóa bộ nhớ đệm hoặc phiên đăng nhập.

### Sửa lỗi

- **Thông báo Zalo, Discord, Telegram, WhatsApp:** app tự cấp quyền thông báo cho trang của từng tài khoản (kể cả WhatsApp đang bị chặn), bật thông báo máy tính của Discord một lần, và chuyển thông báo gửi qua service worker về dạng app nhận được.
- Trang biết khi app thu nhỏ hoặc nằm ở khay; bấm thông báo mở đúng tài khoản và chuyển cú bấm cho trang.
- Zalo không ghi số chưa đọc trên tiêu đề, app tự đếm theo thông báo.
- Cài đặt › Thông báo có nút **Gửi thử**.

## [1.3.0] - 2026-12-25

### Thêm mới

- **Sổ khách hàng:** lưu tên, số điện thoại, nhãn, ghi chú, tài khoản đang chat và link hội thoại; điền sẵn từ trang đang mở. Tìm bằng `Ctrl+K`. Dữ liệu mã hóa trên máy, có trong bản sao lưu.
- **Nhắc việc:** nội dung, giờ, tài khoản, khách hàng; thông báo Windows kể cả khi bật Không làm phiền; việc quá giờ lúc app tắt sẽ báo khi mở lại.
- **Không gian làm việc:** lưu bộ tài khoản đang mở và kiểu chia ô, chuyển bằng một bấm ở thanh bên hoặc `Ctrl+K`.
- **Mở link bằng tài khoản khác:** qua menu chuột phải trên link hoặc trang.

## [1.1.0] - 2026-12-25

### Thêm mới

- **Câu trả lời mẫu:** `Ctrl+Shift+K` điền câu vào ô chat đang chọn, không bao giờ tự gửi; trang không nhận thì chép vào clipboard kèm nhắc `Ctrl+V`.
- **Tìm nhanh `Ctrl+K`:** tìm tài khoản, câu mẫu, cài đặt, kiểu chia ô; gõ không dấu vẫn ra.
- **Không làm phiền:** tạm tắt 30 phút, 1 giờ, tới 7 giờ sáng; lịch hằng ngày cho tất cả hoặc một nhóm; tắt tiếng tài khoản không đang xem.
- **Lịch sử thông báo:** 100 tin gần nhất, chỉ giữ trong bộ nhớ.
- **Nhớ mật khẩu:** dùng trình quản lý mật khẩu của WebView2, tắt được trong Cài đặt › Bảo mật.
- **Tìm nhanh tài khoản trong thanh bên** (`Ctrl+F`).

### Sửa lỗi

- Đang mở Cài đặt mà bấm thông báo thì tài khoản không hiện ra.

## [1.0.0] - 2026-12-25

### Thêm mới

- Ứng dụng Windows (Tauri 2 + WebView2) mở nhiều tài khoản mạng xã hội cùng lúc, mỗi tài khoản một phiên đăng nhập riêng.
- Mẫu sẵn Facebook, Messenger, Zalo, Instagram, TikTok, X và URL tùy chỉnh; thêm, sửa, xóa, nhân bản, nhóm, ghi chú, màu phân biệt, kéo thả sắp xếp.
- Chia 1, 2, 4, 6, 9 ô, kéo đổi tỉ lệ, lật trang khi mở nhiều tài khoản hơn số ô (`Ctrl+Page Up/Down`).
- Thông báo Windows, số chưa đọc trên thanh bên và taskbar, biểu tượng khay hệ thống, tắt tiếng từng tài khoản.
- Proxy HTTP/SOCKS5 theo tài khoản (có mật khẩu), nút kiểm tra IP; proxy lỗi thì chặn tải trang, không fallback sang mạng thật.
- Cho tài khoản ngủ sau thời gian không dùng; nút ngủ ngay.
- Khóa app bằng mật khẩu (Argon2id), tự khóa khi không dùng máy.
- Sao lưu / khôi phục cấu hình được mã hóa bằng mật khẩu.
- Chạy nền khi đóng cửa sổ, khởi động cùng Windows, giao diện sáng/tối, thu gọn thanh bên (`Ctrl+Shift+B`).
- Lấy favicon trực tiếp từ trang web; thanh cuộn mỏng nổi trên trang; trang tự thu nhỏ cho vừa khung hẹp.
- Bộ component dùng chung: Select dùng bàn phím, Combobox, Segmented, Switch, PasswordField, Sheet chia tab.
