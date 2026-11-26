-- Link nhận file CÔNG KHAI của cửa hàng (in QR dán quầy) + hộp thư tiếp nhận để duyệt và đưa vào lưu trữ.

-- Mỗi cửa hàng 1 link. Đây là link công khai (không phải bí mật) nên lưu slug để xem lại / in lại QR bất cứ lúc nào.
CREATE TABLE IF NOT EXISTS doc_shop_links (
  id text PRIMARY KEY,
  tenant_id text NOT NULL UNIQUE REFERENCES tenants(id),
  slug text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  title text,
  instructions text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Một lần khách gửi = 1 phiếu tiếp nhận (thông tin khách + các file kèm theo).
CREATE TABLE IF NOT EXISTS doc_submissions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  code text NOT NULL,                         -- mã tiếp nhận đưa cho khách
  sender_name text NOT NULL,
  sender_phone text NOT NULL,                 -- chỉ chữ số, dạng 0xxxxxxxxx
  category text NOT NULL DEFAULT 'other',
  note text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'processing', 'filed', 'rejected', 'spam')),
  customer_id text REFERENCES customers(id),
  dossier_id text,
  review_note text,
  handled_by text,
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS doc_submissions_inbox ON doc_submissions(tenant_id, status, created_at DESC);

-- Giới hạn tần suất chống spam (đếm nguyên tử theo cửa sổ thời gian). Chỉ lưu băm của địa chỉ IP.
CREATE TABLE IF NOT EXISTS doc_upload_counters (
  tenant_id text NOT NULL REFERENCES tenants(id),
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, bucket, window_start)
);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS submission_id text;
CREATE INDEX IF NOT EXISTS documents_submission ON documents(tenant_id, submission_id) WHERE submission_id IS NOT NULL;
