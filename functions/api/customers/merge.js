// GET  /api/customers/merge                      — các lần gộp gần đây
// POST /api/customers/merge { keep_id, merge_ids, confirm_conflicts? } — gộp
// POST /api/customers/merge { undo_id }          — hoàn tác 1 lần gộp
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { cleanName } from "../../_customers.js";
import { syncCustomerSupportContext } from "../../_support-chat.js";
import { FILL_FIELDS, SUPPORT_FIELDS, customerReferences, mergeConflicts, quote } from "../../_customer-merge.js";

const MAX_MERGE = 50;

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "customers.write");
  if (allowed instanceof Response) return allowed;
  const sql = getDb(context.env);
  const method = context.request.method;
  if (method === "GET") return history(sql, auth);
  if (method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  // Thao tác xoá dữ liệu: chỉ người đăng nhập, không dùng token tích hợp.
  if (auth.isApiToken) return errorJson("Chỉ tài khoản đăng nhập mới được gộp khách", 403, "PERMISSION_DENIED");
  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  return body.undo_id ? undo(context, sql, auth, String(body.undo_id)) : merge(context, sql, auth, body);
}

async function history(sql, { tenantId }) {
  const rows = await sql`
    SELECT id, action, old_data, created_at FROM activity_logs
    WHERE tenant_id = ${tenantId} AND action IN ('customer_merge', 'customer_merge_undone')
    ORDER BY created_at DESC LIMIT 30
  `;
  return json({
    items: rows.map(row => {
      const data = JSON.parse(row.old_data);
      return {
        id: row.id, created_at: row.created_at, undone: row.action === "customer_merge_undone",
        keep_name: cleanName(data.keep.name), keep_phone: data.keep.phone,
        merged: data.merged.map(c => ({ name: cleanName(c.name), phone: c.phone })),
        moved: Object.values(data.moved).reduce((sum, list) => sum + list.length, 0),
      };
    }),
  }, 200, { "Cache-Control": "no-store" });
}

/** Câu lệnh chỉ chạy qua khi điều kiện đúng; sai thì huỷ cả transaction. */
const assertion = (sql, condition, params) => sql(`SELECT 1 / (CASE WHEN ${condition} THEN 1 ELSE 0 END) AS ok`, params);

async function merge(context, sql, { tenantId, userId }, body) {
  const keepId = String(body.keep_id || "");
  const mergeIds = Array.isArray(body.merge_ids) ? [...new Set(body.merge_ids.map(String))] : [];
  if (!keepId || !mergeIds.length) return errorJson("Chọn khách giữ lại và ít nhất 1 khách để gộp", 422, "VALIDATION_ERROR");
  if (mergeIds.includes(keepId)) return errorJson("Khách giữ lại không thể nằm trong danh sách gộp", 422, "VALIDATION_ERROR");
  if (mergeIds.length > MAX_MERGE) return errorJson(`Mỗi lần gộp tối đa ${MAX_MERGE} khách`, 422, "VALIDATION_ERROR");
  const all = [keepId, ...mergeIds];
  const found = await sql`SELECT * FROM customers WHERE tenant_id = ${tenantId} AND id = ANY(${all})`;
  if (found.length !== all.length) return errorJson("Có khách không còn tồn tại, hãy tải lại trang", 409, "CUSTOMER_CHANGED");
  const conflicts = mergeConflicts(found);
  if (conflicts.length && body.confirm_conflicts !== true) {
    return errorJson(`Có thể không phải cùng một người: ${conflicts.join(", ")}`, 409, "MERGE_CONFLICT", conflicts);
  }

  const refs = await customerReferences(sql);
  for (const ref of refs.filter(r => !r.hasId)) {
    const [row] = await sql(`SELECT 1 AS x FROM ${quote(ref.table)} WHERE ${quote(ref.column)} = ANY($1) LIMIT 1`, [mergeIds]);
    if (row) return errorJson(`Chưa gộp được vì có dữ liệu ở bảng ${ref.table} không hoàn tác được`, 409, "MERGE_UNSUPPORTED");
  }
  const movable = refs.filter(r => r.hasId);

  const logId = crypto.randomUUID();
  const now = new Date().toISOString();
  const moved = movable.map(r => `'${r.table}.${r.column}', (SELECT COALESCE(json_agg(json_build_array(id::text, ${quote(r.column)})), '[]'::json) FROM ${quote(r.table)} WHERE ${quote(r.column)} = ANY($5::text[]))`);
  // Giá trị đầu tiên không trống trong các bản gộp, theo đúng thứ tự merge_ids.
  const first = field => `(SELECT m.${field} FROM customers m WHERE m.id = ANY($2::text[]) AND NULLIF(m.${field}::text, '') IS NOT NULL ORDER BY array_position($2::text[], m.id) LIMIT 1)`;
  const fill = FILL_FIELDS.map(f => `${f} = COALESCE(NULLIF(k.${f}, ''), ${first(f)})`);
  const support = SUPPORT_FIELDS.map(f => `${f} = CASE WHEN NULLIF(k.support_chat_url, '') IS NULL THEN (SELECT m.${f} FROM customers m WHERE m.id = ANY($2::text[]) AND NULLIF(m.support_chat_url, '') IS NOT NULL ORDER BY array_position($2::text[], m.id) LIMIT 1) ELSE k.${f} END`);
  const keepName = cleanName(found.find(c => c.id === keepId).name);

  try {
    await sql.transaction([
      // Khoá các khách liên quan: đơn mới trỏ vào họ phải đợi gộp xong.
      sql`SELECT id FROM customers WHERE tenant_id = ${tenantId} AND id = ANY(${all}) ORDER BY id FOR UPDATE`,
      assertion(sql, "(SELECT COUNT(*) FROM customers WHERE tenant_id = $1 AND id = ANY($2::text[])) = $3::int", [tenantId, all, all.length]),
      sql(`
        INSERT INTO activity_logs (id, tenant_id, user_id, action, entity_type, entity_id, old_data, created_at)
        SELECT $1, $2, $3, 'customer_merge', 'customer', $4, json_build_object(
          'keep', (SELECT row_to_json(c) FROM customers c WHERE c.id = $4),
          'merged', (SELECT json_agg(row_to_json(c)) FROM customers c WHERE c.id = ANY($5::text[])),
          'moved', json_build_object(${moved.join(", ")})
        )::text, $6`, [logId, tenantId, userId || null, keepId, mergeIds, now]),
      ...movable.map(r => sql(`UPDATE ${quote(r.table)} SET ${quote(r.column)} = $1 WHERE ${quote(r.column)} = ANY($2::text[])`, [keepId, mergeIds])),
      sql(`UPDATE customers k SET ${[...fill, ...support].join(", ")},
            is_business = k.is_business OR EXISTS (SELECT 1 FROM customers m WHERE m.id = ANY($2::text[]) AND m.is_business),
            name = $3, updated_at = $4
          WHERE k.id = $1`, [keepId, mergeIds, keepName, now]),
      sql`DELETE FROM customers WHERE tenant_id = ${tenantId} AND id = ANY(${mergeIds})`,
      sql`UPDATE activity_logs SET new_data = (SELECT row_to_json(c)::text FROM customers c WHERE c.id = ${keepId}) WHERE id = ${logId}`,
    ]);
  } catch (error) {
    console.error(JSON.stringify({ event: "customer_merge_failed", keep_id: keepId, message: error?.message }));
    return errorJson("Không gộp được, chưa có gì thay đổi. Hãy tải lại trang rồi thử lại.", 409, "MERGE_FAILED");
  }
  await syncSupport(context, sql, tenantId, keepId);
  return json({ merged: mergeIds.length, keep_id: keepId, undo_id: logId });
}

