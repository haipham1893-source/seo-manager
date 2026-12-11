# TECH-SPEC — phiên bản 3.0 (11/12/2026)

Đổi hướng sang web app trên VPS (C8). Claude Doc thiết kế v2.0 (https://claude.ai/artifact/VBy4fRrU4EhQgqhXY6pwQy) chỉ còn giá trị ở các phần GSC, SERP, Claude, WordPress, chấm điểm; phần đồng bộ hai máy, job queue phân tán, desktop đã bỏ.

## Kiến trúc
- `packages/core`: ID, mã hóa (Argon2id, XChaCha20-Poly1305). Giữ từ giai đoạn 1.
- `apps/backend`: Fastify + SQLite (better-sqlite3) + Drizzle, phục vụ API `/api/*` và giao diện tĩnh. Giữ: migration chỉ thêm, `SyncWriter` (nay là nhật ký thay đổi/audit), repo websites, Vault, logger redact.
- `apps/web`: React + Vite, build ra file tĩnh để backend phục vụ cùng origin (không cần CORS).
- Agent kiểm hạng (giai đoạn sau): chương trình nhỏ trên máy nhà, gọi API VPS bằng token riêng.

## Quyết định
| # | Quyết định | Phương án bị loại | Lý do |
|---|---|---|---|
| D1 | SQLite trong volume Docker, WAL + synchronous=FULL | Postgres | Một máy chủ, một người dùng; không thêm dịch vụ; sao lưu bằng `VACUUM INTO`. |
| D2 | Migration tự viết, chỉ thêm | drizzle-kit | Giữ từ giai đoạn 1. |
| D3 | Một container `seo-manager`, cổng `127.0.0.1:3010`, `restart: unless-stopped`, giới hạn 512 MB RAM, thư mục `/opt/seo-manager` | Chung compose với n8n | Không đụng n8n và hệ thống đang chạy. |
| D4 | Reverse proxy: dùng proxy đang có trên VPS (dò khi deploy lần đầu), thêm đúng một site cho tên miền con | Cài proxy mới | Tác động tối thiểu. |
| D5 | Image build trên GitHub Actions, chép thẳng sang VPS bằng `docker save | ssh docker load`; deploy qua SSH bằng khóa deploy riêng | Build trên VPS; GHCR (đẩy bị từ chối, và VPS phải giữ mã đăng nhập registry) | VPS không tốn CPU build, không cần registry hay token trên VPS. |
| D6 | Khóa chủ mã hóa bí mật: file `/data/master.key` (600), tạo lần đầu | Keyring Windows | Không còn desktop. Sao lưu file cùng DB. |
| D7 | Đăng nhập: một admin, mật khẩu Argon2id (`crypto_pwhash_str`), phiên lưu DB (băm SHA-256 của token), cookie HttpOnly/Secure/SameSite=Strict | JWT | Thu hồi được phiên, đơn giản. |
| D8 | Thiết lập lần đầu bằng mã ngẫu nhiên in ra log container (CI deploy đọc được) | Mật khẩu mặc định | Không ai lạ chiếm được tài khoản trước sếp. |
| D9 | Giao diện cùng origin với API | Tách domain + CORS | Bỏ cả lớp lỗi CORS. |
