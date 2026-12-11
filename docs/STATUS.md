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

## R13 — Cập nhật trong app (C5)
- Code xong (T14–T16): 22 test backend đạt (5 test updates mới), cargo check đạt, CI Windows xanh.
- Release v0.1.1 đã phát hành tự động (run 48591812046): `SEO-Manager_0.1.1_x64-setup.exe` + `latest.json` có chữ ký.
- Chưa kiểm tra: cập nhật thật trong app (cần sếp cài 0.1.1, dán mã GitHub, rồi em phát hành 0.1.2 để thử).

## Lỗi 0.1.1 "Backend chưa khởi động được" (C6)
- Sếp báo 11/12 trên máy thật. Đã sửa ở 0.1.2 (đường dẫn `\\?\`, thư mục làm việc, nhật ký stderr, giao diện hiện lý do).
- CI run 48732926982: cài thật bộ cài 0.1.2 trên windows-latest, mở app, backend ghi "backend started" trong 90 giây. Release v0.1.2 đã phát hành.
- 0.1.2 trên máy sếp: "Failed to fetch". Nguyên nhân thật: thiếu CORS cho webview (C7), sửa ở 0.1.3. Lỗi "chưa khởi động được" ở 0.1.1 nhiều khả năng cùng gốc (UI không gọi được backend) cộng chờ 10 giây quá ngắn.

## Vấn đề mở
- Bộ cài 32 MiB (nén) vì kèm node.exe. Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo. Cân nhắc tối ưu ở giai đoạn 10.
- Fastify cảnh báo không đáng kể; không có lỗi.
