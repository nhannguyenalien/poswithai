CREATE TABLE IF NOT EXISTS gold_sales_documents (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id),
 number TEXT NOT NULL,
 kind TEXT NOT NULL CHECK (kind IN ('retail','processing')),
 input JSONB NOT NULL,
 calculation JSONB NOT NULL,
 total BIGINT NOT NULL CHECK (total > 0),
 status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issuing','issued','uncertain')),
 fkey TEXT,
 provider_pattern TEXT,
 provider_serial TEXT,
 issued_date TEXT,
 einvoice_number TEXT,
 pdf_url TEXT,
 error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 issued_at TIMESTAMPTZ,
 UNIQUE(tenant_id,number)
);
CREATE INDEX IF NOT EXISTS gold_sales_tenant_created ON gold_sales_documents(tenant_id,created_at DESC);
