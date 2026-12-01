import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { pageParams } from "../../_documents.js";

// Hộp thư khách gửi: mỗi phiếu tiếp nhận kèm file và khách hàng trùng số điện thoại (gợi ý).
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.read");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  const sql = getDb(context.env);
  const { tenantId } = auth;
  const url = new URL(context.request.url);

  const counts = await sql`
    SELECT status, COUNT(*)::int AS count FROM doc_submissions
    WHERE tenant_id = ${tenantId} AND status <> 'processing' GROUP BY status
  `;
  const byStatus = Object.fromEntries(counts.map(r => [r.status, r.count]));
  if (url.searchParams.get("count") === "1") return json({ new: byStatus.new || 0 });

  const { limit, page, offset } = pageParams(url);
  const status = url.searchParams.get("status") || "";
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const items = await sql`
    SELECT s.id, s.code, s.sender_name, s.sender_phone, s.category, s.note, s.status, s.review_note, s.created_at, s.handled_at,
           s.customer_id, c.name AS customer_name, s.dossier_id, h.code AS dossier_code, h.name AS dossier_name,
           m.id AS match_id, m.name AS match_name,
           COUNT(*) OVER ()::int AS total
    FROM doc_submissions s
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN doc_dossiers h ON h.id = s.dossier_id
    LEFT JOIN LATERAL (
      SELECT x.id, x.name FROM customers x
      WHERE x.tenant_id = s.tenant_id AND s.sender_phone <> ''
        AND regexp_replace(regexp_replace(COALESCE(x.phone, ''), '[^0-9]', '', 'g'), '^84', '0') = s.sender_phone
      ORDER BY x.created_at LIMIT 1
    ) m ON true
    WHERE s.tenant_id = ${tenantId} AND s.status <> 'processing'
      AND (${status} = '' OR s.status = ${status})
      AND (${q} = '' OR s.sender_name ILIKE ${like} OR s.sender_phone ILIKE ${like} OR s.code ILIKE ${like} OR s.note ILIKE ${like})
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
  const ids = items.map(i => i.id);
  const files = ids.length ? await sql`
    SELECT id, submission_id, file_name, mime_type, size_bytes, status, title, category
    FROM documents WHERE tenant_id = ${tenantId} AND submission_id = ANY(${ids}) AND deleted_at IS NULL
    ORDER BY created_at, file_name
  ` : [];
  const total = items[0]?.total || 0;
  return json({
    items: items.map(({ total: _t, ...item }) => ({ ...item, files: files.filter(f => f.submission_id === item.id) })),
    total, page, limit, counts: byStatus,
  });
}
