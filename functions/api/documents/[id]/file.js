import { getDb, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { streamDocument, logEvent } from "../../../_documents.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.read");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const rows = await sql`
    SELECT id, dossier_id, file_name, mime_type, size_bytes, object_key FROM documents
    WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId} AND deleted_at IS NULL
  `;
  if (!rows.length) return errorJson("Không tìm thấy tài liệu", 404, "DOCUMENT_NOT_FOUND");
  const inline = new URL(context.request.url).searchParams.get("inline") === "1";
  const response = await streamDocument(context.env, rows[0], { inline });
  if (response.ok) {
    await logEvent(sql, auth.tenantId, { documentId: rows[0].id, dossierId: rows[0].dossier_id, action: inline ? "viewed" : "downloaded", actor: auth.userId });
  }
  return response;
}
