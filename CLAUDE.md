# Hướng dẫn cho Claude khi làm dự án SEO Manager

## Đọc trước mỗi lượt làm việc
1. `docs/STATUS.md` — đang ở đâu, việc gì còn mở.
2. `docs/PLAN.md` — task của giai đoạn hiện tại.
3. `docs/PRD.md` và `docs/TECH-SPEC.md` — yêu cầu và thiết kế.
Không dựa vào trí nhớ của cuộc trò chuyện. Tài liệu là nguồn sự thật.

## Hướng hiện tại (C8, 11/12/2026)
Web app quản trị chạy Docker trên VPS sẵn có của sếp (cùng VPS n8n). Không còn app desktop, bộ cài, đồng bộ hai máy. Sếp dặn: luôn chọn cách đơn giản, thông minh nhất.

## Lệnh
- Cài: `pnpm install` (Node ≥ 22.12, pnpm 10).
- Build lõi trước khi test backend: `pnpm --filter @seo/core build`.
- Test: `pnpm --filter @seo/core --filter @seo/backend test`.
- Typecheck: `pnpm typecheck`.
- Chạy local: `pnpm --filter @seo/web build && pnpm dev:backend` (cổng 3000, cookie không Secure), hoặc `pnpm dev:web` (Vite 5173, proxy /api).
- Deploy: push lên main. CI build image, đẩy `ghcr.io/haipham1893-source/seo-manager`, SSH vào VPS chạy `deploy/deploy.sh` (cần secret `VPS_HOST`, `VPS_SSH_KEY`, tùy chọn `VPS_USER`). Mã thiết lập lần đầu in ở log bước deploy.

## Cấu trúc
- `packages/core` — ID, mã hóa (Argon2id, XChaCha20-Poly1305, băm mật khẩu).
- `apps/backend` — Fastify + SQLite (better-sqlite3) + Drizzle. API dưới `/api`, phục vụ luôn giao diện tĩnh (cùng origin, không CORS).
- `apps/web` — React + Vite.
- `deploy/` — docker-compose cho VPS và script deploy.

## Quy ước bắt buộc
- Mọi ghi vào bảng có nhật ký thay đổi đi qua `SyncWriter.write` (apps/backend/src/sync/outbox.ts), trong MỘT transaction.
- Migration chỉ THÊM bảng/cột. Không sửa migration đã phát hành.
- Mọi giá trị cấu hình nằm trong `apps/backend/src/config.ts`. Không đọc `process.env` ở chỗ khác.
- Bí mật: chỉ qua `Vault` (khóa chủ ở `/data/secrets.json`, quyền 600). Không ghi mật khẩu, token ra log hay DB dạng rõ. Code gọi AI không bao giờ nhận `Vault`.
- Mọi API trừ `/api/health` và `/api/auth/{state,login,setup}` cần phiên đăng nhập.

## Điều cấm
- Không thêm dịch vụ trả phí, VPS mới, SERP API trả phí khi sếp chưa đồng ý.
- Không vượt CAPTCHA, không né chống bot, không giả mạo thiết bị.
- Trên VPS: không đụng n8n, container hay cấu hình của hệ thống khác. Chỉ thao tác `/opt/seo-manager`, container `seo-manager`, image có nhãn của repo này, và đúng một site reverse proxy cho tên miền con.
- Không thao tác rủi ro cao (xóa, redirect, gộp, đổi URL, sửa hàng loạt) mà không có bước xác nhận.
- Không tự lệch khỏi đặc tả: sửa đặc tả trước, ghi vào `docs/CHANGES.md`, rồi mới code.
