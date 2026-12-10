# STATUS — cập nhật 10/12/2026

## Giai đoạn 1 — Core Desktop App: đang làm

Xong và đã kiểm tra bằng chạy thật (Linux, trong môi trường của Claude):
- T1–T9: 12 test core + 17 test backend đạt, gồm test kill tiến trình 5 lần (R7) và test giao thức sidecar.
- T10: shell Rust biên dịch được (`cargo check`). Chưa chạy thử giao diện vì môi trường không có màn hình.
- T11: frontend build được.
- T12: đóng gói sidecar và smoke test chạy được trên Linux với kho bí mật bộ nhớ.

CI Windows (run 48576993964, commit 5eee9b6) xanh:
- Test core + backend đạt trên windows-latest, typecheck đạt.
- Smoke test sidecar đã đóng gói với kho bí mật Windows Credential Manager thật: đạt.
- Bộ cài `SEO Manager_0.1.0_x64-setup.exe` (32,2 MiB), artifact `seo-manager-windows-installer` (hết hạn 10/03/2027).

Chưa kiểm tra:
- T13: R1, R2, R12 trên máy thật của sếp (máy A và B) — chờ sếp cài thử.

## Vấn đề mở
- Bộ cài 32 MiB (nén) vì kèm node.exe. Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo. Cân nhắc tối ưu ở giai đoạn 10.
- Fastify cảnh báo không đáng kể; không có lỗi.
