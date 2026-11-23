import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { REF_TYPES, generateDossierCode, getTemplate, getTemplateFields, resolveRef, logEvent, validationError } from "../../_documents.js";

// Mở hồ sơ của 1 giao dịch; chưa có thì tự tạo (mỗi giao dịch đúng 1 hồ sơ).
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.write");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const refType = String(body.ref_type || "");
  const refId = String(body.ref_id || "").trim();
  if (!REF_TYPES.includes(refType) || refType === "other" || refType === "contract") return validationError("ref_type", "Loại giao dịch không hợp lệ");
  if (!refId) return validationError("ref_id", "Thiếu mã giao dịch");

  const sql = getDb(context.env);
  const { tenantId, userId } = auth;
  const find = () => sql`SELECT id, code FROM doc_dossiers WHERE tenant_id = ${tenantId} AND ref_type = ${refType} AND ref_id = ${refId}`;
  const existing = await find();
  if (existing.length) return json({ id: existing[0].id, code: existing[0].code, created: false });

  const ref = await resolveRef(sql, tenantId, refType, refId);
  if (!ref) return errorJson("Không tìm thấy giao dịch", 404, "REF_NOT_FOUND");
  const slots = await getTemplate(sql, tenantId, refType);
  const fields = await getTemplateFields(sql, tenantId, refType);
  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateDossierCode();
    try {
      await sql`
        INSERT INTO doc_dossiers (id, tenant_id, code, name, customer_id, ref_type, ref_id, ref_label, slots, required_total, fields, created_by)
        VALUES (${id}, ${tenantId}, ${code}, ${`Hồ sơ ${ref.label}`}, ${ref.customerId || null}, ${refType}, ${refId}, ${ref.label},
          ${JSON.stringify(slots)}::jsonb, ${slots.filter(s => s.required).length}, ${JSON.stringify(fields)}::jsonb, ${userId || null})
      `;
      await logEvent(sql, tenantId, { dossierId: id, action: "dossier_created", actor: userId, detail: { code, name: ref.label } });
      return json({ id, code, created: true }, 201);
    } catch (error) {
      const message = error?.message || "";
      if (/doc_dossiers_one_per_ref/.test(message)) {          // 2 người bấm cùng lúc: dùng hồ sơ vừa được tạo
        const winner = await find();
        if (winner.length) return json({ id: winner[0].id, code: winner[0].code, created: false });
      }
      if (!/duplicate key/i.test(message)) throw error;
    }
  }
  return errorJson("Không tạo được hồ sơ, thử lại", 503, "DOSSIER_CODE_CONFLICT");
}
