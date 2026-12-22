CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION contract_match_name(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT trim(regexp_replace(
    lower(translate(normalize(value, NFD), U&'đĐ\0300\0301\0302\0303\0306\0309\031b\0323', 'dd') COLLATE "C"),
    '[^a-z0-9]+', ' ', 'g'));
$$;

ALTER TABLE contract_templates
  ADD COLUMN IF NOT EXISTS intake_token_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS intake_nonce text;
ALTER TABLE contracts
  ALTER COLUMN customer_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS submitted_name text,
  ADD COLUMN IF NOT EXISTS submitted_tax_code text,
  ADD COLUMN IF NOT EXISTS issued_docx jsonb,
  ADD COLUMN IF NOT EXISTS versions jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS customers_contract_match_name
  ON customers USING gin (contract_match_name(name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS customers_contract_match_tax
  ON customers (tenant_id, (regexp_replace(tax_code, '[^0-9]', '', 'g')));
