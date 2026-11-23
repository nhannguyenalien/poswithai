-- Hồ sơ theo checklist: mỗi giao dịch đúng 1 hồ sơ, mỗi hồ sơ có danh sách giấy tờ cần có (slot).
-- Bộ đếm lưu sẵn trên hồ sơ để danh sách/bộ lọc không phải đếm lại từng dòng khi dữ liệu lớn.

ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS slots jsonb NOT NULL DEFAULT '[]'::jsonb;  -- [{key,label,required,category}] chụp từ mẫu lúc tạo
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS ref_label text;                            -- VD "Đơn #DH0012" để tìm kiếm
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS document_count integer NOT NULL DEFAULT 0;
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS pending_count integer NOT NULL DEFAULT 0;
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS required_total integer NOT NULL DEFAULT 0;
ALTER TABLE doc_dossiers ADD COLUMN IF NOT EXISTS required_done integer NOT NULL DEFAULT 0;

ALTER TABLE documents ADD COLUMN IF NOT EXISTS slot_key text;   -- NULL = tài liệu bổ sung ngoài danh sách

-- Một giao dịch chỉ có một hồ sơ (hồ sơ thủ công không có ref_id thì không bị ràng buộc).
CREATE UNIQUE INDEX IF NOT EXISTS doc_dossiers_one_per_ref
  ON doc_dossiers(tenant_id, ref_type, ref_id) WHERE ref_type IS NOT NULL AND ref_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS doc_dossiers_tenant_status ON doc_dossiers(tenant_id, status, updated_at DESC);

-- Mẫu giấy tờ riêng của từng cửa hàng (không có dòng = dùng mẫu mặc định trong code).
CREATE TABLE IF NOT EXISTS doc_templates (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  ref_type text NOT NULL,
  slots jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, ref_type)
);

-- Đếm lại cho dữ liệu đã có.
UPDATE doc_dossiers h SET
  document_count = (SELECT COUNT(*) FROM documents d WHERE d.dossier_id = h.id AND d.deleted_at IS NULL),
  pending_count = (SELECT COUNT(*) FROM documents d WHERE d.dossier_id = h.id AND d.deleted_at IS NULL AND d.status = 'pending');
