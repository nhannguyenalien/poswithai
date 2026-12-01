// GET /api/customers/duplicates — các nhóm khách trùng tên kèm số liệu để chọn bản giữ lại.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { customerReferences, groupDuplicates, quote } from "../../_customer-merge.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "customers.write");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const customers = await sql`
    SELECT id, name, phone, address, tax_code, id_card, created_at FROM customers
    WHERE tenant_id = ${tenantId}
      AND lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) IN (
        SELECT lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) FROM customers
        WHERE tenant_id = ${tenantId} GROUP BY 1 HAVING COUNT(*) > 1
      )
  `;
  if (!customers.length) return json({ groups: [] });
  const ids = customers.map(c => c.id);

  const refs = await customerReferences(sql);
  const counts = refs.length ? await sql(
    refs.map((r, i) => `SELECT ${i} AS ref, ${quote(r.column)} AS customer_id, COUNT(*)::int AS n FROM ${quote(r.table)} WHERE ${quote(r.column)} = ANY($1) GROUP BY 2`).join(" UNION ALL "),
    [ids],
  ) : [];
  // Công nợ tính đúng như trang công nợ: đơn chưa huỷ (tổng − đã thu) + bút toán nhập tay.
  const [orderDebts, adjustments] = await Promise.all([
    sql`
      SELECT o.customer_id, SUM(o.total - COALESCE(p.paid, 0))::text AS money, SUM(COALESCE(o.gold_debt_99, 0))::text AS gold
      FROM orders o
      LEFT JOIN (SELECT order_id, SUM(amount) AS paid FROM payments WHERE tenant_id = ${tenantId} AND status = 'completed' GROUP BY order_id) p ON p.order_id = o.id
      WHERE o.tenant_id = ${tenantId} AND o.customer_id = ANY(${ids}) AND o.status NOT IN ('cancelled', 'refunded')
      GROUP BY o.customer_id
    `,
    sql`
      SELECT customer_id, money_amount, gold_amount_99, note FROM customer_debt_adjustments
      WHERE tenant_id = ${tenantId} AND customer_id = ANY(${ids}) ORDER BY created_at
    `,
  ]);

  const members = customers.map(c => {
    const mine = counts.filter(row => row.customer_id === c.id);
    const byTable = table => mine.filter(row => refs[row.ref].table === table).reduce((sum, row) => sum + row.n, 0);
    const orderDebt = orderDebts.find(row => row.customer_id === c.id);
    const entries = adjustments.filter(row => row.customer_id === c.id)
      .map(row => ({ money: Number(row.money_amount) || 0, gold: Number(row.gold_amount_99) || 0, note: row.note || "" }));
    return {
      ...c,
      orders: byTable("orders"),
      gold_orders: byTable("gold_orders"),
      documents: byTable("documents"),
      links: mine.reduce((sum, row) => sum + row.n, 0),
      money_debt: Math.round(Number(orderDebt?.money || 0) + entries.reduce((s, e) => s + e.money, 0)),
      gold_debt_99: Number((Number(orderDebt?.gold || 0) + entries.reduce((s, e) => s + e.gold, 0)).toFixed(6)),
      adjustments: entries,
    };
  });
  return json({ groups: groupDuplicates(members) }, 200, { "Cache-Control": "no-store" });
}
