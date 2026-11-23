import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { REF_TYPES } from "../../_documents.js";

// Tiến độ hồ sơ cho 1 loạt giao dịch (hiện "3/5" ngay trên danh sách đơn).
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.read");
  if (allowed instanceof Response) return allowed;
  const url = new URL(context.request.url);
  const refType = url.searchParams.get("ref_type") || "";
  if (!REF_TYPES.includes(refType)) return errorJson("Loại giao dịch không hợp lệ", 422, "VALIDATION_ERROR");
  const ids = (url.searchParams.get("ids") || "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 200);
  if (!ids.length) return json({ items: {} });
  const sql = getDb(context.env);
  const rows = await sql`
    SELECT ref_id, id, required_total, required_done, pending_count, document_count
    FROM doc_dossiers WHERE tenant_id = ${auth.tenantId} AND ref_type = ${refType} AND ref_id = ANY(${ids})
  `;
  return json({ items: Object.fromEntries(rows.map(r => [r.ref_id, {
    dossier_id: r.id, required_total: r.required_total, required_done: r.required_done,
    pending_count: r.pending_count, document_count: r.document_count,
  }])) });
}
