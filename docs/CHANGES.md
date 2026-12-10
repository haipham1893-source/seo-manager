# CHANGES

| Mã | Ngày | Nội dung | Lý do |
|---|---|---|---|
| C1 | 10/12/2026 | Kênh đồng bộ: Drive/OneDrive → P2P Syncthing → n8n tự cài + Drive (bản cuối) | Sếp muốn hai máy tự đồng bộ qua internet, mạng công ty chặn kết nối vào, cần giữ hộ khi một máy tắt; sếp có n8n trên VPS |
| C2 | 10/12/2026 | Không đổi cấu hình chung của n8n (prune, env) | Có hệ thống lớn hơn chạy trên cùng n8n |
| C3 | 10/12/2026 | SERP: ~3 từ khóa chính mỗi web, kiểm hằng ngày; từ khóa phụ theo đợt | Sếp chốt số lượng |

## C4 — better-sqlite3 dùng bản dựng sẵn, không biên dịch (2026-12-10)
- Nội dung: bỏ better-sqlite3 khỏi `onlyBuiltDependencies` (thêm vào `ignoredBuiltDependencies`), `stage-sidecar` cài native với `--ignore-scripts`.
- Lý do: CI Windows lỗi `node-gyp rebuild` (không có Visual Studio). better-sqlite3 13.x đã kèm sẵn file `.node` N-API cho win32-x64 trong `prebuilds/`, không cần biên dịch. Không đổi yêu cầu hay kiến trúc.
