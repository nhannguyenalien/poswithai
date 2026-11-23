import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { logEvent } from "../../_documents.js";

// GET: tiến độ nhận file của 1 link (hộp thoại tải lên đang chờ file từ điện thoại).
// DELETE: thu hồi link — khách mở lại sẽ thấy "link đã hết hiệu lực"; file đã gửi vẫn giữ nguyên.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  if (method !== "GET" && method !== "DELETE") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
  if (allowed instanceof Response) return allowed;
  const sql = getDb(context.env);

  if (method === "GET") {
    const links = await sql`
      SELECT id, upload_count, max_files, expires_at, revoked_at FROM doc_request_links
      WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId}
    `;
    if (!links.length) return errorJson("Không tìm thấy link", 404, "LINK_NOT_FOUND");
    const files = await sql`
      SELECT id, file_name, size_bytes, status, created_at FROM documents
      WHERE tenant_id = ${auth.tenantId} AND link_id = ${context.params.id} AND deleted_at IS NULL
      ORDER BY created_at ASC LIMIT 200
    `;
    return json({ ...links[0], files });
  }

  const rows = await sql`
    UPDATE doc_request_links SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId}
    RETURNING id, dossier_id
  `;
  if (!rows.length) return errorJson("Không tìm thấy link", 404, "LINK_NOT_FOUND");
  await logEvent(sql, auth.tenantId, { dossierId: rows[0].dossier_id, linkId: rows[0].id, action: "link_revoked", actor: auth.userId });
  return json({ id: rows[0].id, revoked: true });
}
