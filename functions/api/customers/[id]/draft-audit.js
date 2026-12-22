import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { requireAuth, requirePermission } from "../../../_auth.js";
import { validateUuid, validationError } from "../../../_validation.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405);
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  for (const permission of ["customers.read", "orders.read"]) {
    const allowed = await requirePermission(context, auth, permission);
    if (allowed instanceof Response) return allowed;
  }

  const { id } = context.params;
  const idError = validateUuid(id, "id");
  if (idError) return validationError([idError]);
  const number = new URL(context.request.url).searchParams.get("number")?.trim().toUpperCase() || "";
  if (number && !/^NHAP-[0-9A-F]{8}$/.test(number)) return errorJson("Mã toa nháp không hợp lệ", 422);

  const sql = getDb(context.env);
  const rows = await sql`
    SELECT id, user_id, new_data, created_at
    FROM activity_logs
    WHERE tenant_id = ${auth.tenantId} AND entity_type = 'customer' AND entity_id = ${id}
      AND action = 'settled_draft'
      AND (${number} = '' OR UPPER(LEFT(id::text, 8)) = ${number.slice(5)})
    ORDER BY created_at DESC, id DESC
    LIMIT 25
  `;
  return json({ entries: rows.map(row => ({
    ...JSON.parse(row.new_data), id: row.id, user_id: row.user_id, created_at: row.created_at,
  })) });
}
