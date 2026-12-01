# Khách trùng

- Tạo khách (`POST /api/customers`): cùng tên + cùng số điện thoại (hoặc cùng tên, không số, trong 2 phút) thì trả khách cũ
  với `existing: true`. Gửi `allow_duplicate: true` để vẫn tạo.
- Gộp: trang `/customers-merge.html` (quyền `customers.write`, không dùng API token). Chuyển mọi cột trỏ tới `customers`
  sang bản giữ lại, bổ sung thông tin còn trống, xoá bản gộp. Không cần migration.
- Hoàn tác: ảnh chụp trước khi gộp nằm ở `activity_logs` (`action = customer_merge`), không nằm trong file backup.
  Lần gộp chồng lên nhau phải hoàn tác theo thứ tự ngược. Dữ liệu tạo sau khi gộp ở lại với bản giữ.
- Link gửi file riêng của bản bị gộp ngừng hoạt động (hoạt động lại nếu hoàn tác).
