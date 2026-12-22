import { requireAuth, requirePermission } from "../../_auth.js";
import { errorJson, getDb, handleOptions, json } from "../../_db.js";
import { validateUuid } from "../../_validation.js";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function onRequest(context) {
  const { request, env } = context;
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (!["GET", "PUT"].includes(request.method)) return errorJson("Method not allowed", 405);
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  if (!auth.userId || auth.isApiToken) return errorJson("Cần đăng nhập bằng tài khoản nhân viên", 403);
  const allowed = await requirePermission(context, auth, "orders.write");
  if (allowed instanceof Response) return allowed;

  const { tenantId, userId } = auth;
  const id = new URL(request.url).searchParams.get("id");
  if ((id !== null || request.method === "PUT") && (!id || validateUuid(id, "id"))) {
    return errorJson("Mã toa không hợp lệ", 422);
  }
  const sql = getDb(env);
  if (request.method === "GET") {
    const rows = await sql`
      SELECT entity_id AS id, action, new_data
      FROM activity_logs
      WHERE tenant_id = ${tenantId} AND user_id = ${userId} AND entity_type = 'wholesale_working_draft'
        AND (${id}::text IS NULL OR entity_id = ${id})
        AND (action = 'working' OR ${id}::text IS NOT NULL)
      ORDER BY created_at DESC, id DESC
    `;
    if (id && !rows.length) return errorJson("Không tìm thấy toa đang làm", 404);
    if (id && rows[0].action === "finished") return errorJson("Toa đã được chốt", 410);
    const drafts = rows.map(row => ({ id: row.id, ...JSON.parse(row.new_data) }));
    return json(id ? drafts[0] : { drafts }, 200, privateHeaders);
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 256_000) return errorJson("Toa đang làm quá lớn", 413);
  let body;
  try { body = JSON.parse(raw); } catch { return errorJson("Dữ liệu toa không hợp lệ", 422); }
  const { revision, previous, form } = body || {};
  if (!revision || validateUuid(revision, "revision")
      || (previous !== null && (!previous || validateUuid(previous, "previous")))
      || !form || !Array.isArray(form.cart) || !Array.isArray(form.customItems)
      || !Array.isArray(form.tradeIns) || !form.fields || typeof form.fields !== "object"
      || typeof form.customerName !== "string" || typeof form.customerId !== "string") {
    return errorJson("Dữ liệu toa không hợp lệ", 422);
  }
  const now = new Date();
  const record = { revision, form, savedAt: now.getTime() };
  // Dùng khóa riêng cho từng người dùng. Giữ dấu đã chốt để yêu cầu đến muộn không tạo lại toa.
  const key = `wholesale-work:${tenantId}:${userId}:${id}`;
  const rows = previous === null
    ? await sql`
      INSERT INTO activity_logs (id, tenant_id, user_id, entity_type, entity_id, action, old_data, new_data, created_at)
      VALUES (${key}, ${tenantId}, ${userId}, 'wholesale_working_draft', ${id}, 'working',
              ${revision}, ${JSON.stringify(record)}, ${now.toISOString()})
      ON CONFLICT (id) DO NOTHING RETURNING action, old_data, new_data
    `
    : await sql`
      WITH prior AS (
        SELECT id, old_data, new_data, created_at FROM activity_logs
        WHERE id = ${key} AND tenant_id = ${tenantId} AND user_id = ${userId}
          AND action = 'working' AND old_data = ${previous}
        FOR UPDATE
      ), saved AS (
        UPDATE activity_logs AS log
        SET old_data = ${revision}, new_data = ${JSON.stringify(record)}, created_at = ${now.toISOString()}
        FROM prior WHERE log.id = prior.id
        RETURNING log.action, log.old_data, log.new_data
      ), archived AS (
        INSERT INTO activity_logs (id, tenant_id, user_id, entity_type, entity_id, action, old_data, new_data, created_at)
        SELECT ${crypto.randomUUID()}, ${tenantId}, ${userId}, 'wholesale_draft_revision', ${id},
               'superseded', prior.old_data, prior.new_data, prior.created_at
        FROM prior CROSS JOIN saved
        WHERE (prior.new_data::jsonb #> '{form,customItems}', prior.new_data::jsonb #> '{form,cart}',
               prior.new_data::jsonb #> '{form,tradeIns}', prior.new_data::jsonb #> '{form,fields,inv-date}')
          IS DISTINCT FROM
              (saved.new_data::jsonb #> '{form,customItems}', saved.new_data::jsonb #> '{form,cart}',
               saved.new_data::jsonb #> '{form,tradeIns}', saved.new_data::jsonb #> '{form,fields,inv-date}')
      )
      SELECT action, old_data, new_data FROM saved
    `;
  const [row] = rows.length ? rows : await sql`
    SELECT action, old_data, new_data FROM activity_logs
    WHERE id = ${key} AND tenant_id = ${tenantId} AND user_id = ${userId}
  `;
  if (row?.action === "finished") return errorJson("Toa đã được chốt", 410);
  if (row?.old_data !== revision) return errorJson("Toa đã thay đổi trên máy khác", 409);
  return json({ id, ...JSON.parse(row.new_data) }, 200, privateHeaders);
}
