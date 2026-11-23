// GET /api/backup/export — xuất toàn bộ dữ liệu nghiệp vụ của tenant hiện tại thành 1 file
// JSON duy nhất (tải về trình duyệt). Dùng sql() dạng gọi hàm thường (không phải tagged
// template) vì cần dựng câu SQL với TÊN BẢNG động — driver Neon hỗ trợ cả 2 cách gọi, tên
// bảng luôn lấy từ BACKUP_TABLES cố định (không bao giờ từ input người dùng) nên an toàn.
import { getDb, errorJson, handleOptions } from "../../_db.js";
import { requireAuth } from "../../_auth.js";
import { BACKUP_TABLES, BACKUP_VERSION } from "./_tables.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;

  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405);

  const backup = await buildBackup(getDb(context.env), auth.tenantId);

  return new Response(JSON.stringify(backup, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="pos-backup-${auth.tenantId}-${new Date().toISOString().slice(0,10)}.json"`,
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function buildBackup(sql, tenantId) {
  // One consistent snapshot, including parent and child tables.
  const results = await sql.transaction(BACKUP_TABLES.map(t => sql(
    t.tenantFilter
      ? `SELECT * FROM ${t.name} WHERE tenant_id = $1`
      : `SELECT * FROM ${t.name} WHERE ${t.parentKey} IN (SELECT id FROM ${t.parentTable} WHERE tenant_id = $1)`,
    [tenantId]
  )), { isolationLevel: 'RepeatableRead', readOnly: true });
  const data = Object.fromEntries(BACKUP_TABLES.map((t,i) => [t.name,results[i]]));

  return {
    version: BACKUP_VERSION,
    tenant_id: tenantId,
    exported_at: new Date().toISOString(),
    counts: Object.fromEntries(BACKUP_TABLES.map(t => [t.name, data[t.name].length])),
    data,
  };
}
