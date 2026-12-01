// GET  — lấy link gửi file riêng của 1 khách (luôn có sẵn, không cần tạo trước).
// POST { regenerate: true } — đổi link mới, link cũ ngừng hoạt động.
import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { logEvent } from "../../../_documents.js";
import { customerToken, versionKey } from "../../../_customer-link.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  // Có link là gửi được file, nên cả việc xem link cũng cần quyền ghi tài liệu.
  const allowed = await requirePermission(context, auth, "documents.write");
  if (allowed instanceof Response) return allowed;
  const method = context.request.method;
  if (method !== "GET" && method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const sql = getDb(context.env);
  const { tenantId, userId } = auth;
  const [customer] = await sql`
    SELECT c.id, c.name, c.phone, t.name AS business_name FROM customers c JOIN tenants t ON t.id = c.tenant_id
    WHERE c.id = ${context.params.id} AND c.tenant_id = ${tenantId}
  `;
  if (!customer) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
  const key = versionKey(customer.id);

  if (method === "POST") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    if (body.regenerate !== true) return errorJson("Thao tác không hợp lệ", 422, "VALIDATION_ERROR");
    await sql`
      INSERT INTO settings (id, tenant_id, key, value, updated_at)
      VALUES (${crypto.randomUUID()}, ${tenantId}, ${key}, '1', ${new Date().toISOString()})
      ON CONFLICT (tenant_id, key) DO UPDATE SET value = (COALESCE(settings.value, '0')::int + 1)::text, updated_at = EXCLUDED.updated_at
    `;
    await logEvent(sql, tenantId, { action: "customer_link_regenerated", actor: userId, detail: { customer_id: customer.id } });
  }

  const [setting] = await sql`SELECT value FROM settings WHERE tenant_id = ${tenantId} AND key = ${key}`;
  const token = await customerToken(context.env.JWT_SECRET, tenantId, customer.id, setting?.value);
  return json({
    url: `${new URL(context.request.url).origin}/gui#${token}`,
    customer_name: customer.name, phone: customer.phone, business_name: customer.business_name,
  }, 200, { "Cache-Control": "no-store" });
}
