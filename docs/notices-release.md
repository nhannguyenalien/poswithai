# Thông báo cửa hàng — triển khai

## 1. Migration (chạy tay, TRƯỚC khi deploy)
`scripts/migrate_store_notices.sql` (có trong `scripts/migrations.json`, idempotent). Tạo bảng `store_notices`.
Phải chạy trước: sao lưu trong app đọc bảng này.

## 2. Storage ảnh
Dùng chung kho văn bản (`DOCUMENTS_*`, bucket vẫn private), key `notices/<tenant>/<uuid>.<ext>`.
Chỉ tiền tố `notices/` được phát công khai qua `/notice-image/<tenant>/<file>`; không cần cấu hình thêm.
Ảnh của bản nháp cũng mở được nếu biết URL ngẫu nhiên.
Ảnh đã tải lên nhưng đóng trang soạn mà không lưu sẽ còn lại trong bucket.

## 3. Quyền
`notices.read`, `notices.write` (role `owner` có `*`). Role khác phải được cấp rõ.

## 4. Đường dẫn
- Quản lý: `/notices.html`
- Công khai, mỗi cửa hàng một trang riêng: `/notice/<slug>`, `/notice/<slug>/<id>`

Không có trang gộp hay danh sách cửa hàng: `/notice` trả 404.
