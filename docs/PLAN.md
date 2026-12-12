# PLAN

## Giai đoạn 1W — Web app nền tảng (C8)

| Task | Việc | Yêu cầu | Phụ thuộc | Kiểm tra xong |
|---|---|---|---|---|
| T1 | Bỏ desktop/updater/sidecar; backend thành web server (host 0.0.0.0 trong container, `/api/*`, phục vụ file tĩnh) | W1 | — | test api |
| T2 | Khóa chủ dạng file, bỏ keyring | W6 | T1 | test vault |
| T3 | Đăng nhập, phiên, mã thiết lập, khóa sai mật khẩu | W3, W4 | T1 | test auth |
| T4 | apps/web: đăng nhập, quản lý site (xóa có xác nhận) | W3, W5 | T3 | build + thử trên VPS |
| T5 | Dockerfile + docker-compose, smoke test container trong CI | W1, W2 | T1–T4 | CI chạy container, gọi /api/health |
| T6 | CI đẩy GHCR + deploy SSH (khi có secret) | W7 | T5 | commit mới lên VPS |
| T7 | Dò reverse proxy trên VPS, thêm tên miền con HTTPS | W1 | T6, DNS | mở được từ máy A, B |
| T8 | Sao lưu DB hằng ngày | W8 | T5 | có file backup |
| T9 | Thiết kế lại giao diện, sếp duyệt | W9 | T4 | sếp duyệt |

## Giai đoạn 2W — Tính năng chính

| Task | Việc | Yêu cầu | Kiểm tra xong |
|---|---|---|---|
| T10 | Kết nối WordPress, sức khỏe web, tải bài + chấm điểm SEO, giao diện chi tiết website | W10–W12 | test wordpress, audit; chạy thử với WordPress giả |
| T11 | Search Console (service account): click, hiển thị, vị trí, truy vấn hàng đầu | W13 | test gsc |
| T12 | Từ khóa theo dõi, thứ hạng từ Search Console | W14 | test gsc |
| T13 | Token Claude (Vault) + ClaudeRunner (CLI trong image) + bảng articles + viết bài nền + đăng WordPress (nháp/đăng ngay) + giao diện tab "Viết bài" | W15–W17 | test writer (Claude giả + WordPress giả); CI smoke `claude --version` trong image |
| T14 | Trang Tổng quan + cơ hội từ khóa (W18) | W18 | test overview; chạy thử giao diện |
| T15 | Ảnh cho bài Claude (W19) | W19 | test images; chạy thử giao diện |
| T16 | Fanpage Facebook (W20) | W20 | test facebook; chạy thử giao diện |
| T17 | Thư viện ảnh nhiều nguồn (W21) | W21 | test images |
| T18 | Ảnh Google Drive + caption Fanpage cho bài cũ (W22) | W22 | test drive, facebook |
| T19 | Phần mềm lấy ảnh trên máy tính (W23) | W23 | test agent; CI Windows |
