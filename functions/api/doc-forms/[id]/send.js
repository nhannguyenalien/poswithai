import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { logEvent } from "../../../_documents.js";

// Đánh dấu phiếu "đã gửi khách ký": từ lúc này khách mở link của hồ sơ sẽ thấy phiếu để tải về ký số.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.write");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  const sql = getDb(context.env);
  const rows = await sql`
    UPDATE doc_forms SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
      sent_at = COALESCE(sent_at, now()), updated_at = now()
    WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId} AND document_id IS NOT NULL
    RETURNING id, dossier_id, number, status
  `;
  if (!rows.length) return errorJson("Phiếu chưa có bản PDF. Hãy bấm “Lưu & tạo PDF” trước.", 409, "FORM_PDF_MISSING");
  await logEvent(sql, auth.tenantId, { dossierId: rows[0].dossier_id, action: "form_sent", actor: auth.userId, detail: { number: rows[0].number } });
  return json(rows[0]);
}
