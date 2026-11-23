import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { logEvent } from "../../_documents.js";

// Thu hồi link: khách mở lại sẽ thấy "link đã hết hiệu lực". File đã gửi vẫn giữ nguyên.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.write");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "DELETE") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  const sql = getDb(context.env);
  const rows = await sql`
    UPDATE doc_request_links SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = ${context.params.id} AND tenant_id = ${auth.tenantId}
    RETURNING id, dossier_id
  `;
  if (!rows.length) return errorJson("Không tìm thấy link", 404, "LINK_NOT_FOUND");
  await logEvent(sql, auth.tenantId, { dossierId: rows[0].dossier_id, linkId: rows[0].id, action: "link_revoked", actor: auth.userId });
  return json({ id: rows[0].id, revoked: true });
}
