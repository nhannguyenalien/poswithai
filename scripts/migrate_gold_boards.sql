CREATE TABLE IF NOT EXISTS gold_boards (
 tenant_id text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 token text UNIQUE NOT NULL,
 revoked jsonb NOT NULL DEFAULT '[]', slug text UNIQUE,
 config jsonb NOT NULL DEFAULT '{}',
 current_prices jsonb NOT NULL DEFAULT '{}', pending jsonb, months jsonb NOT NULL DEFAULT '{}',
 version integer NOT NULL DEFAULT 0,
 published_version integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now()
);
