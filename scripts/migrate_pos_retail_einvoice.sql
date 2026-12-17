CREATE TABLE IF NOT EXISTS pos_retail_einvoices (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  status TEXT NOT NULL CHECK (status IN ('draft', 'issuing', 'issued', 'uncertain')),
  pattern TEXT NOT NULL,
  serial TEXT NOT NULL,
  payload JSONB NOT NULL,
  fkey TEXT,
  einvoice_number TEXT,
  issued_at TIMESTAMPTZ
);
