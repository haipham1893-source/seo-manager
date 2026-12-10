# PLAN

Kế hoạch 10 giai đoạn: xem Claude Doc thiết kế, mục "Bước 5. Kế hoạch triển khai". Dưới đây là task chi tiết của giai đoạn đang làm.

## Giai đoạn 1 — Core Desktop App

| Task | Việc | Yêu cầu | Phụ thuộc | Kiểm tra xong |
|---|---|---|---|---|
| T1 | Monorepo pnpm, tsconfig, CI khung | — | — | `pnpm install` chạy |
| T2 | `@seo/core`: HLC, ID, crypto | R6, R9 | T1 | 12 test core đạt |
| T3 | Backend: config, mở DB (WAL, FULL), migration | R3 | T1 | test migrations |
| T4 | device_id, SyncWriter (outbox + field clock + HLC trong 1 transaction) | R4, R5, R6 | T2, T3 | test outbox |
| T5 | Repo websites (tạo/sửa/xóa mềm) làm bảng đồng bộ đầu tiên | R5 | T4 | test outbox, api |
| T6 | Vault: khóa máy trong keyring, bí mật mã hóa, khóa đồng bộ | R8, R9 | T2, T3 | test vault |
| T7 | Fastify API + token, logger có redact | R10, R11 | T4–T6 | test api |
| T8 | Sidecar entry: dòng ready, đóng stdin = tắt sạch | R1 | T7 | test server |
| T9 | Test kill tiến trình | R7 | T5 | test crash |
| T10 | Tauri shell Rust: khởi động, giám sát, tự khởi động lại sidecar | R1, R2 | T8 | cargo check; thử thật trên Windows |
| T11 | React: màn hình trạng thái, thêm/xóa website, đặt cụm mật khẩu | R1, R5, R9 | T10 | thử thật trên Windows |
| T12 | Đóng gói sidecar + smoke test + CI build NSIS | R8, R12 | T8, T10 | CI xanh, có artifact |
| T13 | Cài sạch trên máy A và B, kiểm R1, R2 bằng tay | R1, R2, R12 | T12 | sếp xác nhận |
| T14 | Backend: lưu mã GitHub trong Vault, `/updates/*`, `/internal/update-source` | R13 | T7 | test updates |
| T15 | Shell Rust: plugin updater, lệnh `check_update`/`install_update`, đóng backend trước khi cài; giao diện nút cập nhật | R13 | T10, T14 | cargo check; thử thật trên Windows |
| T16 | CI ký bản cài + phát hành release khi phiên bản mới lên main; script đổi phiên bản | R13 | T12 | release v0.1.1 có `.exe` + `latest.json`; cài 0.1.1 rồi cập nhật lên 0.1.2 trong app |
