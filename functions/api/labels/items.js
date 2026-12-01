// GET /api/labels/items — mọi mặt hàng đang bán, đủ thông tin để lọc trên trang In tem.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";

const RECENT_DAYS = 31;   // lọc "mới nhập" trên trang xa nhất là 30 ngày

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "products.read");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const since = new Date(Date.now() - RECENT_DAYS * 86400000).toISOString();
  const rows = await sql`
    WITH recent AS (
      SELECT product_variant_id, json_agg(json_build_object('at', created_at, 'qty', quantity)) AS ins
      FROM inventory_transactions
      WHERE tenant_id = ${tenantId} AND type = 'IN' AND created_at >= ${since}
      GROUP BY product_variant_id
    )
    SELECT pv.id AS variant_id, pv.sku, pv.barcode, pv.price, pv.created_at,
           p.name AS product_name, p.product_type, c.name AS category_name, b.name AS brand_name,
           COALESCE(ss.qty, 0) AS stock, recent.ins
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN stock_snapshots ss ON ss.product_variant_id = pv.id
    LEFT JOIN recent ON recent.product_variant_id = pv.id
    WHERE p.tenant_id = ${tenantId} AND p.status = 'active'
    ORDER BY pv.created_at DESC, pv.sku
  `;

  return json({
    items: rows.map(row => ({
      ...row,
      price: Number(row.price || 0),
      stock: Number(row.stock || 0),
      ins: row.ins || [],
    })),
  });
}
