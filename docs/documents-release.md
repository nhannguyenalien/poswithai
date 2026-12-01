# Kho văn bản — triển khai

## 1. Migration (chạy tay, không chạy từ request của app)
`scripts/migrate_documents.sql` (đã có trong `scripts/migrations.json`, idempotent). Tạo: `doc_dossiers`, `documents`, `doc_request_links`, `document_events`.

## 2. Storage (bucket PRIVATE, S3-compatible: R2/S3/B2)
Pages secrets: `DOCUMENTS_BUCKET`, `DOCUMENTS_REGION`, `DOCUMENTS_ACCESS_KEY_ID`, `DOCUMENTS_SECRET_ACCESS_KEY`, tuỳ chọn `DOCUMENTS_ENDPOINT`.
Không đặt thì dùng `S3_*` chung. Chưa cấu hình → API trả 503 `DOCUMENT_STORAGE_NOT_CONFIGURED`.
**Không** bật public access cho bucket: file chỉ được tải qua `/api/documents/:id/file` (có xác thực).
Sao lưu trong app chỉ gồm metadata; cần bật versioning/backup riêng cho bucket.

## 3. Quyền
`documents.read`, `documents.write`, `documents.review` (role `owner` có `*`). Role khác phải được cấp rõ.

## 4. Luồng
- Nhân viên: tạo hồ sơ (gắn khách + giao dịch) → tải file / tạo link thu thập.
- Khách mở `https://<domain>/portal#<token>` (không đăng nhập) → gửi file → trạng thái `pending`.
- Nhân viên duyệt / từ chối (kèm lý do, khách thấy để gửi lại). File bị từ chối không chiếm chỗ của link.

## 5. Bảo mật link
Token 192 bit, DB chỉ lưu SHA-256; chỉ hiện URL một lần lúc tạo. Token nằm ở fragment (`#`) nên không vào log/Referer của trang.
Giới hạn: hạn dùng (1–90 ngày), tối đa N file (giữ chỗ nguyên tử), 10 file/lần, 25 MB/file, chỉ PDF/Word/Excel/ảnh, kiểm tra chữ ký nội dung. Thu hồi được bất kỳ lúc nào.
Chưa có: giới hạn tốc độ theo IP (nên bật Cloudflare rate limiting cho `/api/portal/*`), quét virus, mã PIN cho link.

## 6. Link gửi file riêng của từng khách
Trang Khách hàng → "📎 Link gửi file", hoặc trang Khách gửi file → "📎 Chọn khách lấy link". Link dạng `/gui#k.…`, dùng mãi, khách không phải nhập tên hay xác minh.
File vào "Khách gửi file" (chờ duyệt) và đã gắn sẵn khách. Không cần migration: chữ ký tính từ `JWT_SECRET`
(đổi secret thì mọi link cũ hỏng), "Đổi link mới" tăng phiên bản lưu ở `settings` (`upload_link_ver:<customer_id>`).
Cần quyền `documents.write` để lấy link. Giới hạn: 20 lần/giờ mỗi địa chỉ mạng, 50 lần/ngày mỗi khách.
Ai được chuyển tiếp link cũng gửi được file dưới tên khách đó (chỉ gửi lên, không xem được gì ngoài tên khách).
