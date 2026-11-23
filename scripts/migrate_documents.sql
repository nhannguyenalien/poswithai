-- Kho văn bản doanh nghiệp: hồ sơ (tập tài liệu), tài liệu, link thu thập cho khách, nhật ký.
-- File nằm ở storage S3-compatible (private); DB chỉ giữ metadata + SHA-256.

-- Hồ sơ = 1 tập tài liệu, gắn với 1 khách hàng và (tuỳ chọn) 1 giao dịch.
CREATE TABLE IF NOT EXISTS doc_dossiers (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  name text NOT NULL,
  customer_id text REFERENCES customers(id),
  ref_type text,               -- order | gold_invoice | gold_order | legacy_invoice | contract | other
  ref_id text,                 -- mã/ID giao dịch (text tự do, không ép FK để gắn được mọi loại chứng từ)
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  description text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS doc_dossiers_tenant_customer ON doc_dossiers(tenant_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doc_dossiers_tenant_ref ON doc_dossiers(tenant_id, ref_type, ref_id);

CREATE TABLE IF NOT EXISTS documents (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  dossier_id text REFERENCES doc_dossiers(id),
  customer_id text REFERENCES customers(id),
  title text NOT NULL,
  category text NOT NULL DEFAULT 'other',  -- invoice | contract | id_document | quotation | receipt | other
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL,
  object_key text NOT NULL,
  source text NOT NULL DEFAULT 'internal' CHECK (source IN ('internal', 'portal')),
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  uploaded_by text,                        -- user id (internal)
  uploader_name text,                      -- tên người gửi (portal)
  uploader_contact text,
  link_id text,                            -- link thu thập đã nhận file này
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz                   -- xoá mềm: giữ object để đối soát/lưu trữ
);
CREATE INDEX IF NOT EXISTS documents_tenant_created ON documents(tenant_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS documents_tenant_dossier ON documents(tenant_id, dossier_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS documents_tenant_customer ON documents(tenant_id, customer_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS documents_tenant_status ON documents(tenant_id, status) WHERE deleted_at IS NULL;

-- Link thu thập: khách mở không cần đăng nhập. Chỉ lưu hash của token.
CREATE TABLE IF NOT EXISTS doc_request_links (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  dossier_id text REFERENCES doc_dossiers(id),
  customer_id text REFERENCES customers(id),
  title text NOT NULL,
  instructions text,
  max_files integer NOT NULL DEFAULT 20 CHECK (max_files BETWEEN 1 AND 200),
  upload_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS doc_request_links_tenant ON doc_request_links(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doc_request_links_dossier ON doc_request_links(tenant_id, dossier_id);

CREATE TABLE IF NOT EXISTS document_events (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  document_id text,
  dossier_id text,
  link_id text,
  action text NOT NULL,
  actor text,                -- user id hoặc "portal:<tên người gửi>"
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_events_doc ON document_events(tenant_id, document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS document_events_dossier ON document_events(tenant_id, dossier_id, created_at DESC);
