# CHANGES

| Mã | Ngày | Nội dung | Lý do |
|---|---|---|---|
| C1 | 10/12/2026 | Kênh đồng bộ: Drive/OneDrive → P2P Syncthing → n8n tự cài + Drive (bản cuối) | Sếp muốn hai máy tự đồng bộ qua internet, mạng công ty chặn kết nối vào, cần giữ hộ khi một máy tắt; sếp có n8n trên VPS |
| C2 | 10/12/2026 | Không đổi cấu hình chung của n8n (prune, env) | Có hệ thống lớn hơn chạy trên cùng n8n |
| C3 | 10/12/2026 | SERP: ~3 từ khóa chính mỗi web, kiểm hằng ngày; từ khóa phụ theo đợt | Sếp chốt số lượng |
| C4 | 10/12/2026 | better-sqlite3 dùng bản dựng sẵn kèm gói (prebuilds N-API), không biên dịch node-gyp; stage-sidecar cài với --ignore-scripts | CI Windows không có Visual Studio; 13.x đã kèm win32-x64.node. Không đổi yêu cầu/kiến trúc |
| C5 | 10/12/2026 | Thêm R13: nút cập nhật trong app (Tauri updater, bản cài ký minisign, phát hành qua GitHub Releases của repo riêng tư, mã đọc GitHub lưu trong Vault). Phiên bản tăng lên 0.1.1 | Sếp không muốn vào GitHub tải tay mỗi lần có bản mới. Không phát sinh chi phí |
| C6 | 11/12/2026 | Sửa lỗi backend không khởi động trên máy sếp (0.1.1): đường dẫn tài nguyên dạng `\\?\` được đổi thành dạng thường, thư mục làm việc của sidecar, ghi stderr ra `sidecar-stderr.log`, giao diện hiện lý do lỗi; CI cài thật bộ cài và kiểm app khởi động được backend. Bản 0.1.2 | Lỗi thật ở máy sếp; CI trước đó chỉ thử sidecar riêng, không thử app đã cài |
| C7 | 11/12/2026 | Backend trả lời CORS preflight cho origin của webview (`http://tauri.localhost`…, danh sách trong config.ts), kèm Allow-Private-Network; CI giờ kiểm giao diện app đã cài nhận được 200 từ backend, không chỉ kiểm tiến trình backend. Bản 0.1.3 | 0.1.2 trên máy sếp báo "Failed to fetch": backend chạy nhưng webview bị chặn CORS. CI cũ không bắt được vì không kiểm đường giao diện → backend |
| C8 | 11/12/2026 | ĐỔI HƯỚNG: bỏ app desktop Tauri, hai máy, đồng bộ, bộ cài, updater. Thay bằng web app Docker trên VPS sẵn có (cùng VPS n8n, không đụng n8n), truy cập bằng trình duyệt; kiểm hạng Google bằng agent trên máy nhà/công ty. PRD 3.0, TECH-SPEC 3.0, PLAN giai đoạn 1W | Sếp chốt: cách đơn giản nhất, không phải cài/cập nhật/đồng bộ |
| C9 | 11/12/2026 | Deploy không qua GHCR: chép image bằng `docker save | ssh docker load` | GHCR từ chối đẩy bằng GITHUB_TOKEN; cách mới đơn giản hơn, VPS không cần token registry |
| C10 | 11/12/2026 | Thứ tự tính năng 2W: WordPress + sức khỏe + SEO on-page → Search Console → thứ hạng từ khóa lấy từ Search Console (thay vì dò Google bằng trình duyệt; agent trình duyệt chỉ còn là phương án bổ sung) → Claude viết/đăng bài | Sếp hỏi tính năng đâu; chọn thứ tự cho giá trị sớm nhất, cách đơn giản và không bị Google chặn |
| C11 | 11/12/2026 | Thêm W15–W17 (Claude viết bài, đăng WordPress) theo D13: Claude Code CLI trong image, token `claude setup-token` của gói Max lưu Vault | Tính năng chính còn lại của đặc tả; dùng gói Max sẵn có, không chi phí thêm |
