# PRD — phiên bản 3.0 (11/12/2026)

Đổi hướng sang web app trên VPS (C8). Yêu cầu giai đoạn 1 desktop (R1–R13 bản 2.2) đã bỏ; xem git history nếu cần.

## Giai đoạn 1W — Web app nền tảng

| Mã | Mô tả | Ưu tiên | Tiêu chí nghiệm thu |
|---|---|---|---|
| W1 | Web app chạy trong một container Docker riêng trên VPS, chỉ nghe 127.0.0.1, ra ngoài qua reverse proxy HTTPS ở tên miền con | Bắt buộc | Mở `https://<tên miền con>` từ máy A và B → trang đăng nhập. Container dừng/khởi động lại không ảnh hưởng n8n. |
| W2 | Dữ liệu SQLite nằm trong volume, còn nguyên khi deploy lại hoặc khởi động lại | Bắt buộc | Thêm site → deploy bản mới → site còn. (test migrations, crash) |
| W3 | Đăng nhập một tài khoản quản trị; lần đầu đặt mật khẩu bằng mã thiết lập in trong log | Bắt buộc | Chưa có tài khoản → chỉ đặt được mật khẩu khi đúng mã thiết lập; mật khẩu băm Argon2id; sai 5 lần trong 15 phút → khóa 15 phút theo IP; cookie phiên HttpOnly, Secure, SameSite=Strict, hết hạn 30 ngày; đăng xuất xóa phiên. (test auth) |
| W4 | Mọi API trừ health, đăng nhập, thiết lập đều cần phiên hợp lệ | Bắt buộc | Không cookie → 401. (test auth) |
| W5 | Quản lý website: thêm, sửa, xóa mềm, có xác nhận khi xóa | Bắt buộc | (test api) |
| W6 | Bí mật (mật khẩu ứng dụng WordPress, token OAuth) mã hóa trong DB bằng khóa chủ trong volume (file quyền 600) | Bắt buộc | Không tìm thấy chuỗi bí mật trong file DB. (test vault) |
| W7 | Deploy tự động: đẩy lên main → CI test, build image, đẩy GHCR, SSH vào VPS kéo image và khởi động lại | Bắt buộc | Commit mới lên main → trong 15 phút trang web chạy bản mới (hiện số phiên bản). |
| W8 | Sao lưu DB hằng ngày, giữ 14 bản trong volume | Nên có | Có file backup theo ngày. |
| W9 | Giao diện quản trị gọn, đẹp (thanh bên, bảng site, trạng thái) | Bắt buộc | Sếp duyệt bản thiết kế. |

## Ngoài phạm vi 1W
Kiểm hạng (agent máy nhà), GSC, kết nối WordPress, Claude, đăng bài: các giai đoạn sau.
