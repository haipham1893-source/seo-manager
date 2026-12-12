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
| W7 | Deploy tự động: đẩy lên main → CI test, build image, chép image sang VPS qua SSH và khởi động lại | Bắt buộc | Commit mới lên main → trong 15 phút trang web chạy bản mới (hiện số phiên bản). |
| W8 | Sao lưu DB hằng ngày, giữ 14 bản trong volume | Nên có | Có file backup theo ngày. |
| W9 | Giao diện quản trị gọn, đẹp (thanh bên, bảng site, trạng thái) | Bắt buộc | Sếp duyệt bản thiết kế. |

## Giai đoạn 2W — Website: WordPress, sức khỏe, SEO on-page

| Mã | Mô tả | Ưu tiên | Tiêu chí nghiệm thu |
|---|---|---|---|
| W10 | Kết nối WordPress bằng Application Password, kiểm tra quyền sửa bài trước khi lưu; mật khẩu mã hóa qua Vault, không bao giờ trả về giao diện | Bắt buộc | Sai mật khẩu → báo rõ; đúng → lưu; không thấy chuỗi mật khẩu trong DB. (test wordpress) |
| W11 | Kiểm tra sức khỏe: mã HTTP, thời gian phản hồi, số ngày SSL còn lại; tự chạy 6 giờ/lần; uptime 7 ngày | Bắt buộc | (test wordpress) |
| W13 | Kết nối Search Console bằng Đăng nhập Google (OAuth, cách chính) hoặc service account (file khóa JSON, cách phụ), mã hóa qua Vault, tự khớp website với thuộc tính (domain trước, rồi URL); click, hiển thị, vị trí 90 ngày; 100 truy vấn hàng đầu 28 ngày; tự tải mỗi ngày | Bắt buộc | (test gsc) |
| W14 | Từ khóa theo dõi theo website; vị trí = vị trí trung bình Search Console của đúng truy vấn đó theo ngày; thay đổi so với 7 ngày trước; click/hiển thị 28 ngày | Bắt buộc | (test gsc) |
| W15 | Kết nối Claude bằng gói Max của sếp: sếp chạy `claude setup-token` một lần, dán token vào Cài đặt; token mã hóa qua Vault, không trả về giao diện; nút kiểm tra gọi thử Claude | Bắt buộc | Token sai → báo rõ; không thấy chuỗi token trong DB. (test writer) |
| W16 | Viết bài bằng Claude: chọn website, nhập từ khóa (+ ghi chú tùy chọn) → Claude viết bài tiếng Việt chuẩn SEO (tiêu đề, đường dẫn, mô tả meta, HTML có H2, liên kết nội bộ tới bài sẵn có của web); bài chạy nền, giao diện hiện trạng thái; bài viết xong được chấm điểm như W12; xem trước, sửa tiêu đề/mô tả/nội dung trước khi đăng | Bắt buộc | Từ khóa → bài trạng thái "Đã viết" có điểm SEO; Claude lỗi → trạng thái "Lỗi" kèm lý do. (test writer) |
| W17 | Đăng bài lên WordPress: "Lưu nháp trên WordPress" hoặc "Đăng ngay"; đăng bài MỚI không cần xác nhận (đặc tả gốc); xóa bài khỏi danh sách cần xác nhận và không xóa gì trên WordPress; sửa/xóa bài đã có trên WordPress chưa làm ở bản này | Bắt buộc | Đăng → bài có trên WordPress, lưu wp_id + link. (test writer) |
| W23 | Phần mềm lấy ảnh trên máy tính (thay Drive, sếp không muốn tốn chỗ Drive): tải 1 file từ Cài đặt (gắn sẵn mã kết nối), chạy, chọn thư mục ảnh; tự chạy khi bật máy; gửi ảnh xem trước (≤320px) + đường dẫn/tên file lên app; app tìm ảnh theo tên thư mục/file; chọn ảnh nào thì máy đẩy ảnh gốc (thu nhỏ nếu > 7,5 MB) lên rồi app đưa vào Media web. Máy tắt → báo rõ, tự chọn ảnh bỏ qua nguồn này. Nhiều máy (nhà, công ty) cùng lúc | Bắt buộc | (test agent; CI Windows chạy phần mềm thật với server thật) |
| W22 | Ảnh từ thư mục máy tính qua Google Drive: sếp đồng bộ thư mục "SEO Manager Anh" bằng Google Drive cho máy tính; app (đăng nhập Google, thêm quyền drive.readonly) tìm ảnh theo tên thư mục con + tên file, xem trước, đưa vào Media khi chọn; nguồn đứng sau Media web khi tự chọn ảnh. Caption Fanpage: nút "Claude viết caption" cho bài cũ, tự viết khi đăng nếu trống | Bắt buộc | (test drive, facebook) |
| W21 | Thư viện ảnh nhiều nguồn cho bài Claude: tìm theo thứ tự Media web → ảnh đã đăng trên Fanpage gắn với web (khớp chú thích ảnh) → Openverse (chỉ ảnh giấy phép mở cho dùng thương mại, ghi tên tác giả + giấy phép dưới ảnh); ảnh ngoài Media được tải về rồi đưa vào Media web khi chọn; thiết kế theo nguồn cắm thêm (Zalo sau). Không dùng Google Images (API đóng 01/01/2027, ảnh phần lớn có bản quyền) | Bắt buộc | Media không có ảnh → lấy ảnh Fanpage/Openverse, có ghi nguồn. (test images) |
| W20 | Fanpage Facebook: kết nối bằng app Meta riêng của sếp (App ID, App Secret, token người dùng từ Graph API Explorer → app đổi sang token Trang không hết hạn, lưu Vault); gắn mỗi Fanpage với một website, bật/tắt tự đăng; Claude viết kèm đoạn đăng Facebook; đăng bài web ở chế độ "Đăng ngay" → tự đăng lên các Fanpage gắn với web (đoạn Claude viết + link bài, Facebook tự lấy ảnh đại diện); nút đăng lại thủ công; app có trang chính sách quyền riêng tư và hướng dẫn xóa dữ liệu để sếp bật Live | Bắt buộc | Token sai → báo rõ; đăng bài → có post id trên Fanpage; lỗi Facebook không làm hỏng việc đăng WordPress. (test facebook) |
| W19 | Ảnh cho bài Claude: viết xong tự tìm tối đa 3 ảnh trong thư viện Media sẵn có của web theo từ khóa; ảnh đầu là ảnh đại diện, các ảnh sau chèn giữa bài, alt có từ khóa; sếp đổi/xóa/chọn thêm ảnh từ thư viện hoặc tải ảnh từ máy lên (tối đa 8 MB, jpg/png/webp); không dùng dịch vụ ảnh trả phí | Bắt buộc | Bài có ảnh trong Media khớp từ khóa → bài có ảnh, điểm SEO không còn lỗi "không có ảnh"; đăng → bài WordPress có featured_media. (test images) |
| W18 | Trang Tổng quan (báo cáo): mỗi website một dòng gồm trạng thái, click/hiển thị 28 ngày so với 28 ngày trước, vị trí trung bình, điểm SEO, số bài cần sửa, bài Claude đã đăng 30 ngày; cộng tổng toàn bộ. Mục "Cơ hội từ khóa": truy vấn Search Console vị trí 4–20, nhiều hiển thị, chưa có bài Claude cùng từ khóa; bấm "Viết bài" giao Claude viết, "Theo dõi" thêm vào từ khóa theo dõi | Bắt buộc | (test overview) |
| W12 | Tải bài viết + trang, chấm điểm SEO on-page (tiêu đề, mô tả meta, số từ, H2, ảnh thiếu alt, liên kết nội bộ, đường dẫn), sắp bài kém nhất lên đầu; tự tải lại mỗi ngày | Bắt buộc | (test audit, wordpress) |

## Ngoài phạm vi 1W
Kiểm hạng (agent máy nhà), GSC, kết nối WordPress, Claude, đăng bài: các giai đoạn sau.
