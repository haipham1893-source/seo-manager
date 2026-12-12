# TECH-SPEC — phiên bản 3.0 (11/12/2026)

Đổi hướng sang web app trên VPS (C8). Claude Doc thiết kế v2.0 (https://claude.ai/artifact/VBy4fRrU4EhQgqhXY6pwQy) chỉ còn giá trị ở các phần GSC, SERP, Claude, WordPress, chấm điểm; phần đồng bộ hai máy, job queue phân tán, desktop đã bỏ.

## Kiến trúc
- `packages/core`: ID, mã hóa (Argon2id, XChaCha20-Poly1305). Giữ từ giai đoạn 1.
- `apps/backend`: Fastify + SQLite (better-sqlite3) + Drizzle, phục vụ API `/api/*` và giao diện tĩnh. Giữ: migration chỉ thêm, `SyncWriter` (nay là nhật ký thay đổi/audit), repo websites, Vault, logger redact.
- `apps/web`: React + Vite, build ra file tĩnh để backend phục vụ cùng origin (không cần CORS).
- Agent kiểm hạng (giai đoạn sau): chương trình nhỏ trên máy nhà, gọi API VPS bằng token riêng.

## Quyết định
| # | Quyết định | Phương án bị loại | Lý do |
|---|---|---|---|
| D1 | SQLite trong volume Docker, WAL + synchronous=FULL | Postgres | Một máy chủ, một người dùng; không thêm dịch vụ; sao lưu bằng `VACUUM INTO`. |
| D2 | Migration tự viết, chỉ thêm | drizzle-kit | Giữ từ giai đoạn 1. |
| D3 | Một container `seo-manager`, cổng `127.0.0.1:3010`, `restart: unless-stopped`, giới hạn 512 MB RAM, thư mục `/opt/seo-manager` | Chung compose với n8n | Không đụng n8n và hệ thống đang chạy. |
| D4 | Reverse proxy: Caddy đang có của bộ n8n (container giữ 80/443). `deploy/proxy.sh` nối container app vào mạng của Caddy, thêm đúng một khối `seo.duan-batdongsan.com { reverse_proxy seo-manager:3000 }` nếu chưa có, sao lưu trước, `caddy validate` rồi `caddy reload` (không khởi động lại n8n), lỗi thì trả bản cũ. Sếp đồng ý 11/12 | Cài proxy mới (cổng đã bị giữ) | Tác động tối thiểu. |
| D5 | Image build trên GitHub Actions, chép thẳng sang VPS bằng `docker save | ssh docker load`; deploy qua SSH bằng khóa deploy riêng | Build trên VPS; GHCR (đẩy bị từ chối, và VPS phải giữ mã đăng nhập registry) | VPS không tốn CPU build, không cần registry hay token trên VPS. |
| D6 | Khóa chủ mã hóa bí mật: file `/data/master.key` (600), tạo lần đầu | Keyring Windows | Không còn desktop. Sao lưu file cùng DB. |
| D7 | Đăng nhập: một admin, mật khẩu Argon2id (`crypto_pwhash_str`), phiên lưu DB (băm SHA-256 của token), cookie HttpOnly/Secure/SameSite=Strict | JWT | Thu hồi được phiên, đơn giản. |
| D8 | Thiết lập lần đầu bằng mã ngẫu nhiên in ra log container (CI deploy đọc được) | Mật khẩu mặc định | Không ai lạ chiếm được tài khoản trước sếp. |
| D9 | Giao diện cùng origin với API | Tách domain + CORS | Bỏ cả lớp lỗi CORS. |
| D10 | Bảng cache (wp_posts, site_checks, gsc_*, keyword_daily) ghi thẳng bằng better-sqlite3, không qua SyncWriter | Ghi qua nhật ký thay đổi | Dữ liệu dựng lại được từ WordPress/Google, không cần nhật ký. |
| D11 | Search Console qua service account (JWT RS256 tự ký bằng node:crypto, không thêm thư viện) | OAuth người dùng | OAuth ở chế độ Testing hết hạn refresh token sau 7 ngày; service account không cần màn hình đồng ý. |
| D16 | Phần mềm máy tính = PowerShell 5.1 có sẵn trên Windows 10/11 (System.Drawing làm ảnh nhỏ), không cần cài runtime hay ký mã; tải về là một file .cmd chứa mã kết nối riêng, cài vào %LOCALAPPDATA%\\SeoManagerAgent, tự chạy bằng lối tắt trong thư mục Startup (không cần quyền admin). Giao tiếp HTTPS với app bằng header x-agent-token (băm SHA-256 trong DB), kéo yêu cầu 15 giây/lần; ảnh xem trước lưu file trong /data/thumbs | Ứng dụng Node/Tauri đóng gói | Không bộ cài, không cập nhật phức tạp; sau này dùng tiếp cho kiểm hạng. |
| D15 | Facebook: không làm luồng Đăng nhập Facebook (cần Facebook Login for Business, config_id, redirect). Sếp lấy token người dùng trong Graph API Explorer (quyền pages_show_list, pages_manage_posts, pages_read_engagement), app đổi sang token dài hạn (fb_exchange_token, cần App Secret) rồi lấy token Trang qua /me/accounts (không hết hạn). Đăng bằng POST /{page}/feed với message + link. App phải ở Live, nếu không bài chỉ người có vai trò trong app thấy (tài liệu App Modes của Meta) | Luồng OAuth đầy đủ | Ít bước nhất, không phụ thuộc cấu hình Login for Business; chỉ một người dùng (sếp). |
| D14 | Search Console thêm cách Đăng nhập Google (OAuth client “Web application” trong dự án Cloud của sếp, app ở trạng thái In production để refresh token không hết hạn 7 ngày; scope openid email webmasters.readonly; client và refresh token lưu Vault; callback `/api/gsc/oauth/callback` công khai vì cookie SameSite=Strict không đi theo chuyển hướng từ Google, bảo vệ bằng state dùng một lần 10 phút). Service account giữ làm cách phụ | Chỉ service account | Google lỗi “không tìm thấy email” khi thêm service account mới vào Search Console (từ 04/2026). |
| D13 | Claude chạy bằng Claude Code CLI (`claude -p --output-format json`) cài sẵn trong image; token gói Max (`claude setup-token`) lưu Vault, WriterService đọc token rồi truyền cho ClaudeRunner qua biến môi trường CLAUDE_CODE_OAUTH_TOKEN của tiến trình con; tiến trình con chạy trong thư mục tạm rỗng, HOME tạm, không công cụ (`--tools ""`), env tối thiểu, hết giờ 5 phút; mỗi lần chỉ một bài | API key trả theo lượt; runner riêng trên máy sếp | Đúng đặc tả gốc (chỉ dùng gói Max, không chi phí thêm); không cần máy sếp bật. ClaudeRunner không nhận Vault. |
| D12 | Thứ hạng từ khóa = vị trí trung bình Search Console theo ngày; agent trình duyệt chỉ làm sau nếu cần từ khóa chưa có hiển thị | Dò Google bằng trình duyệt | Miễn phí, không vi phạm điều khoản, không bị chặn IP. |
