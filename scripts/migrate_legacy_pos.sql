-- Historical invoices are immutable source snapshots, separate from live stock/accounting.
CREATE TABLE IF NOT EXISTS legacy_invoices (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  source text NOT NULL,
  source_id text NOT NULL,
  invoice_number text NOT NULL,
  invoice_date timestamptz NOT NULL,
  type text NOT NULL,
  total numeric(22,4) NOT NULL,
  customer_name text NOT NULL DEFAULT '',
  vat_number text,
  vat_serial text,
  vat_template text,
  vat_fkey text,
  payload jsonb NOT NULL,
  source_hash text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, source_id)
);
CREATE INDEX IF NOT EXISTS legacy_invoices_tenant_date ON legacy_invoices(tenant_id, invoice_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS legacy_invoices_tenant_vat ON legacy_invoices(tenant_id, invoice_date DESC) WHERE vat_number IS NOT NULL;
CREATE TABLE IF NOT EXISTS legacy_products (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  source text NOT NULL,
  source_id text NOT NULL,
  name text NOT NULL,
  sku text NOT NULL,
  payload jsonb NOT NULL,
  source_hash text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source, source_id)
);
CREATE INDEX IF NOT EXISTS legacy_products_tenant ON legacy_products(tenant_id, name, id);
