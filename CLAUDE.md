# Hướng dẫn cho Claude khi làm dự án SEO Manager

## Đọc trước mỗi lượt làm việc
1. `docs/STATUS.md` — đang ở đâu, việc gì còn mở.
2. `docs/PLAN.md` — task của giai đoạn hiện tại.
3. `docs/PRD.md` và `docs/TECH-SPEC.md` — yêu cầu và thiết kế. Tài liệu thiết kế đầy đủ là Claude Doc (link trong TECH-SPEC).
Không dựa vào trí nhớ của cuộc trò chuyện. Tài liệu là nguồn sự thật.

## Lệnh
- Cài: `pnpm install` (Node ≥ 22.12, pnpm 10).
- Build lõi trước khi test backend: `pnpm --filter @seo/core build`.
- Test: `pnpm --filter @seo/core --filter @seo/backend test` (gồm test kill tiến trình).
- Typecheck: `pnpm typecheck`.
- Chạy backend riêng: `pnpm dev:backend` (đặt `SEO_SECRET_STORE=memory` nếu máy không có kho bí mật).
- Đóng gói sidecar: `pnpm --filter @seo/desktop stage-sidecar`, rồi `node apps/desktop/scripts/smoke-sidecar.mjs`.
- Chạy app desktop: `pnpm dev:desktop` (cần Rust; bản debug dùng `node` trong PATH và `apps/backend/dist/server.cjs`).
- Bộ cài Windows: CI `.github/workflows/ci.yml` trên windows-latest, artifact `seo-manager-windows-installer`.
- Phát hành bản mới (app tự cập nhật, R13): `node scripts/set-version.mjs X.Y.Z`, viết `docs/release-notes/vX.Y.Z.md`, commit, push lên main. CI ký bằng secret `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` và tự tạo tag + release vX.Y.Z nếu chưa có (sếp chốt 10/12; môi trường Claude không đẩy được tag). Không đổi `plugins.updater.pubkey` trừ khi thay khóa (máy đã cài sẽ không nhận bản mới).

## Cấu trúc
- `packages/core` — HLC, ID (UUIDv7, UUIDv5 tất định), mã hóa (Argon2id, XChaCha20-Poly1305). Không phụ thuộc DB.
- `apps/backend` — sidecar Node: Fastify, SQLite (better-sqlite3) + Drizzle, migration, outbox, vault.
- `apps/desktop` — Tauri 2 (Rust) + React. Rust khởi động và giám sát sidecar.

## Quy ước bắt buộc
- Mọi ghi vào bảng đồng bộ đi qua `SyncWriter.write` (apps/backend/src/sync/outbox.ts): dữ liệu, sự kiện outbox, field clock và HLC nằm trong MỘT transaction. Không ghi thẳng bảng đồng bộ ở chỗ khác.
- Migration chỉ THÊM bảng/cột. Không sửa migration đã phát hành; thêm migration mới.
- Mọi giá trị cấu hình nằm trong `apps/backend/src/config.ts`. Không đọc `process.env` ở chỗ khác.
- stdout của sidecar chỉ dành cho dòng `{"event":"ready",...}`. Log ghi file (và stderr khi `SEO_LOG_STDERR=1`).
- Bí mật: chỉ qua `Vault`. Không ghi mật khẩu, token, cụm mật khẩu ra log hay DB dạng rõ. Code gọi AI không bao giờ nhận `Vault`.

## Điều cấm
- Không thêm dịch vụ trả phí, VPS mới, SERP API trả phí khi sếp chưa đồng ý.
- Không vượt CAPTCHA, không né chống bot, không giả mạo thiết bị.
- Không đổi cấu hình chung của n8n của sếp (có hệ thống khác đang chạy trên đó).
- Không thao tác rủi ro cao (xóa, redirect, gộp, đổi URL, sửa hàng loạt) mà không có bước xác nhận.
- Không tự lệch khỏi đặc tả: sửa đặc tả trước, ghi vào `docs/CHANGES.md`, rồi mới code.
