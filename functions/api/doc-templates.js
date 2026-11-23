import { getDb, json, errorJson, handleOptions } from "../_db.js";
import { requireAuth, requirePermission } from "../_auth.js";
import { DEFAULT_FIELDS, DEFAULT_TEMPLATES, REF_TYPES, normalizeFields, normalizeSlots, validationError } from "../_documents.js";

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
    const rows = await sql`SELECT ref_type, slots, fields FROM doc_templates WHERE tenant_id = ${tenantId}`;
    const parse = v => (typeof v === "string" ? JSON.parse(v) : v);
    const custom = Object.fromEntries(rows.map(r => [r.ref_type, r]));
    const templates = Object.fromEntries(REF_TYPES.map(t => [t, {
      slots: custom[t] ? parse(custom[t].slots) : (DEFAULT_TEMPLATES[t] || []),
      fields: custom[t]?.fields ? parse(custom[t].fields) : (DEFAULT_FIELDS[t] || []),
      customized: !!custom[t],
    }]));
    return json({ templates });
  }
  if (method === "PUT") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const refType = String(body.ref_type || "");
    if (!REF_TYPES.includes(refType)) return validationError("ref_type", "Loại giao dịch không hợp lệ");
    if (body.reset) {
      await sql`DELETE FROM doc_templates WHERE tenant_id = ${tenantId} AND ref_type = ${refType}`;
      return json({ ref_type: refType, slots: DEFAULT_TEMPLATES[refType] || [], fields: DEFAULT_FIELDS[refType] || [], customized: false });
    }
    const result = normalizeSlots(body.slots);
    if (result.error) return validationError("slots", result.error);
    // body.fields vắng mặt = giữ nguyên trường mặc định (NULL); có mặt (kể cả rỗng) = cửa hàng tự đặt.
    let fields = null;
    if (body.fields !== undefined) {
      const fieldResult = normalizeFields(body.fields);
      if (fieldResult.error) return validationError("fields", fieldResult.error);
      fields = fieldResult.fields.map(f => ({ ...f, value: null }));           // mẫu chỉ giữ định nghĩa, không giữ giá trị
    }
    await sql`
      INSERT INTO doc_templates (id, tenant_id, ref_type, slots, fields, updated_by)
      VALUES (${crypto.randomUUID()}, ${tenantId}, ${refType}, ${JSON.stringify(result.slots)}::jsonb, ${fields === null ? null : JSON.stringify(fields)}::jsonb, ${userId || null})
      ON CONFLICT (tenant_id, ref_type) DO UPDATE SET slots = EXCLUDED.slots, fields = COALESCE(EXCLUDED.fields, doc_templates.fields), updated_by = EXCLUDED.updated_by, updated_at = now()
    `;
    return json({ ref_type: refType, slots: result.slots, fields, customized: true });
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
