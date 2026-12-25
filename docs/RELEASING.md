# Phát hành và cập nhật từ xa

App tự cập nhật qua **GitHub Releases** của [`luantran-working/Multi-Socials`](https://github.com/luantran-working/Multi-Socials) bằng plugin chính thức `tauri-plugin-updater`.

## Cách hoạt động

- App hỏi endpoint cố định:
  `https://github.com/luantran-working/Multi-Socials/releases/latest/download/latest.json`
  (`plugins.updater.endpoints` trong `src-tauri/tauri.conf.json`).
- `latest.json` do `tauri-action` tạo trong workflow, chứa phiên bản, ghi chú, ngày phát hành và với mỗi nền tảng là URL bộ cài + chữ ký minisign.
- Bộ cài được **ký** bằng khóa riêng. App kiểm tra chữ ký bằng khóa công khai nhúng trong `plugins.updater.pubkey` trước khi cài. Sai chữ ký → từ chối, báo lỗi, không chạy installer.
- GitHub chỉ phục vụ `/releases/latest/` cho bản **đã publish** và **không phải prerelease**. Bản nháp (draft) không ảnh hưởng tới người dùng.
- Trong app: Cài đặt › **Cập nhật** (tự kiểm tra khi mở tab), hoặc tự kiểm tra khi khởi động (tối đa 1 lần/ngày), hoặc `Ctrl+K` → "Cập nhật ứng dụng".

```
Tag v1.5.0 ──► GitHub Actions ──► build NSIS + ký (.exe.sig) ──► Draft Release
                                                                   │  (bạn kiểm tra rồi bấm Publish)
                                                                   ▼
                                        /releases/latest/download/latest.json  ◄── App kiểm tra mỗi ngày
```

## Chuẩn bị một lần

### 1. Khóa ký cập nhật

Dự án đã có khóa riêng/công khai tạo bằng `npx tauri signer generate`:

- Trên máy phát hành, chúng nằm ở `%USERPROFILE%\.tauri\multi-socials\`:
  - `multi-socials.key` — **khóa riêng, bí mật, không bao giờ commit/paste lên chat**
  - `multi-socials.key.pub` — khóa công khai (đã dán vào `src-tauri/tauri.conf.json`)
  - `PASSWORD.txt` — mật khẩu của khóa riêng
- Hãy sao lưu hai thứ trên (khóa riêng + mật khẩu) ra nơi an toàn ngoài máy, ví dụ trình quản lý mật khẩu hoặc ổ mã hóa.
- Nếu làm lại từ đầu: `npx tauri signer generate --ci -w "%USERPROFILE%\.tauri\multi-socials\multi-socials.key" -p "<mật khẩu>"`, rồi thay giá trị `plugins.updater.pubkey` bằng **toàn bộ nội dung** file `.key.pub`. Đổi khóa công khai sẽ khiến các bản đã cài không nhận bản ký bằng khóa mới (xem phần Xoay vòng khóa bên dưới).

### 2. GitHub Secrets

Vào repo GitHub → **Settings → Secrets and variables → Actions → New repository secret**:

| Tên secret | Giá trị |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Toàn bộ nội dung file `multi-socials.key` (một dòng base64, không xuống dòng, không thêm ngoặc kép) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Nội dung `PASSWORD.txt` (mật khẩu của khóa) |

`GITHUB_TOKEN` do Actions tự cấp; workflow đã khai báo `permissions: contents: write`.

Nếu thiếu secret, bước **Check updater signing secrets** sẽ dừng ngay với thông báo rõ ràng.

> Repo đang để **public**: đừng bao giờ commit khóa riêng, mật khẩu hay file `.env`. Repo đã có `.gitignore` cho `*.key`, `*.pem`, `.env*`.
> Nếu fork repo về tài khoản khác, đổi `endpoints` trong `tauri.conf.json` sang repo của bạn và tạo bộ khóa riêng; khóa công khai hiện tại chỉ dùng cho repo gốc.

## Quy trình phát hành

### 1. Cập nhật phiên bản

Sửa đồng bộ (ví dụ `1.5.0` → `1.5.1`):

- `package.json` → `"version"`
- `package-lock.json` → chạy `npm install --package-lock-only` để đồng bộ
- `src-tauri/Cargo.toml` → `version`
- `src-tauri/tauri.conf.json` → `"version"` (đây là nguồn phiên bản của app và của `latest.json`)
- `python`/`cargo` không cần sửa tay `Cargo.lock`; `cargo check` sẽ tự cập nhật

Viết mục mới ở đầu [`CHANGELOG.md`](../CHANGELOG.md):

```markdown
## [1.5.1] - 2026-12-26

### Sửa lỗi
- ...
```

Workflow đọc đúng mục có tiêu đề `## [1.5.1]` để làm **release body** và **notes** hiển thị trong app. Không có mục này thì notes chỉ là câu mặc định.

### 2. Kiểm tra trước khi tag

```powershell
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run harness:build
npm run harness -- updates,screens   # hoặc chạy toàn bộ khi máy rảnh
```

### 3. Commit, tag, đẩy

```powershell
git add -A
git commit -m "release: v1.5.1"
git tag v1.5.1
git push origin main
git push origin v1.5.1
```

Đẩy tag `v*` sẽ chạy workflow **Release** (`.github/workflows/release.yml`). Có thể bấm **Run workflow** thủ công trên tab Actions (khi đó workflow dùng `v__VERSION__` lấy từ `tauri.conf.json`).

Workflow sẽ:

1. Kiểm tra tag khớp `version` trong `tauri.conf.json`.
2. Kiểm tra secret ký đã có.
3. Đọc ghi chú từ `CHANGELOG.md`.
4. Build bằng `tauri-action` với `--config src-tauri/tauri.release.json` (bật `createUpdaterArtifacts`), ký bộ cài, tạo **GitHub Release ở dạng nháp** tên `Multi-Socials vX.Y.Z`, tag `vX.Y.Z`, kèm:
   - `Multi-Socials_X.Y.Z_x64-setup.exe`
   - `Multi-Socials_X.Y.Z_x64-setup.exe.sig`
   - `latest.json`

`npm run app:build` (không có `tauri.release.json`) **không** tạo `.sig`, nên người đóng góp không cần khóa ký.

### 4. Kiểm tra bản nháp và publish

Mở tab **Releases** trên GitHub, xem bản nháp:

- Có đủ bộ cài, `.sig` và `latest.json`.
- Mở `latest.json`: `version` đúng, `platforms.windows-x86_64.url` trỏ tới file `.exe`, `signature` là nội dung file `.sig`.
- Tải bộ cài về cài thử trên máy sạch (hoặc cài đè bản cũ).

Sau đó bấm **Publish release**. Từ lúc này app trên mọi máy có thể thấy bản mới (ngay khi bấm "Kiểm tra cập nhật", hoặc trong vòng một ngày ở lần mở kế tiếp).

### 5. Thử luồng cập nhật thật (quan trọng)

1. Cài bản **cũ** (ví dụ 1.4.0) trên máy, đăng nhập một tài khoản.
2. Publish bản mới (ví dụ 1.5.0).
3. Mở app cũ → Cài đặt › Cập nhật → **Kiểm tra cập nhật** → thấy bản mới, ghi chú, **Tải và cài đặt**.
4. App tự đóng, bộ cài chạy ở chế độ passive, app mở lại với phiên bản mới; tài khoản vẫn đăng nhập, bố cục giữ nguyên.
5. Thử trường hợp mất mạng khi kiểm tra: app báo "Không kiểm tra được bản mới…" và không ảnh hưởng gì.

> Bản `harness` đã kiểm tra tự động phần kiểm tra bản mới, giao diện tab Cập nhật, từ chối chữ ký sai và phản hồi 204 (npm run harness -- updates). Bước cài đè thật cần một bản phát hành thật và máy thử, không chạy trong CI.

## Build bản phát hành trên máy (không qua CI)

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = "$env:USERPROFILE\.tauri\multi-socials\multi-socials.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content "$env:USERPROFILE\.tauri\multi-socials\PASSWORD.txt" -Raw).Trim()
npm run release:build
```

Kết quả trong `src-tauri/target/release/bundle/nsis/`:

- `Multi-Socials_X.Y.Z_x64-setup.exe`
- `Multi-Socials_X.Y.Z_x64-setup.exe.sig`

Cách này chỉ tạo file; muốn phân phối thì tạo GitHub Release và tự đính kèm `latest.json` đúng định dạng. Cách khuyến nghị vẫn là đẩy tag để workflow làm tất cả.

## Xử lý sự cố

| Tình huống | Cách xử lý |
|---|---|
| Workflow dừng ở "Check updater signing secrets" | Chưa thêm `TAURI_SIGNING_PRIVATE_KEY` hoặc secret rỗng |
| Workflow dừng ở "Check that the tag matches" | Tag khác `version` trong `tauri.conf.json`; sửa version hoặc xóa tag cũ (`git tag -d`, `git push --delete origin vX.Y.Z`) rồi tag lại |
| Bản nháp thiếu `latest.json` | Chưa có `.sig`: kiểm tra secret, kiểm tra `args: --config src-tauri/tauri.release.json`; đọc log bước "Build, sign and upload" |
| App báo "Không kiểm tra được bản mới" | Chưa publish bản mới nhất, bản mới nhất là prerelease, bản mới nhất thiếu `latest.json`, hoặc mất mạng |
| App tải về nhưng báo "Không tải hoặc cài được bản mới" | Sai chữ ký (khóa công khai không khớp khóa ký), file tải bị hỏng, hoặc quyền ghi tới thư mục cài đặt |
| Đã publish bản lỗi | Publish bản vá có phiên bản cao hơn càng sớm càng tốt. Trước khi publish (còn nháp) chỉ cần xóa nháp. Nếu gỡ một bản đã publish, `/releases/latest` sẽ lùi về bản trước; máy đã cài bản lỗi vẫn ở bản lỗi cho tới khi có bản vá |
| Ghi chú trong app cũ | `notes` lấy từ `releaseBody` lúc workflow chạy. Sửa `CHANGELOG.md` rồi chạy lại workflow (hoặc xóa bản nháp, đẩy lại tag) để tạo lại `latest.json` |
| Release có tag nhưng không qua workflow | `/releases/latest/download/latest.json` sẽ 404 với mọi máy. Luôn phát hành qua workflow hoặc đính kèm `latest.json` hợp lệ |

## Xoay vòng khóa / mất khóa

- **Mất khóa riêng hoặc mật khẩu:** không thể ký bản cập nhật cho các máy đã cài. Cách duy nhất là người dùng tải và cài thủ công bản mới; bản cài tay đó có thể mang khóa công khai mới.
- **Đổi khóa có chủ đích:** tạo cặp khóa mới → phát hành một bản vá ký bằng **khóa cũ** nhưng chứa khóa công khai mới trong `tauri.conf.json`. Máy đã cài nhận bản này qua cơ chế cũ; từ bản kế tiếp ký bằng khóa mới. Không đổi `pubkey` trước khi bản chuyển tiếp được publish, nếu không updater cũ sẽ từ chối.
- **Không** để khóa riêng hoặc mật khẩu trong repo, issue, ảnh chụp màn hình hay lịch sử chat. Nếu lộ, coi như khóa đã bị xâm phạm và thực hiện xoay vòng ngay.
