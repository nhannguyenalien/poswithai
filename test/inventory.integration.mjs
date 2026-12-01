import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { neon } from "@neondatabase/serverless";
import { createToken } from "../functions/_auth.js";
import { onRequest as inventoryHandler } from "../functions/api/inventory/index.js";

async function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const vars = await readFile(new URL("../.dev.vars", import.meta.url), "utf8");
  return vars.match(/^DATABASE_URL=(.+)$/m)?.[1];
}

const id = () => crypto.randomUUID();

test("manual stock movements are written, idempotent and never go negative", async t => {
  const url = await databaseUrl();
  assert.ok(url, "DATABASE_URL is required");
  const sql = neon(url);
  const now = new Date().toISOString();
  const tenantId = id();
  const roleId = id();
  const userId = id();
  const productId = id();
  const variantId = id();
  const secret = `inventory-${id()}`;
  const env = { DATABASE_URL: url, JWT_SECRET: secret };
  const token = await createToken({ userId, tenantId, email: "inventory@test.local" }, secret);

  await sql.transaction([
    sql`INSERT INTO tenants (id, name, slug, status, created_at, updated_at) VALUES (${tenantId}, 'Inventory test', ${`inventory-${tenantId}`}, 'active', ${now}, ${now})`,
    sql`INSERT INTO roles (id, tenant_id, name, permissions, created_at) VALUES (${roleId}, ${tenantId}, 'Tester', '["*"]', ${now})`,
    sql`INSERT INTO users (id, tenant_id, role_id, name, email, status, created_at, updated_at) VALUES (${userId}, ${tenantId}, ${roleId}, 'Tester', ${`inventory-${userId}@test.local`}, 'active', ${now}, ${now})`,
    sql`INSERT INTO products (id, tenant_id, sku, name, base_price, status, created_at, updated_at) VALUES (${productId}, ${tenantId}, ${`P-${productId}`}, 'Inventory product', 100, 'active', ${now}, ${now})`,
    sql`INSERT INTO product_variants (id, product_id, tenant_id, sku, attributes, price, created_at) VALUES (${variantId}, ${productId}, ${tenantId}, ${`V-${variantId}`}, '{}', 100, ${now})`,
  ]);

  t.after(async () => {
    await sql`DELETE FROM api_idempotency_keys WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM stock_adjustments WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM inventory_transactions WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM stock_snapshots WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM product_variants WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM products WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM users WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM roles WHERE tenant_id = ${tenantId}`;
    await sql`DELETE FROM tenants WHERE id = ${tenantId}`;
  });

  async function move(body, key = id()) {
    const response = await inventoryHandler({
      env,
      request: new Request("https://integration.test/api/inventory", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        body: JSON.stringify({ product_variant_id: variantId, ...body }),
      }),
    });
    return { status: response.status, replayed: response.headers.get("Idempotency-Replayed"), body: await response.json() };
  }

  const stock = async () => (await sql`SELECT qty FROM stock_snapshots WHERE product_variant_id = ${variantId}`)[0].qty;

  const inboundKey = id();
  const inboundBody = { type: "IN", quantity: 15, unit_cost: 171000, note: "Test inbound" };
  const inbound = await move(inboundBody, inboundKey);
  assert.equal(inbound.status, 201, JSON.stringify(inbound.body));
  assert.equal(inbound.body.new_qty, 15);

  const replay = await move(inboundBody, inboundKey);
  assert.equal(replay.status, 201);
  assert.equal(replay.replayed, "true");
  assert.deepEqual(replay.body, inbound.body);
  assert.equal(await stock(), 15);

  const outbound = await move({ type: "OUT", quantity: 2 });
  assert.equal(outbound.status, 201, JSON.stringify(outbound.body));
  assert.equal(outbound.body.new_qty, 13);

  const tooMany = await move({ type: "OUT", quantity: 100 });
  assert.equal(tooMany.status, 409);
  assert.equal(tooMany.body.code, "INSUFFICIENT_STOCK");
  assert.equal(await stock(), 13);

  const adjusted = await move({ type: "ADJUST", quantity: 10, reason: "recount" });
  assert.equal(adjusted.status, 201, JSON.stringify(adjusted.body));
  assert.equal(adjusted.body.new_qty, 10);

  const [counts] = await sql`SELECT
    (SELECT COUNT(*)::int FROM inventory_transactions WHERE tenant_id = ${tenantId}) transactions,
    (SELECT COUNT(*)::int FROM stock_adjustments WHERE tenant_id = ${tenantId}) adjustments,
    (SELECT total_cost FROM inventory_transactions WHERE tenant_id = ${tenantId} AND type = 'IN') inbound_cost`;
  assert.deepEqual(counts, { transactions: 3, adjustments: 1, inbound_cost: 2565000 });
});
