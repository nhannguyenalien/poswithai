-- Thông báo của cửa hàng: bài viết đơn giản (tiêu đề, nội dung, ảnh, video YouTube),
-- mỗi cửa hàng có trang công khai riêng tại /notice/<slug cửa hàng>.

CREATE TABLE IF NOT EXISTS store_notices (
  id text PRIMARY KEY,                          -- mã ngắn, dùng luôn trong link công khai
  tenant_id text NOT NULL REFERENCES tenants(id),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  images jsonb NOT NULL DEFAULT '[]'::jsonb,    -- danh sách object key trong bucket ảnh công khai; ảnh đầu là ảnh bìa
  videos jsonb NOT NULL DEFAULT '[]'::jsonb,    -- danh sách mã video YouTube (11 ký tự)
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  pinned boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_notices_tenant ON store_notices(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS store_notices_public ON store_notices(tenant_id, pinned DESC, published_at DESC) WHERE status = 'published';
