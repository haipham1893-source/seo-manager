# TECH-SPEC — phiên bản 2.2 (10/12/2026)

Thiết kế đầy đủ (kiến trúc, đồng bộ, job queue, kiểm thử I1–I4 và Test 1–10, database, GSC/SERP, Claude, WordPress, rủi ro, kế hoạch 10 giai đoạn):
**Claude Doc: https://claude.ai/artifact/VBy4fRrU4EhQgqhXY6pwQy**

File này chỉ ghi các quyết định kỹ thuật phát sinh khi code, theo dạng: chọn gì, loại gì, vì sao.

## Quyết định giai đoạn 1

| # | Quyết định | Phương án bị loại | Lý do |
|---|---|---|---|
| D1 | SQLite qua better-sqlite3 13 + Drizzle ORM 0.45 | `node:sqlite` | better-sqlite3 ổn định, transaction đồng bộ hợp với outbox; `node:sqlite` còn Release Candidate. Rủi ro module native được kiểm bằng CI Windows. |
| D2 | Migration tự viết (mảng SQL trong `migrations.ts`, bảng `schema_migrations`) | drizzle-kit migrate | Không phụ thuộc file journal khi đóng gói 1 file; luật "chỉ thêm" dễ kiểm. Drizzle dùng cho truy vấn. |
| D3 | `journal_mode=WAL`, `synchronous=FULL` | `synchronous=NORMAL` | Lượng ghi nhỏ; FULL đảm bảo commit nằm trên đĩa trước khi trả về, an toàn khi mất điện. |
| D4 | HLC dạng chuỗi cố định `<ms 15 số>-<đếm 6 số>-<deviceId>` | HLC dạng số 64-bit | So sánh chuỗi = so sánh thời gian, đọc được bằng mắt, deviceId phá hòa. |
| D5 | Mỗi lần ghi: dữ liệu + outbox + field clock + `last_hlc` trong một transaction (`SyncWriter.write`) | Trigger SQLite ghi outbox | Ghi được "chỉ trường đã đổi", HLC tạo ở tầng ứng dụng; trigger khó đọc và khó test. |
| D6 | Sidecar = `node.exe` đi kèm + `server.cjs` (esbuild) + node_modules chỉ chứa module native | pkg / Node SEA | pkg đã ngừng; SEA chưa hỗ trợ tốt addon native. Bộ cài to hơn (~80 MB node.exe), chấp nhận ở giai đoạn 1. |
| D7 | Giao tiếp shell ↔ sidecar: HTTP 127.0.0.1 cổng ngẫu nhiên + token ngẫu nhiên mỗi lần chạy (header `x-app-token`); dòng ready trên stdout; đóng stdin = tắt sạch | Tauri plugin shell, cổng cố định | Không cần quyền plugin; cổng không đụng ứng dụng khác; sidecar không sống sót khi shell chết. |
| D8 | Kho bí mật: Windows Credential Manager qua `@napi-rs/keyring` (DPAPI theo user) | DPAPI gọi trực tiếp, keytar | keytar đã ngừng bảo trì; keyring có bản dựng sẵn cho Windows. |
| D9 | Hai khóa: khóa máy ngẫu nhiên (mã hóa bí mật trong DB) và khóa đồng bộ Argon2id từ cụm mật khẩu + salt chung | Chỉ dùng DPAPI | DPAPI gắn với một máy, máy kia không giải mã được. |
| D10 | Bí mật mã hóa có AAD = `entity/id/tên`, không chép được sang bản ghi khác | Không dùng AAD | Chặn tráo ciphertext giữa các site. |
| D11 | Shell Rust tự khởi động lại sidecar, lùi 0,5 → 10 giây, quá 5 lần trong 60 giây thì dừng | Không tự khởi động lại | Tiêu chí giai đoạn 1. |
| D12 | Cập nhật bằng `tauri-plugin-updater`, bản cài NSIS ký minisign; khóa riêng chỉ nằm trong GitHub Secrets, khóa công khai trong `tauri.conf.json` | Tự viết tải-và-chạy installer | Có kiểm chữ ký sẵn; app chỉ cài bản do CI của sếp ký. Mất khóa riêng → phải cài tay một lần với khóa mới. |
| D13 | Nguồn cập nhật: GitHub Releases của repo riêng tư. Backend tìm release mới nhất + asset `latest.json` bằng mã đọc GitHub (fine-grained, chỉ Contents: Read của repo seo-manager) lưu trong Vault; shell Rust lấy mã qua `/internal/update-source` có `x-supervisor-token` (chỉ Rust biết, webview không thấy) rồi gửi kèm header `Authorization` + `Accept: application/octet-stream` tới API asset. Repo công khai thì không cần mã, cùng một code | Repo công khai bắt buộc; host file trên VPS/n8n; Drive | Miễn phí, giữ kín mã nguồn, không đụng n8n. reqwest bỏ `Authorization` khi GitHub chuyển hướng sang máy chủ lưu file. |
| D14 | Phát hành: `node scripts/set-version.mjs X.Y.Z` → ghi `docs/release-notes/vX.Y.Z.md` → push lên main → CI build, ký, nếu chưa có release vX.Y.Z thì `scripts/publish-release.mjs` tạo release nháp, tải lên `.exe` + `latest.json`, rồi mới công bố. Phiên bản một nguồn: `tauri.conf.json`; backend nhận qua `SEO_APP_VERSION` | Sửa tay nhiều file; đẩy tag git (môi trường Claude bị chặn đẩy tag; sếp chọn CI tự phát hành) | Release dở dang không bao giờ thành "latest". NSIS cài theo user (`currentUser`), updater chạy chế độ `passive` (không hỏi UAC). |