async function undo(context, sql, { tenantId }, logId) {
  const [log] = await sql`SELECT old_data, new_data, entity_id FROM activity_logs WHERE id = ${logId} AND tenant_id = ${tenantId} AND action = 'customer_merge'`;
  if (!log) return errorJson("Lần gộp này không tồn tại hoặc đã hoàn tác", 404, "MERGE_NOT_FOUND");
  const before = JSON.parse(log.old_data), after = JSON.parse(log.new_data), keepId = log.entity_id;
  const [keeper] = await sql`SELECT id FROM customers WHERE id = ${keepId} AND tenant_id = ${tenantId}`;
  if (!keeper) return errorJson("Khách giữ lại đã được gộp tiếp vào khách khác. Hãy hoàn tác lần gộp sau trước.", 409, "MERGE_UNDO_BLOCKED");
  // Tên bảng/cột lấy từ nhật ký nhưng chỉ dùng nếu database xác nhận đó là cột trỏ tới khách.
  const refs = await customerReferences(sql);
  const moves = refs.map(r => ({ ...r, rows: before.moved[`${r.table}.${r.column}`] || [] })).filter(r => r.rows.length);
  // Chỉ trả lại những trường do lần gộp thay đổi và từ đó chưa ai sửa tiếp.
  const restore = ["name", "is_business", ...FILL_FIELDS, ...SUPPORT_FIELDS].map(f =>
    `${f} = CASE WHEN k.${f} IS NOT DISTINCT FROM a.${f} THEN b.${f} ELSE k.${f} END`);

  try {
    await sql.transaction([
      assertion(sql, "EXISTS (SELECT 1 FROM activity_logs WHERE id = $1 AND action = 'customer_merge' FOR UPDATE)", [logId]),
      sql(`INSERT INTO customers SELECT * FROM json_populate_recordset(NULL::customers, $1::json)`, [JSON.stringify(before.merged)]),
      ...moves.map(r => sql(`
        UPDATE ${quote(r.table)} x SET ${quote(r.column)} = m.old
        FROM (SELECT item ->> 0 AS id, item ->> 1 AS old FROM json_array_elements($1::json) item) m
        WHERE x.id::text = m.id AND x.${quote(r.column)} = $2`, [JSON.stringify(r.rows), keepId])),
      sql(`UPDATE customers k SET ${restore.join(", ")}
          FROM json_populate_record(NULL::customers, $2::json) b, json_populate_record(NULL::customers, $3::json) a
          WHERE k.id = $1`, [keepId, JSON.stringify(before.keep), JSON.stringify(after)]),
      sql`UPDATE activity_logs SET action = 'customer_merge_undone' WHERE id = ${logId}`,
    ]);
  } catch (error) {
    console.error(JSON.stringify({ event: "customer_merge_undo_failed", log_id: logId, message: error?.message }));
    return errorJson("Không hoàn tác được, chưa có gì thay đổi", 409, "MERGE_UNDO_FAILED");
  }
  await syncSupport(context, sql, tenantId, keepId);
  return json({ restored: before.merged.length });
}

// Cập nhật dữ liệu cho bot hỗ trợ; lỗi ở đây không ảnh hưởng việc gộp.
async function syncSupport(context, sql, tenantId, customerId) {
  try { await syncCustomerSupportContext(sql, context.env, tenantId, customerId); }
  catch (error) { console.error("Không đồng bộ được dữ liệu khách sau khi gộp:", error.message); }
}
