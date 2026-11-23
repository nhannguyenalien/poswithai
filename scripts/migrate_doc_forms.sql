-- Phiếu gia công lập trong hồ sơ (Đơn đặt hàng, Phiếu nhập kho, Phiếu xuất kho, Phiếu thu).
-- Dữ liệu phiếu lưu dạng JSON để sửa lại được; PDF xuất ra lưu như tài liệu thường trong hồ sơ.
-- Khách tải PDF, ký số bằng USB token trên máy họ rồi tải bản đã ký lên lại qua link.
CREATE TABLE IF NOT EXISTS doc_forms (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  dossier_id text NOT NULL REFERENCES doc_dossiers(id),
  form_type text NOT NULL CHECK (form_type IN ('order', 'goods_in', 'goods_out', 'receipt')),
  number text NOT NULL,
  form_date date NOT NULL DEFAULT CURRENT_DATE,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'signed')),
  document_id text,                 -- PDF chưa ký (documents.id)
  signed_document_id text,          -- bản khách đã ký số gửi lại (documents.id)
  signature_detected boolean NOT NULL DEFAULT false,
  sent_at timestamptz,
  signed_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, form_type, number)
);
CREATE INDEX IF NOT EXISTS doc_forms_dossier ON doc_forms(tenant_id, dossier_id, created_at);

-- Bộ đếm số phiếu theo loại phiếu và tháng: 01-07/ĐĐH, 02-07/ĐĐH ...
CREATE TABLE IF NOT EXISTS doc_form_counters (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  form_type text NOT NULL,
  ym text NOT NULL,
  last_no integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, form_type, ym)
);
