CREATE TABLE IF NOT EXISTS contract_templates (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  file jsonb NOT NULL,
  fields jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS contracts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id),
  customer_id text NOT NULL REFERENCES customers(id),
  template_id text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'editing' CHECK (status IN ('editing', 'awaiting_customer', 'awaiting_shop', 'complete')),
  token_hash text UNIQUE,
  revision integer NOT NULL DEFAULT 0,
  defaults jsonb NOT NULL,
  issued_pdf jsonb,
  customer_pdf jsonb,
  final_pdf jsonb,
  completed_by text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, template_id) REFERENCES contract_templates(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS contract_templates_tenant_created ON contract_templates (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS contracts_tenant_created ON contracts (tenant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS contracts_tenant_customer ON contracts (tenant_id, customer_id, created_at DESC, id DESC);
