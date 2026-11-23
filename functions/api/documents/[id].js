import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { CATEGORIES, logEvent, refreshDossier, validationError } from "../../_documents.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
  if (allowed instanceof Response) return allowed;
  const sql = getDb(context.env);
  const { id } = context.params;

  const rows = await sql`
    SELECT d.*, c.name AS customer_name, h.code AS dossier_code, h.name AS dossier_name
    FROM documents d
    LEFT JOIN customers c ON c.id = d.customer_id
    LEFT JOIN doc_dossiers h ON h.id = d.dossier_id
    WHERE d.id = ${id} AND d.tenant_id = ${auth.tenantId} AND d.deleted_at IS NULL
  `;
  if (!rows.length) return errorJson("Không tìm thấy tài liệu", 404, "DOCUMENT_NOT_FOUND");
  const doc = rows[0];

  if (method === "GET") {
    const events = await sql`
      SELECT action, actor, detail, created_at FROM document_events
      WHERE tenant_id = ${auth.tenantId} AND document_id = ${id} ORDER BY created_at DESC LIMIT 50
    `;
    const { object_key, ...safe } = doc;   // không lộ đường dẫn nội bộ của storage
    return json({ document: safe, events });
  }

  if (method === "PUT") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const title = body.title === undefined ? doc.title : String(body.title).trim().slice(0, 200);
    if (!title) return validationError("title", "Tiêu đề không được để trống");
    let category = body.category === undefined ? doc.category : String(body.category);
    if (!CATEGORIES.includes(category)) return validationError("category", "Loại tài liệu không hợp lệ");
    const dossierId = body.dossier_id === undefined ? doc.dossier_id : (body.dossier_id || null);
    let customerId = body.customer_id === undefined ? doc.customer_id : (body.customer_id || null);
    if (dossierId && dossierId !== doc.dossier_id) {
      const d = await sql`SELECT id, customer_id FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${auth.tenantId}`;
      if (!d.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
      if (body.customer_id === undefined) customerId = d[0].customer_id || customerId;
    }
    if (customerId && customerId !== doc.customer_id) {
      const c = await sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${auth.tenantId}`;
      if (!c.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
    }
    // Đổi hồ sơ thì ô giấy tờ cũ không còn nghĩa: phải chọn lại ô theo danh sách của hồ sơ mới.
    let slotKey = body.slot_key === undefined ? (dossierId === doc.dossier_id ? doc.slot_key : null) : (body.slot_key || null);
    if (slotKey) {
      const d = await sql`SELECT slots FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${auth.tenantId}`;
      const slots = d.length ? (typeof d[0].slots === "string" ? JSON.parse(d[0].slots) : d[0].slots) : [];
      const picked = slots.find(s => s.key === slotKey);
      if (!picked) return validationError("slot_key", "Loại giấy tờ không thuộc hồ sơ này");
      if (body.category === undefined && slotKey !== doc.slot_key) category = picked.category;
    }
    await sql`
      UPDATE documents SET title = ${title}, category = ${category}, dossier_id = ${dossierId}, slot_key = ${slotKey},
        customer_id = ${customerId}, updated_at = now()
      WHERE id = ${id} AND tenant_id = ${auth.tenantId}
    `;
    await refreshDossier(sql, auth.tenantId, dossierId);
    if (doc.dossier_id && doc.dossier_id !== dossierId) await refreshDossier(sql, auth.tenantId, doc.dossier_id);
    await logEvent(sql, auth.tenantId, { documentId: id, dossierId, action: "updated", actor: auth.userId,
      detail: { title, category, dossier_id: dossierId, customer_id: customerId } });
    return json({ id, title, category, slot_key: slotKey, dossier_id: dossierId, customer_id: customerId });
  }

  if (method === "DELETE") {
    // Xoá mềm: file vẫn nằm trong storage để đối soát; chỉ ẩn khỏi danh sách.
    await sql`UPDATE documents SET deleted_at = now(), updated_at = now() WHERE id = ${id} AND tenant_id = ${auth.tenantId}`;
    await refreshDossier(sql, auth.tenantId, doc.dossier_id);
    await logEvent(sql, auth.tenantId, { documentId: id, dossierId: doc.dossier_id, action: "deleted", actor: auth.userId, detail: { file_name: doc.file_name } });
    return json({ id, deleted: true });
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
