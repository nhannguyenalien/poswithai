import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { logEvent, refreshDossier, validationError } from "../../_documents.js";
import { cleanFormData } from "./index.js";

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

  // to_char: driver trả cột date thành đối tượng Date; cần chuỗi YYYY-MM-DD ổn định cho form và cho lần lưu sau.
  const rows = await sql`SELECT *, to_char(form_date, 'YYYY-MM-DD') AS form_date_text FROM doc_forms WHERE id = ${context.params.id} AND tenant_id = ${tenantId}`;
  if (!rows.length) return errorJson("Không tìm thấy phiếu", 404, "FORM_NOT_FOUND");
  const form = rows[0];
  const data = typeof form.data === "string" ? JSON.parse(form.data) : form.data;

  if (method === "GET") return json({ form: { ...form, data, form_date: form.form_date_text } });

  // Phiếu đã gửi khách ký thì không sửa nội dung nữa (bản khách ký phải khớp bản đã gửi).
  if (form.status !== "draft") return errorJson("Phiếu đã gửi khách ký, không thể thay đổi. Hãy lập phiếu mới.", 409, "FORM_LOCKED");

  if (method === "PUT") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const cleaned = body.data === undefined ? data : cleanFormData(body.data);
    if (!cleaned) return validationError("data", "Nội dung phiếu không hợp lệ");
    const number = body.number === undefined ? form.number : String(body.number).trim().slice(0, 60);
    if (!number) return validationError("number", "Số phiếu không được để trống");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.form_date || "") ? body.form_date : form.form_date_text;
    try {
      // Sửa nội dung thì PDF cũ không còn đúng: bỏ liên kết để buộc xuất lại.
      await sql`
        UPDATE doc_forms SET number = ${number}, form_date = ${date}, data = ${JSON.stringify(cleaned)}::jsonb,
          updated_at = now() WHERE id = ${form.id} AND tenant_id = ${tenantId}
      `;
    } catch (error) {
      if (/duplicate key/i.test(error?.message || "")) return errorJson(`Số phiếu ${number} đã tồn tại`, 409, "FORM_NUMBER_EXISTS");
      throw error;
    }
    return json({ id: form.id, number });
  }

  if (method === "DELETE") {
    if (form.document_id) {
      await sql`UPDATE documents SET deleted_at = now() WHERE id = ${form.document_id} AND tenant_id = ${tenantId}`;
    }
    await sql`DELETE FROM doc_forms WHERE id = ${form.id} AND tenant_id = ${tenantId}`;
    await refreshDossier(sql, tenantId, form.dossier_id);
    await logEvent(sql, tenantId, { dossierId: form.dossier_id, action: "form_deleted", actor: userId, detail: { number: form.number } });
    return json({ id: form.id, deleted: true });
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
