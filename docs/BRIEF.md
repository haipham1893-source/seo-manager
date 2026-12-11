# BRIEF — Multi-site SEO Manager

## ĐỔI HƯỚNG 11/12/2026 (thay thế phần desktop/hai máy bên dưới)
Sếp chốt: web app quản trị chạy trên VPS sẵn có của sếp (cùng VPS với n8n tự cài, trong Docker riêng, không đụng n8n và hệ thống đang chạy). Máy công ty và máy nhà chỉ mở trình duyệt. Bỏ app desktop, bộ cài, cập nhật, đồng bộ hai máy. Kiểm hạng Google bằng trình duyệt chạy trên một máy nhà/công ty dạng agent nhỏ báo kết quả về VPS (IP VPS dễ bị Google chặn). Sếp dặn: luôn chọn cách đơn giản, thông minh nhất.
Phần dưới đây là lịch sử, chỉ còn giá trị ở các quyết định không dính tới desktop/đồng bộ (WordPress, Claude Max, SERP, chi phí, xác nhận thao tác rủi ro).

## Ý tưởng gốc (sếp, 09–10/12/2026)
Phần mềm desktop Windows quản trị 10–50 website WordPress: tự động đăng bài, SEO tối đa, theo dõi thứ hạng, phân tích Search Console, dùng Claude (gói Max) để viết và phân tích. Cài trên hai máy ngang hàng: máy A (công ty) và máy B (nhà), dữ liệu tự đồng bộ, làm tiếp được việc của nhau.

## Quyết định đã chốt
- Stack: Tauri 2 + React + TypeScript; backend Node/Fastify chạy sidecar; SQLite + Drizzle riêng mỗi máy; Playwright (Edge) cho SERP; WordPress REST API; Claude qua Claude Code CLI đăng nhập gói Max.
- Không VPS mới, không Postgres/Redis, không SERP/keyword API trả phí, không chi phí định kỳ ngoài Claude Max.
- Đăng bài thường tự động; thao tác rủi ro cao cần xác nhận.
- Đồng bộ hai máy: n8n sếp tự cài trên VPS sẵn có làm trạm trung chuyển (HTTPS), Google Drive giữ file trên 1 MB. Gói mã hóa đầu cuối. Không đổi cấu hình chung của n8n (có hệ thống lớn hơn đang chạy), tải thấp, không lưu lịch sử lượt chạy thành công. Được tạo workflow "SEO Manager Sync". Drive dùng chung tài khoản Google với GSC.
- Chế độ "Bàn giao rồi tắt máy": máy cũ đẩy gói cuối lên n8n, có xác nhận thì tự tắt.
- Mạng: máy A VNPT, máy B FPT.
- Chấp nhận rủi ro điều khoản Google khi kiểm thứ hạng bằng trình duyệt.
- Mỗi web khoảng 3 từ khóa chính (30–150 tổng, kiểm hằng ngày), thỉnh thoảng kiểm đợt từ khóa phụ.

## Giả định đang dùng (chưa được sếp trả lời riêng — câu 6–13 trong tài liệu thiết kế)
Chỉ sếp dùng; hỗ trợ Yoast và Rank Math qua plugin phụ trợ nhỏ; nhập cụm mật khẩu đồng bộ trên mỗi máy và giữ mã khôi phục giấy; giữ Tauri; site xóa giữ 30 ngày; báo cáo ngày theo quy tắc, AI chỉ viết báo cáo tuần/tháng; thị trường Việt Nam là chính; một dev cùng Claude Code, 22–30 tuần.
