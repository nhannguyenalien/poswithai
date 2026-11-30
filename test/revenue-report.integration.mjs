// Chạy: DATABASE_URL=<database thử> node --test test/revenue-report.integration.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { neon } from "@neondatabase/serverless";
import { createToken } from "../functions/_auth.js";
import { onRequest } from "../functions/api/reports/revenue.js";

const url = process.env.DATABASE_URL;

test("báo cáo doanh thu: tổng và doanh thu theo ngày", { skip: !url && "DATABASE_URL not set" }, async (t) => {
  const sql = neon(url);
  const tenant = `report-${crypto.randomUUID().slice(0, 8)}`, now = new Date().toISOString();
  const env = { DATABASE_URL: url, JWT_SECRET: "report-test-secret-report-test-secret" };
  t.after(async () => {
    for (const table of ["orders", "users", "roles"]) await sql(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenant]);
    await sql`DELETE FROM tenants WHERE id = ${tenant}`;
  });
  await sql`INSERT INTO tenants (id, name, slug, created_at, updated_at) VALUES (${tenant}, 'Report test', ${tenant}, ${now}, ${now})`;
  await sql`INSERT INTO roles (id, tenant_id, name, permissions, created_at) VALUES (${`${tenant}-r`}, ${tenant}, 'owner', '["*"]', ${now})`;
  await sql`INSERT INTO users (id, tenant_id, role_id, name, email, status, created_at, updated_at)
    VALUES (${`${tenant}-u`}, ${tenant}, ${`${tenant}-r`}, 'u', ${`${tenant}@test.local`}, 'active', ${now}, ${now})`;
  const order = (status, total, createdAt, quick = false) => sql`
    INSERT INTO orders (id, tenant_id, order_number, status, total, is_quick, created_at, updated_at)
    VALUES (${crypto.randomUUID()}, ${tenant}, ${crypto.randomUUID().slice(0, 12)}, ${status}, ${total}, ${quick}, ${createdAt}, ${now})`;
  await order("completed", 100000, "2026-03-01T00:00:00.000Z");
  await order("completed", 250000, "2026-03-01T23:59:59.000Z");
  await order("completed", 400000, "2026-03-02T12:00:00.000Z");
  await order("cancelled", 999000, "2026-03-02T12:00:00.000Z");
  await order("completed", 50000, "2026-03-03T12:00:00.000Z", true); // hóa đơn nháp

  const token = await createToken({ userId: `${tenant}-u`, tenantId: tenant, email: "u@test.local" }, env.JWT_SECRET);
  const report = async (query) => {
    const res = await onRequest({ env, request: new Request(`http://pos.test/api/reports/revenue?${query}`, { headers: { Authorization: `Bearer ${token}` } }) });
    assert.equal(res.status, 200, await res.clone().text());
    return res.json();
  };
  const result = await report("from=2026-03-01&to=2026-03-31");
  assert.deepEqual(result.daily, [
    { date: "2026-03-01", order_count: 2, revenue: 350000 },
    { date: "2026-03-02", order_count: 1, revenue: 400000 },
  ]);
  assert.equal(result.summary.total_revenue, 750000);
  assert.equal(result.summary.cancelled_orders, 1);
  const drafts = await report("from=2026-03-01&to=2026-03-31&include_drafts=1");
  assert.equal(drafts.daily.at(-1).date, "2026-03-03");
  assert.deepEqual((await report("from=2025-01-01&to=2025-01-31")).daily, []);
});
