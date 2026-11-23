// Khách tải bản PDF chưa ký của phiếu nhân viên đã gửi (không cần đăng nhập, quyền = giữ token của link).
import { getDb, errorJson, handleOptions } from "../../../../_db.js";
import { findLink, linkProblem } from "../../../../_portal.js";
import { logEvent, streamDocument } from "../../../../_documents.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  const sql = getDb(context.env);
  const link = await findLink(sql, context.params.token);
  const problem = linkProblem(link);
  if (problem) return problem;
  if (link.auto_approve || !link.dossier_id) return errorJson("Không tìm thấy phiếu", 404, "FORM_NOT_FOUND");

  // Chỉ phiếu của đúng hồ sơ gắn với link và đã được gửi khách mới tải được.
  const rows = await sql`
    SELECT f.id, f.number, d.id AS doc_id, d.file_name, d.mime_type, d.size_bytes, d.object_key
    FROM doc_forms f JOIN documents d ON d.id = f.document_id AND d.deleted_at IS NULL
    WHERE f.id = ${context.params.formId} AND f.tenant_id = ${link.tenant_id} AND f.dossier_id = ${link.dossier_id}
      AND f.status IN ('sent', 'signed')
  `;
  if (!rows.length) return errorJson("Không tìm thấy phiếu", 404, "FORM_NOT_FOUND");
  const response = await streamDocument(context.env, { ...rows[0], id: rows[0].doc_id }, { inline: false });
  if (response.ok) {
    await logEvent(sql, link.tenant_id, { documentId: rows[0].doc_id, dossierId: link.dossier_id, linkId: link.id, action: "form_downloaded", actor: "portal", detail: { number: rows[0].number } });
  }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
