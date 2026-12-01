// POST /api/labels/data { variant_ids } — dữ liệu in tem của nhiều mặt hàng trong MỘT lần gọi
// (thông số hiện tại + bản ghi đã chuyển từ POS cũ nếu trùng mã).
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { validationError } from "../../_validation.js";

export const MAX_VARIANTS = 500;

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "products.read");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  let body;
  try { body = await context.request.json(); } catch { return errorJson("Body không hợp lệ", 400, "INVALID_JSON"); }
  const ids = body?.variant_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_VARIANTS || ids.some(id => typeof id !== "string" || !id || id.length > 100)) {
    return validationError([{ field: "variant_ids", rule: "length", message: `Chọn từ 1 đến ${MAX_VARIANTS} mặt hàng` }]);
  }

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const rows = await sql`
    SELECT pv.id AS variant_id, pv.sku, pv.barcode, pv.price,
           p.sku AS product_sku, p.name, p.product_type,
           b.name AS brand_name, b.symbol AS brand_symbol, b.standard AS brand_standard, b.address AS brand_address,
           gt.name AS gold_type_name, gt.purity AS gold_type_purity,
           gpd.gross_weight AS gold_gross, gpd.stone_weight AS gold_stone, gpd.net_weight AS gold_net, gpd.making_fee AS gold_making_fee,
           spd.net_weight AS silver_net
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN gold_product_details gpd ON gpd.product_variant_id = pv.id
    LEFT JOIN gold_types gt ON gt.id = gpd.gold_type_id
    LEFT JOIN silver_product_details spd ON spd.product_variant_id = pv.id
    WHERE pv.tenant_id = ${tenantId} AND pv.id = ANY(${ids}::text[])
  `;

  // Bản ghi POS cũ khớp theo mã vạch trước, rồi tới SKU. Cửa hàng không có dữ liệu cũ thì vẫn in được.
  const codes = [...new Set(rows.flatMap(r => [r.barcode, r.sku]).filter(Boolean))];
  const legacy = new Map();
  if (codes.length) {
    try {
      const old = await sql`
        SELECT sku, payload FROM legacy_products
        WHERE tenant_id = ${tenantId} AND sku = ANY(${codes}::text[]) ORDER BY name, id
      `;
      for (const item of old) if (!legacy.has(item.sku)) legacy.set(item.sku, item.payload);
    } catch (error) {
      console.warn(JSON.stringify({ event: "label_legacy_lookup_failed", message: error?.message }));
    }
  }

  return json({
    items: rows.map(({ variant_id, product_sku, name, product_type, brand_name, brand_symbol, brand_standard, brand_address, ...variant }) => ({
      variant_id,
      product: { sku: product_sku, name, product_type, brand_name, brand_symbol, brand_standard, brand_address },
      variant: { ...variant, price: Number(variant.price || 0) },
      legacy: legacy.get(variant.barcode || variant.sku) || legacy.get(variant.sku) || null,
    })),
  });
}
