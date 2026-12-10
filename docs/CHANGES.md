# CHANGES

| Mã | Ngày | Nội dung | Lý do |
|---|---|---|---|
| C1 | 10/12/2026 | Kênh đồng bộ: Drive/OneDrive → P2P Syncthing → n8n tự cài + Drive (bản cuối) | Sếp muốn hai máy tự đồng bộ qua internet, mạng công ty chặn kết nối vào, cần giữ hộ khi một máy tắt; sếp có n8n trên VPS |
| C2 | 10/12/2026 | Không đổi cấu hình chung của n8n (prune, env) | Có hệ thống lớn hơn chạy trên cùng n8n |
| C3 | 10/12/2026 | SERP: ~3 từ khóa chính mỗi web, kiểm hằng ngày; từ khóa phụ theo đợt | Sếp chốt số lượng |
| C4 | 10/12/2026 | better-sqlite3 dùng bản dựng sẵn kèm gói (prebuilds N-API), không biên dịch node-gyp; stage-sidecar cài với --ignore-scripts | CI Windows không có Visual Studio; 13.x đã kèm win32-x64.node. Không đổi yêu cầu/kiến trúc |
| C5 | 10/12/2026 | Thêm R13: nút cập nhật trong app (Tauri updater, bản cài ký minisign, phát hành qua GitHub Releases của repo riêng tư, mã đọc GitHub lưu trong Vault). Phiên bản tăng lên 0.1.1 | Sếp không muốn vào GitHub tải tay mỗi lần có bản mới. Không phát sinh chi phí |
