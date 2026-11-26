import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { logEvent, refreshDossier, syncSubmission, validationError } from "../../../_documents.js";

// Kiểm duyệt tài liệu khách gửi qua link: duyệt hoặc từ chối (kèm lý do cho khách gửi lại).
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.review");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const action = body.action;
  if (!["approve", "reject"].includes(action)) return validationError("action", "action phải là approve hoặc reject");
  const note = String(body.note || "").trim().slice(0, 500);
  if (action === "reject" && !note) return validationError("note", "Nhập lý do từ chối để khách biết cần gửi lại gì");

  const sql = getDb(context.env);
  const status = action === "approve" ? "approved" : "rejected";
  const before = await sql`
    SELECT status, link_id FROM documents WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId} AND deleted_at IS NULL
  `;
  if (!before.length) return errorJson("Không tìm thấy tài liệu", 404, "DOCUMENT_NOT_FOUND");
  const rows = await sql`
    UPDATE documents SET status = ${status}, review_note = ${note || null}, reviewed_by = ${auth.userId},
      reviewed_at = now(), updated_at = now()
    WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId} AND deleted_at IS NULL
    RETURNING id, dossier_id, status
  `;
  if (!rows.length) return errorJson("Không tìm thấy tài liệu", 404, "DOCUMENT_NOT_FOUND");
  // File bị từ chối không chiếm chỗ của link, để khách gửi lại bản đúng.
  const link = before[0].link_id;
  if (link && before[0].status !== "rejected" && status === "rejected") {
    await sql`UPDATE doc_request_links SET upload_count = GREATEST(0, upload_count - 1) WHERE id = ${link} AND tenant_id = ${auth.tenantId}`;
  } else if (link && before[0].status === "rejected" && status !== "rejected") {
    await sql`UPDATE doc_request_links SET upload_count = upload_count + 1 WHERE id = ${link} AND tenant_id = ${auth.tenantId}`;
  }
  // Bản đã ký của một phiếu: duyệt → phiếu hoàn tất; từ chối → quay lại "chờ khách ký lại".
  await sql`
    UPDATE doc_forms SET status = ${status === "approved" ? "signed" : "sent"},
      signed_at = ${status === "approved" ? new Date().toISOString() : null}, updated_at = now()
    WHERE signed_document_id = ${rows[0].id} AND tenant_id = ${auth.tenantId}
  `;
  const origin = await sql`SELECT submission_id FROM documents WHERE id = ${rows[0].id} AND tenant_id = ${auth.tenantId}`;
  await syncSubmission(sql, auth.tenantId, origin[0]?.submission_id);   // file gửi qua link công khai: cập nhật phiếu tiếp nhận
  await refreshDossier(sql, auth.tenantId, rows[0].dossier_id);
  await logEvent(sql, auth.tenantId, { documentId: rows[0].id, dossierId: rows[0].dossier_id, action: status, actor: auth.userId, detail: note ? { note } : null });
  return json({ id: rows[0].id, status });
}
