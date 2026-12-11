# STATUS — cập nhật 11/12/2026

## Đổi hướng (C8)
Bỏ app desktop (bản 0.1.x, release GitHub vẫn còn nhưng không dùng nữa). Đang làm giai đoạn 1W: web app trên VPS.

## Giai đoạn 1W
Xong và đã kiểm bằng chạy thật (Linux, môi trường Claude):
- T1–T4: backend thành web server, khóa chủ dạng file, đăng nhập/phiên/mã thiết lập/khóa IP, giao diện mới (đăng nhập, thiết lập, danh sách website, thêm, xóa có gõ tên xác nhận, đổi mật khẩu). 14 test core + 26 test backend đạt. Đã chạy thử giao diện bằng trình duyệt headless.
- T8: sao lưu DB hằng ngày, giữ 14 bản (test backup).
- T5–T6: Dockerfile, docker-compose, CI build + smoke container + đẩy GHCR + deploy SSH: viết xong, CI sẽ kiểm (môi trường Claude không có Docker).

Chờ sếp:
- Bản ghi DNS A `seo.duan-batdongsan.com` → 139.180.214.2 (sếp đã tạo 11/12).
- Secret `VPS_HOST`, `VPS_SSH_KEY`: sếp đã tạo 11/12.
- T7: nối tên miền con vào reverse proxy đang có trên VPS (bước "VPS overview" của CI cho biết proxy nào).

## Vấn đề mở
- Sau khi có HTTPS, sếp đăng nhập thử từ máy A và B (W1).
