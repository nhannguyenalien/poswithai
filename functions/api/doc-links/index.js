import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { generateLinkToken, logEvent, validationError } from "../../_documents.js";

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

  if (method === "GET") {
    const url = new URL(context.request.url);
    const dossierId = url.searchParams.get("dossier_id") || "";
    const customerId = url.searchParams.get("customer_id") || "";
    const items = await sql`
      SELECT l.id, l.title, l.token_prefix, l.dossier_id, h.code AS dossier_code, l.customer_id, c.name AS customer_name,
             l.max_files, l.upload_count, l.expires_at, l.revoked_at, l.last_used_at, l.created_at
      FROM doc_request_links l
      LEFT JOIN doc_dossiers h ON h.id = l.dossier_id
      LEFT JOIN customers c ON c.id = l.customer_id
      WHERE l.tenant_id = ${tenantId}
        AND (${dossierId} = '' OR l.dossier_id = ${dossierId})
        AND (${customerId} = '' OR l.customer_id = ${customerId})
      ORDER BY l.created_at DESC LIMIT 200
    `;
    return json({ items });
  }

  if (method === "POST") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const dossierId = body.dossier_id ? String(body.dossier_id) : null;
    let customerId = body.customer_id ? String(body.customer_id) : null;
    if (!dossierId && !customerId) return validationError("dossier_id", "Chọn hồ sơ hoặc khách hàng để file khách gửi được phân loại");
    let title = String(body.title || "").trim().slice(0, 200);
    if (dossierId) {
      const rows = await sql`SELECT id, name, customer_id FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${tenantId}`;
      if (!rows.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
      customerId = customerId || rows[0].customer_id;
      title = title || `Bổ sung hồ sơ: ${rows[0].name}`;
    }
    if (customerId) {
      const rows = await sql`SELECT id, name FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
      if (!rows.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
      title = title || `Gửi tài liệu cho ${rows[0].name}`;
    }
    const days = Math.min(90, Math.max(1, Math.floor(Number(body.expires_in_days) || 14)));
    const maxFiles = Math.min(200, Math.max(1, Math.floor(Number(body.max_files) || 20)));
    const instructions = body.instructions ? String(body.instructions).trim().slice(0, 1000) : null;
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

    const { token, hash, prefix } = await generateLinkToken();
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO doc_request_links (id, tenant_id, token_hash, token_prefix, dossier_id, customer_id, title,
        instructions, max_files, expires_at, created_by)
      VALUES (${id}, ${tenantId}, ${hash}, ${prefix}, ${dossierId}, ${customerId}, ${title},
        ${instructions}, ${maxFiles}, ${expiresAt}, ${userId || null})
    `;
    await logEvent(sql, tenantId, { dossierId, linkId: id, action: "link_created", actor: userId, detail: { expires_at: expiresAt, max_files: maxFiles } });
    // Token thật chỉ trả về 1 lần duy nhất; DB chỉ giữ hash.
    const origin = new URL(context.request.url).origin;
    return json({ id, title, expires_at: expiresAt, max_files: maxFiles, url: `${origin}/portal#${token}` }, 201);
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
