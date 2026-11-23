import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { CATEGORIES, generateLinkToken, logEvent, validationError } from "../../_documents.js";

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
        AND NOT l.auto_approve
      ORDER BY l.created_at DESC LIMIT 200
    `;
    return json({ items });
  }

  if (method === "POST") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const dossierId = body.dossier_id ? String(body.dossier_id) : null;
    let customerId = body.customer_id ? String(body.customer_id) : null;
    // Link "tải lên từ điện thoại" do nhân viên tạo: file vào thẳng trạng thái đã duyệt, hết hạn rất nhanh.
    const autoApprove = body.auto_approve === true;
    if (!autoApprove && !dossierId && !customerId) return validationError("dossier_id", "Chọn hồ sơ hoặc khách hàng để file khách gửi được phân loại");
    let title = String(body.title || "").trim().slice(0, 200);
    let slotKey = body.slot_key ? String(body.slot_key) : null;
    let category = body.category ? String(body.category) : null;
    if (category && !CATEGORIES.includes(category)) return validationError("category", "Loại tài liệu không hợp lệ");
    if (slotKey && !dossierId) return validationError("slot_key", "Chọn hồ sơ trước khi chọn loại giấy tờ");
    if (dossierId) {
      const rows = await sql`SELECT id, name, customer_id, slots FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${tenantId}`;
      if (!rows.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
      customerId = customerId || rows[0].customer_id;
      title = title || `Bổ sung hồ sơ: ${rows[0].name}`;
      if (slotKey) {
        const defs = typeof rows[0].slots === "string" ? JSON.parse(rows[0].slots) : rows[0].slots;
        const slot = defs.find(s => s.key === slotKey);
        if (!slot) return validationError("slot_key", "Loại giấy tờ không thuộc hồ sơ này");
        category = slot.category;
      }
    }
    if (customerId) {
      const rows = await sql`SELECT id, name FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
      if (!rows.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
      title = title || `Gửi tài liệu cho ${rows[0].name}`;
    }
    if (autoApprove) title = title || "Tải lên từ điện thoại";
    const days = Math.min(90, Math.max(1, Math.floor(Number(body.expires_in_days) || 14)));
    const minutes = Math.min(240, Math.max(5, Math.floor(Number(body.expires_in_minutes) || 30)));
    const maxFiles = Math.min(200, Math.max(1, Math.floor(Number(body.max_files) || (autoApprove ? 30 : 20))));
    const instructions = body.instructions ? String(body.instructions).trim().slice(0, 1000) : null;
    const expiresAt = new Date(Date.now() + (autoApprove ? minutes * 60000 : days * 86400000)).toISOString();

    const { token, hash, prefix } = await generateLinkToken();
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO doc_request_links (id, tenant_id, token_hash, token_prefix, dossier_id, customer_id, title,
        instructions, max_files, expires_at, created_by, auto_approve, slot_key, category)
      VALUES (${id}, ${tenantId}, ${hash}, ${prefix}, ${dossierId}, ${customerId}, ${title},
        ${instructions}, ${maxFiles}, ${expiresAt}, ${userId || null}, ${autoApprove}, ${slotKey}, ${category})
    `;
    await logEvent(sql, tenantId, { dossierId, linkId: id, action: "link_created", actor: userId, detail: { expires_at: expiresAt, max_files: maxFiles, phone_upload: autoApprove } });
    // Token thật chỉ trả về 1 lần duy nhất; DB chỉ giữ hash.
    const origin = new URL(context.request.url).origin;
    return json({ id, title, expires_at: expiresAt, max_files: maxFiles, url: `${origin}/portal#${token}` }, 201);
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
