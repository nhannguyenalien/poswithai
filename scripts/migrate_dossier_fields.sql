-- Trường thông tin tuỳ chỉnh cho hồ sơ: [{key,label,type,value}] — thêm/bớt linh hoạt trên từng hồ sơ.
-- doc_templates.fields = danh sách trường mặc định của cửa hàng theo loại giao dịch (NULL = dùng mặc định trong code).
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS fields jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE doc_templates ADD COLUMN IF NOT EXISTS fields jsonb;
