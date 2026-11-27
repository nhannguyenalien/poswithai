import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { pageParams, randomCode, validationError } from "../../_documents.js";
import { normalizeNotice, shapeNotice } from "../../_notices.js";

// Trang quản lý: danh sách thông báo của cửa hàng và tạo mới.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  const allowed = await requirePermission(context, auth, method === "GET" ? "notices.read" : "notices.write");
  if (allowed instanceof Response) return allowed;
  if (method !== "GET" && method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId, userId } = auth;
  const url = new URL(context.request.url);
  const [store] = await sql`SELECT slug FROM tenants WHERE id = ${tenantId}`;

  if (method === "GET") {
    const { limit, page, offset } = pageParams(url);
    const rows = await sql`
      SELECT id, title, body, images, videos, status, pinned, published_at, updated_at, COUNT(*) OVER ()::int AS total
      FROM store_notices WHERE tenant_id = ${tenantId}
      ORDER BY pinned DESC, created_at DESC, id
      LIMIT ${limit} OFFSET ${offset}
    `;
    return json({
      items: rows.map(row => shapeNotice(row, store.slug, url.origin)),
      total: rows[0]?.total || 0, page, limit,
      store_url: `${url.origin}/notice/${store.slug}`,
    });
  }

  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const checked = normalizeNotice(body, tenantId);
  if (!checked.value) return validationError(checked.field, checked.message);
  const v = checked.value;
  const rows = await sql`
    INSERT INTO store_notices (id, tenant_id, title, body, images, videos, status, pinned, published_at, created_by)
    VALUES (${randomCode(10)}, ${tenantId}, ${v.title}, ${v.body}, ${JSON.stringify(v.images)}::jsonb, ${JSON.stringify(v.videos)}::jsonb,
      ${v.status}, ${v.pinned}, ${v.status === "published" ? new Date().toISOString() : null}, ${userId || null})
    RETURNING id, title, body, images, videos, status, pinned, published_at, updated_at
  `;
  return json(shapeNotice(rows[0], store.slug, url.origin), 201);
}
