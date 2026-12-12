# STATUS — cập nhật 11/12/2026

## Đổi hướng (C8)
Bỏ app desktop (bản 0.1.x, release GitHub vẫn còn nhưng không dùng nữa). Đang làm giai đoạn 1W: web app trên VPS.

## Giai đoạn 1W
Xong và đã kiểm bằng chạy thật (Linux, môi trường Claude):
- T1–T4: backend thành web server, khóa chủ dạng file, đăng nhập/phiên/mã thiết lập/khóa IP, giao diện mới (đăng nhập, thiết lập, danh sách website, thêm, xóa có gõ tên xác nhận, đổi mật khẩu). 13 test core + 23 test backend đạt. Đã chạy thử giao diện bằng trình duyệt headless.
- T8: sao lưu DB hằng ngày, giữ 14 bản (test backup).
- T5–T6: Dockerfile, docker-compose, CI build + smoke container + đẩy GHCR + deploy SSH: viết xong, CI sẽ kiểm (môi trường Claude không có Docker).

Đã deploy (11/12): container `seo-manager` trên VPS 139.180.214.2, nối vào Caddy của bộ n8n (Caddyfile ở /home/n8n/Caddyfile, có bản sao lưu), https://seo.duan-batdongsan.com/api/health trả 200 từ chính VPS. CI run cho e398703 xanh.

Chờ sếp:
- Tạo tài khoản bằng mã thiết lập (mã đổi mỗi lần container khởi động lại khi chưa có tài khoản; lấy ở log bước deploy).
- Đăng nhập thử từ máy A và B (W1), góp ý giao diện (W9).

## Giai đoạn 2W (11/12)
- Đã lên web: kết nối WordPress, sức khỏe web (6 giờ/lần), tải bài + chấm điểm SEO (mỗi ngày), Search Console qua service account, từ khóa + vị trí từ Search Console. 35 test backend + 13 test core đạt; giao diện đã chạy thử với WordPress giả.
- Chờ sếp: mật khẩu ứng dụng WordPress cho từng web; thiết lập service account Google (hướng dẫn trong Cài đặt).
- Tiếp theo: T13 viết/đăng bài bằng Claude (chờ chốt cách gọi Claude trên VPS).

### T13 (11/12): Claude viết bài + đăng WordPress
- Sếp chọn dùng gói Claude Max (token `claude setup-token`, dán ở Cài đặt). D13, C11, W15–W17.
- Backend: ClaudeRunner (Claude Code CLI trong image, không công cụ, thư mục tạm), WriterService (hàng đợi 1 bài, chấm điểm, sửa, viết lại, đăng nháp/đăng ngay, xóa chỉ trong app). Test writer.test.ts (5), tổng backend 40 đạt.
- Giao diện: tab "Viết bài bằng Claude" trong chi tiết website, thẻ Claude trong Cài đặt. Đã chạy thử Playwright, không lỗi trang.
- Còn: sếp dán token; kiểm thật trên VPS (CLI trong container gọi được Claude bằng token gói).

### 12/12: kết nối thật + Tổng quan (T14)
- VPS: 2 web (duan-batdongsan.com, vinhomes-center.com) đã nối WordPress (2.812 bài), Search Console đăng nhập Google (OAuth) đã tải dữ liệu, token Claude đã lưu (đã gọi thử thành công khi lưu). Chưa có bài Claude, chưa có từ khóa theo dõi.
- C12 (lỗi WordPress), C13 (OAuth GSC), C14/W18 (Tổng quan + cơ hội từ khóa, test overview). Tổng backend 50 test.
- Còn: T9 làm lại giao diện cho sếp duyệt.

### T19 (12/12): phần mềm lấy ảnh trên máy tính (W23, D16, C19)
- Sếp không muốn dùng Drive (hết chỗ). Thay bằng agent PowerShell 5.1 (`apps/web/public/agent.ps1`, phục vụ ở `/agent.ps1`), tải file `SeoManagerAnh.cmd` gắn mã riêng ở Cài đặt → chọn thư mục → chạy ngầm, lối tắt Startup, token mã hóa DPAPI, tự cập nhật khi script trên app đổi (so SHA-256).
- Backend: `agent/service.ts` (LocalAgents: token băm, đồng bộ danh sách file, ảnh nhỏ ở `/data/thumbs`, tìm theo tên không dấu, xin ảnh gốc qua long poll 25 giây, máy tắt >75 giây → agent_offline), migration 8. Nguồn ảnh `local` đứng sau Media web khi tự chọn; Drive vẫn còn code nhưng ẩn khỏi giao diện.
- Test: agent.test.ts (5) trên Linux; agent-windows.test.ts chạy agent.ps1 thật trên windows-latest (CI job agent-windows, deploy chờ job này).
- Còn: sếp cài trên máy nhà/công ty.
