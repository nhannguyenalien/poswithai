import { requireAuth, requirePermission } from "../../_auth.js";
import { getDb, json, errorJson, handleOptions } from "../../_db.js";

const PAGE_SIZE = 30;
const NOTE_LIMIT = 4000;

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const { request, env } = context;
  const reading = request.method === "GET";
  if (!reading && request.method !== "PUT") return errorJson("Method not allowed", 405);
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, reading ? "orders.read" : "orders.write");
  if (allowed instanceof Response) return allowed;

  const sql = getDb(env);
  const { tenantId } = auth;
  if (reading) {
    const params = new URL(request.url).searchParams;
    const search = (params.get("q") || "").trim().slice(0, 200);
    const pattern = "%" + search.replace(/[\\%_]/g, "\\$&") + "%";
    const type = params.get("type") || "";
    const mode = params.get("mode") || "noted";
    if (!["", "retail", "wholesale"].includes(type)
      || !["noted", "all"].includes(mode)) return errorJson("Bộ lọc không hợp lệ", 422);
    const page = Math.max(1, Math.min(10000, parseInt(params.get("page"), 10) || 1));
    const rows = await sql`
      SELECT o.id, o.order_number, o.order_type, o.created_at, o.notes, c.name AS customer_name
      FROM orders o
      LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
      WHERE o.tenant_id = ${tenantId}
        AND (${mode} = 'all' OR COALESCE(o.notes, '') ~ '[^[:space:]]')
        AND (${type} = '' OR o.order_type = ${type})
        AND (${search} = '' OR o.order_number ILIKE ${pattern}
          OR c.name ILIKE ${pattern} OR COALESCE(o.notes, '') ILIKE ${pattern})
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}
    `;
    return json({ items: rows.slice(0, PAGE_SIZE), has_more: page < 10000 && rows.length > PAGE_SIZE },
      200, { "Cache-Control": "no-store" });
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.id !== "string" || !body.id || body.id.length > 128
    || typeof body.notes !== "string" || body.notes.length > NOTE_LIMIT
    || (body.previous_notes !== null && typeof body.previous_notes !== "string")) {
    return errorJson("Ghi chú không hợp lệ (tối đa 4.000 ký tự)", 422);
  }
  const notes = body.notes.trim() || null;
  const [updated] = await sql`
    UPDATE orders SET notes = ${notes}, updated_at = ${new Date().toISOString()}
    WHERE tenant_id = ${tenantId} AND id = ${body.id}
      AND notes IS NOT DISTINCT FROM ${body.previous_notes}
    RETURNING notes
  `;
  if (updated) return json(updated);
  const [current] = await sql`
    SELECT notes FROM orders WHERE tenant_id = ${tenantId} AND id = ${body.id}
  `;
  if (!current) return errorJson("Không tìm thấy hóa đơn", 404);
  if (current.notes === notes) return json(current);
  return errorJson("Ghi chú vừa được cập nhật. Mở lại danh sách trước khi lưu.", 409);
}
