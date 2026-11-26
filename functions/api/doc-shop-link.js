import { getDb, json, errorJson, handleOptions } from "../_db.js";
import { requireAuth, requirePermission } from "../_auth.js";
import { logEvent, randomCode } from "../_documents.js";

// Cài đặt link nhận file công khai của cửa hàng (bật/tắt, tiêu đề, hướng dẫn, đổi link mới).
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
  const origin = new URL(context.request.url).origin;
  const shape = row => (row ? { slug: row.slug, enabled: row.enabled, title: row.title, instructions: row.instructions, url: `${origin}/gui#${row.slug}` } : null);
  const current = await sql`SELECT slug, enabled, title, instructions FROM doc_shop_links WHERE tenant_id = ${tenantId}`;

  if (method === "GET") return json({ link: shape(current[0]) });
  if (method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const old = current[0] || {};
  const slug = !old.slug || body.regenerate === true ? randomCode(14) : old.slug;
  const enabled = body.enabled === undefined ? (old.enabled ?? true) : body.enabled === true;
  const title = body.title === undefined ? (old.title ?? null) : (String(body.title).trim().slice(0, 200) || null);
  const instructions = body.instructions === undefined ? (old.instructions ?? null) : (String(body.instructions).trim().slice(0, 1000) || null);
  const rows = await sql`
    INSERT INTO doc_shop_links (id, tenant_id, slug, enabled, title, instructions, updated_by)
    VALUES (${crypto.randomUUID()}, ${tenantId}, ${slug}, ${enabled}, ${title}, ${instructions}, ${userId || null})
    ON CONFLICT (tenant_id) DO UPDATE SET slug = EXCLUDED.slug, enabled = EXCLUDED.enabled, title = EXCLUDED.title,
      instructions = EXCLUDED.instructions, updated_by = EXCLUDED.updated_by, updated_at = now()
    RETURNING slug, enabled, title, instructions
  `;
  await logEvent(sql, tenantId, { action: "shop_link_updated", actor: userId, detail: { enabled, regenerated: body.regenerate === true } });
  return json({ link: shape(rows[0]) });
}
