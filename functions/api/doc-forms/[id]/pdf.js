import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { FORM_TYPES, logEvent, refreshDossier, storeDocument, validationError, streamDocument } from "../../../_documents.js";

// POST: lưu bản PDF của phiếu (do trình duyệt xuất từ nội dung phiếu) vào hồ sơ.
// GET: tải bản PDF chưa ký của phiếu (nhân viên).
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

  const rows = await sql`SELECT * FROM doc_forms WHERE id = ${context.params.id} AND tenant_id = ${tenantId}`;
  if (!rows.length) return errorJson("Không tìm thấy phiếu", 404, "FORM_NOT_FOUND");
  const form = rows[0];

  if (method === "GET") {
    if (!form.document_id) return errorJson("Phiếu chưa có bản PDF", 404, "FORM_PDF_MISSING");
    const docs = await sql`SELECT id, file_name, mime_type, size_bytes, object_key FROM documents WHERE id = ${form.document_id} AND tenant_id = ${tenantId} AND deleted_at IS NULL`;
    if (!docs.length) return errorJson("Phiếu chưa có bản PDF", 404, "FORM_PDF_MISSING");
    return streamDocument(context.env, docs[0], { inline: new URL(context.request.url).searchParams.get("inline") === "1" });
  }
  if (method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  if (form.status !== "draft") return errorJson("Phiếu đã gửi khách ký, không thể thay bản PDF", 409, "FORM_LOCKED");

  let formData;
  try { formData = await context.request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  const file = formData.get("file");
  if (!(file instanceof File)) return validationError("file", "Thiếu file PDF");
  const label = FORM_TYPES[form.form_type].label;
  const named = new File([file], `${label} ${form.number.replace(/[\\/]/g, "-")}.pdf`, { type: "application/pdf" });
  const dossiers = await sql`SELECT customer_id FROM doc_dossiers WHERE id = ${form.dossier_id} AND tenant_id = ${tenantId}`;

  const result = await storeDocument(sql, context.env, tenantId, named, {
    dossierId: form.dossier_id, customerId: dossiers[0]?.customer_id || null, category: "form", source: "internal",
    status: "approved", uploadedBy: userId, title: `${label} ${form.number}`,
  });
  if (result.error) return result.error;
  if (form.document_id) await sql`UPDATE documents SET deleted_at = now() WHERE id = ${form.document_id} AND tenant_id = ${tenantId}`;
  await sql`UPDATE doc_forms SET document_id = ${result.id}, updated_at = now() WHERE id = ${form.id} AND tenant_id = ${tenantId}`;
  await refreshDossier(sql, tenantId, form.dossier_id);
  await logEvent(sql, tenantId, { documentId: result.id, dossierId: form.dossier_id, action: "form_pdf", actor: userId, detail: { number: form.number } });
  return json({ id: form.id, document_id: result.id, size_bytes: result.size }, 201);
}
