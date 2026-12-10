# STATUS — cập nhật 10/12/2026

## Giai đoạn 1 — Core Desktop App: đang làm

Xong và đã kiểm tra bằng chạy thật (Linux, trong môi trường của Claude):
- T1–T9: 12 test core + 17 test backend đạt, gồm test kill tiến trình 5 lần (R7) và test giao thức sidecar.
- T10: shell Rust biên dịch được (`cargo check`). Chưa chạy thử giao diện vì môi trường không có màn hình.
- T11: frontend build được.
- T12: đóng gói sidecar và smoke test chạy được trên Linux với kho bí mật bộ nhớ.

Chưa kiểm tra:
- Build và smoke test trên Windows (CI chưa chạy vì chưa có repo GitHub).
- R1, R2, R12 trên máy thật của sếp (T13).
- Kho bí mật Windows Credential Manager thật (smoke test CI sẽ kiểm).

## Vấn đề mở
- Bộ cài lớn vì kèm node.exe (~80 MB trên Windows). Cân nhắc tối ưu ở giai đoạn 10.
- Fastify cảnh báo không đáng kể; không có lỗi.
