import { getDb, json, errorJson, handleOptions } from "../_db.js";
import { requireAuth, requirePermission } from "../_auth.js";
import { DEFAULT_TEMPLATES, REF_TYPES, normalizeSlots, validationError } from "../_documents.js";

// Mẫu giấy tờ theo loại giao dịch. Hồ sơ đã tạo giữ nguyên bản chụp cũ; mẫu mới áp dụng cho hồ sơ tạo sau.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
  if (allowed instanceof Response) return allowed;
  const sql = getDb(context.env);
  const { tenantId, userId } = auth;

  if (method === "GET") {
    const rows = await sql`SELECT ref_type, slots FROM doc_templates WHERE tenant_id = ${tenantId}`;
    const custom = Object.fromEntries(rows.map(r => [r.ref_type, typeof r.slots === "string" ? JSON.parse(r.slots) : r.slots]));
    const templates = Object.fromEntries(REF_TYPES.map(t => [t, { slots: custom[t] || DEFAULT_TEMPLATES[t] || [], customized: !!custom[t] }]));
    return json({ templates });
  }
  if (method === "PUT") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const refType = String(body.ref_type || "");
    if (!REF_TYPES.includes(refType)) return validationError("ref_type", "Loại giao dịch không hợp lệ");
    if (body.reset) {
      await sql`DELETE FROM doc_templates WHERE tenant_id = ${tenantId} AND ref_type = ${refType}`;
      return json({ ref_type: refType, slots: DEFAULT_TEMPLATES[refType] || [], customized: false });
    }
    const result = normalizeSlots(body.slots);
    if (result.error) return validationError("slots", result.error);
    await sql`
      INSERT INTO doc_templates (id, tenant_id, ref_type, slots, updated_by)
      VALUES (${crypto.randomUUID()}, ${tenantId}, ${refType}, ${JSON.stringify(result.slots)}::jsonb, ${userId || null})
      ON CONFLICT (tenant_id, ref_type) DO UPDATE SET slots = EXCLUDED.slots, updated_by = EXCLUDED.updated_by, updated_at = now()
    `;
    return json({ ref_type: refType, slots: result.slots, customized: true });
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
