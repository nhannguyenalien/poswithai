// GET /api/products/:id/sources — hồ sơ và file chứng từ gốc (hoá đơn nhập…) của một sản phẩm.
import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { dossierLists, isCodeField } from "../../../_product-sources.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  for (const permission of ["products.read", "documents.read"]) {
    const allowed = await requirePermission(context, auth, permission);
    if (allowed instanceof Response) return allowed;
  }
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const rows = await sql`
    SELECT p.name, p.sku AS product_sku, pv.sku AS variant_sku, b.name AS brand
    FROM products p
    LEFT JOIN product_variants pv ON pv.product_id = p.id
    LEFT JOIN brands b ON b.id = p.brand_id
    WHERE p.id = ${context.params.id} AND p.tenant_id = ${tenantId}
  `;
  if (!rows.length) return errorJson("Không tìm thấy sản phẩm", 404, "PRODUCT_NOT_FOUND");
  const codes = [...new Set(rows.flatMap(r => [r.product_sku, r.variant_sku]).filter(Boolean))];
  const { name, brand } = rows[0];
  if (!codes.length) return json({ name, brand, codes, sources: [] });

  const like = codes.map(code => `%${code.replace(/[\\%_]/g, m => `\\${m}`)}%`);
  const candidates = await sql`
    SELECT id, code, name, fields, created_at FROM doc_dossiers
    WHERE tenant_id = ${tenantId} AND fields::text ILIKE ANY(${like}::text[])
    ORDER BY created_at DESC LIMIT 200
  `;
  const matched = candidates
    .map(d => ({ ...d, fields: typeof d.fields === "string" ? JSON.parse(d.fields) : (d.fields || []) }))
    .filter(d => dossierLists(d.fields, codes));
  const documents = matched.length ? await sql`
    SELECT id, dossier_id, title, file_name, mime_type, size_bytes FROM documents
    WHERE tenant_id = ${tenantId} AND dossier_id = ANY(${matched.map(d => d.id)}::text[])
      AND deleted_at IS NULL AND status = 'approved'
    ORDER BY created_at, id
  ` : [];

  return json({
    name,
    brand,
    codes,
    sources: matched.map(d => ({
      id: d.id,
      code: d.code,
      name: d.name,
      // Danh sách mã dài của cả lô không cần hiện lại.
      fields: d.fields.filter(f => !isCodeField(f) && f.value !== null && f.value !== "").map(({ label, type, value }) => ({ label, type, value })),
      documents: documents.filter(doc => doc.dossier_id === d.id)
        .map(({ dossier_id, size_bytes, ...doc }) => ({ ...doc, size_bytes: Number(size_bytes) })),
    })),
  });
}
