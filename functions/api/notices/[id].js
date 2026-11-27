import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { validationError } from "../../_documents.js";
import { asList, deleteUnusedImages, normalizeNotice, shapeNotice } from "../../_notices.js";

// Sửa / xoá một thông báo của cửa hàng.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "notices.write");
  if (allowed instanceof Response) return allowed;
  const method = context.request.method;
  if (method !== "PUT" && method !== "DELETE") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const id = context.params.id;
  const [old] = await sql`SELECT images FROM store_notices WHERE id = ${id} AND tenant_id = ${tenantId}`;
  if (!old) return errorJson("Không tìm thấy thông báo", 404, "NOTICE_NOT_FOUND");

  if (method === "DELETE") {
    await sql`DELETE FROM store_notices WHERE id = ${id} AND tenant_id = ${tenantId}`;
    await deleteUnusedImages(sql, context.env, tenantId, asList(old.images));
    return json({ deleted: true });
  }

  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const checked = normalizeNotice(body, tenantId);
  if (!checked.value) return validationError(checked.field, checked.message);
  const v = checked.value;
  const now = new Date().toISOString();
  const rows = await sql`
    UPDATE store_notices SET title = ${v.title}, body = ${v.body}, images = ${JSON.stringify(v.images)}::jsonb,
      videos = ${JSON.stringify(v.videos)}::jsonb, status = ${v.status}, pinned = ${v.pinned},
      published_at = CASE WHEN ${v.status} = 'published' THEN COALESCE(published_at, ${now}::timestamptz) ELSE published_at END,
      updated_at = ${now}
    WHERE id = ${id} AND tenant_id = ${tenantId}
    RETURNING id, title, body, images, videos, status, pinned, published_at, updated_at
  `;
  if (!rows.length) return errorJson("Không tìm thấy thông báo", 404, "NOTICE_NOT_FOUND");
  await deleteUnusedImages(sql, context.env, tenantId, asList(old.images).filter(key => !v.images.includes(key)));
  const [store] = await sql`SELECT slug FROM tenants WHERE id = ${tenantId}`;
  return json(shapeNotice(rows[0], store.slug, new URL(context.request.url).origin));
}
