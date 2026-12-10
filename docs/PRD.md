# PRD — phiên bản 2.2 (10/12/2026)

Bối cảnh, người dùng, luồng sử dụng và toàn bộ phạm vi: xem Claude Doc thiết kế v2.0 (link trong TECH-SPEC). File này giữ bảng yêu cầu có mã và tiêu chí nghiệm thu để code và test bám theo. Yêu cầu của các giai đoạn sau sẽ được thêm khi tới giai đoạn đó.

## Giai đoạn 1 — Core Desktop App

| Mã | Mô tả | Ưu tiên | Tiêu chí nghiệm thu |
|---|---|---|---|
| R1 | App desktop Windows (Tauri + React) tự khởi động backend sidecar khi mở và tắt sạch khi đóng | Bắt buộc | Mở app → màn hình trạng thái hiện "Backend: đang chạy" trong 10 giây; đóng app → không còn tiến trình node của app. |
| R2 | Sidecar chết thì shell tự khởi động lại | Bắt buộc | Kill tiến trình node → trong 15 giây trạng thái trở lại "đang chạy", bộ đếm khởi động lại tăng 1. |
| R3 | DB SQLite với migration chỉ thêm | Bắt buộc | Mở lần 2 không chạy lại migration; `journal_mode=wal`. (test migrations) |
| R4 | Mỗi máy có device_id cố định | Bắt buộc | Khởi động lại, đổi tên máy → device_id giữ nguyên. (test migrations) |
| R5 | Mọi thao tác ghi bảng đồng bộ sinh đúng một sự kiện outbox trong cùng transaction, chỉ chứa trường đã đổi | Bắt buộc | Tạo/sửa/xóa website → 3 sự kiện seq 1–3; sửa không đổi gì → 0 sự kiện; lỗi giữa chừng → không có dòng dữ liệu lẫn sự kiện. (test outbox) |
| R6 | HLC tăng dần kể cả khi đồng hồ máy lùi và sau khởi động lại | Bắt buộc | Test hlc và outbox "HLC survives restart". |
| R7 | Kill tiến trình bất kỳ lúc nào không làm hỏng DB, dữ liệu và outbox luôn khớp | Bắt buộc | 5 lần SIGKILL ngẫu nhiên khi đang ghi → `integrity_check = ok`, số sự kiện = tổng version, seq không hở. (test crash) |
| R8 | Bí mật mã hóa trong DB, khóa máy nằm trong Credential Manager | Bắt buộc | Không tìm thấy chuỗi mật khẩu trong file DB; khóa máy khác không đọc được; smoke test CI lưu khóa vào Credential Manager thật. |
| R9 | Khóa đồng bộ từ cụm mật khẩu, hai máy cùng cụm mật khẩu + salt ra cùng khóa, mã khôi phục hiện một lần | Bắt buộc | Test vault và API; phản hồi không chứa cụm mật khẩu. |
| R10 | API chỉ nghe 127.0.0.1 và đòi token | Bắt buộc | Không token hoặc sai token → 401. (test api, smoke) |
| R11 | Log ra file, không chứa bí mật | Bắt buộc | Các trường password/token/passphrase/recoveryCode bị thay bằng `[redacted]`. |
| R12 | Bộ cài Windows | Bắt buộc | CI windows-latest tạo file cài NSIS; sếp cài sạch trên máy A và máy B. |
| R13 | Cập nhật trong app (C5) | Bắt buộc | Có bản mới trên GitHub Releases → app hiện "Có bản mới vX" trong vòng 1 phút sau khi mở (và kiểm lại mỗi 6 giờ); bấm "Cập nhật ngay" → tải, kiểm chữ ký, đóng backend sạch, cài, mở lại đúng phiên bản mới, dữ liệu còn nguyên. Bản cài sai chữ ký → từ chối. Mã GitHub sai/thiếu → thông báo rõ, không lộ mã ra giao diện hay log. (test updates; thử thật 0.1.1 → 0.1.2) |

## Ngoài phạm vi giai đoạn 1
Quản lý site đầy đủ và kiểm tra kết nối WordPress/GSC (giai đoạn 2), truyền gói đồng bộ qua n8n/Drive và job queue (giai đoạn 3), SERP, Claude, đăng bài.
