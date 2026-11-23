-- Link tải lên từ điện thoại của nhân viên (quét QR, không cần đăng nhập trên điện thoại):
-- file nhận qua link này đã được nhân viên tin cậy nên vào thẳng trạng thái "approved".
ALTER TABLE doc_request_links ADD COLUMN IF NOT EXISTS auto_approve boolean NOT NULL DEFAULT false;
ALTER TABLE doc_request_links ADD COLUMN IF NOT EXISTS slot_key text;   -- ô giấy tờ đặt sẵn khi tạo link
ALTER TABLE doc_request_links ADD COLUMN IF NOT EXISTS category text;   -- loại tài liệu đặt sẵn
