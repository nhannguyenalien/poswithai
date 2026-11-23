// Dùng chung cho các route /api/portal/*: tìm link theo token và kiểm tra còn hiệu lực.
import { errorJson } from "./_db.js";
import { sha256Hex } from "./_auth.js";

const TOKEN_RE = /^dl_[0-9a-f]{48}$/;
export const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function findLink(sql, token) {
  if (!TOKEN_RE.test(token || "")) return null;
  const rows = await sql`
    SELECT l.id, l.tenant_id, l.dossier_id, l.customer_id, l.title, l.instructions, l.max_files, l.upload_count,
           l.auto_approve, l.slot_key, l.category,
           l.expires_at, l.revoked_at, t.name AS business_name, c.name AS customer_name
    FROM doc_request_links l
    JOIN tenants t ON t.id = l.tenant_id
    LEFT JOIN customers c ON c.id = l.customer_id
    WHERE l.token_hash = ${await sha256Hex(token)}
  `;
  return rows[0] || null;
}

export function linkProblem(link) {
  if (!link) return errorJson("Link không tồn tại", 404, "LINK_NOT_FOUND");
  if (link.revoked_at) return errorJson("Link này đã bị thu hồi. Vui lòng liên hệ doanh nghiệp để nhận link mới.", 410, "LINK_REVOKED");
  if (new Date(link.expires_at) <= new Date()) return errorJson("Link này đã hết hạn. Vui lòng liên hệ doanh nghiệp để nhận link mới.", 410, "LINK_EXPIRED");
  return null;
}

