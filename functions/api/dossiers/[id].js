import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { REF_TYPES, logEvent, normalizeFields, normalizeSlots, refreshDossier, slotProgress, validationError } from "../../_documents.js";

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
  const { tenantId } = auth;

  const rows = await sql`
    SELECT h.*, c.name AS customer_name FROM doc_dossiers h
    LEFT JOIN customers c ON c.id = h.customer_id
    WHERE h.id = ${id} AND h.tenant_id = ${tenantId}
  `;
  if (!rows.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
  const dossier = rows[0];

  if (method === "GET") {
    const [documents, links, events] = await Promise.all([
      sql`
        SELECT id, title, category, slot_key, file_name, mime_type, size_bytes, source, status, review_note,
               uploader_name, uploader_contact, created_at, reviewed_at
        FROM documents WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND deleted_at IS NULL
        ORDER BY created_at DESC
      `,
      sql`
        SELECT id, title, token_prefix, max_files, upload_count, expires_at, revoked_at, last_used_at, created_at
        FROM doc_request_links WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND NOT auto_approve
        ORDER BY created_at DESC
      `,
      sql`
        SELECT action, actor, detail, document_id, created_at FROM document_events
        WHERE tenant_id = ${tenantId} AND dossier_id = ${id} ORDER BY created_at DESC LIMIT 100
      `,
    ]);
    const slots = typeof dossier.slots === "string" ? JSON.parse(dossier.slots) : (dossier.slots || []);
    return json({ dossier: { ...dossier, slots: undefined }, slots: slotProgress(slots, documents), documents, links, events });
  }

  if (method === "PUT") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const name = body.name === undefined ? dossier.name : String(body.name).trim().slice(0, 200);
    if (!name) return validationError("name", "Tên hồ sơ là bắt buộc");
    const status = body.status === undefined ? dossier.status : String(body.status);
    if (!["open", "closed"].includes(status)) return validationError("status", "Trạng thái không hợp lệ");
    const refType = body.ref_type === undefined ? dossier.ref_type : (body.ref_type || null);
    if (refType && !REF_TYPES.includes(refType)) return validationError("ref_type", "Loại giao dịch không hợp lệ");
    const refId = body.ref_id === undefined ? dossier.ref_id : (String(body.ref_id || "").trim().slice(0, 100) || null);
    const description = body.description === undefined ? dossier.description : (String(body.description || "").trim().slice(0, 1000) || null);
    const customerId = body.customer_id === undefined ? dossier.customer_id : (body.customer_id || null);
    if (customerId && customerId !== dossier.customer_id) {
      const c = await sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
      if (!c.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
    }
    // Trường thông tin tuỳ chỉnh và danh sách giấy tờ của RIÊNG hồ sơ này (thêm / sửa / bỏ khi thiếu).
    let fields = typeof dossier.fields === "string" ? JSON.parse(dossier.fields) : (dossier.fields || []);
    if (body.fields !== undefined) {
      const result = normalizeFields(body.fields);
      if (result.error) return validationError("fields", result.error);
      fields = result.fields;
    }
    let newSlots = null;
    let removedSlotKeys = [];
    if (body.slots !== undefined) {
      const result = normalizeSlots(body.slots);
      if (result.error) return validationError("slots", result.error);
      newSlots = result.slots;
      const oldSlots = typeof dossier.slots === "string" ? JSON.parse(dossier.slots) : (dossier.slots || []);
      removedSlotKeys = oldSlots.map(s => s.key).filter(k => !newSlots.some(n => n.key === k));
    }
    const closedAt = status === "closed" ? (dossier.closed_at || new Date().toISOString()) : null;
    await sql.transaction([
      sql`
        UPDATE doc_dossiers SET name = ${name}, status = ${status}, ref_type = ${refType}, ref_id = ${refId},
          description = ${description}, customer_id = ${customerId}, closed_at = ${closedAt},
          fields = ${JSON.stringify(fields)}::jsonb, updated_at = now()
        WHERE id = ${id} AND tenant_id = ${tenantId}
      `,
      ...(newSlots ? [
        sql`UPDATE doc_dossiers SET slots = ${JSON.stringify(newSlots)}::jsonb WHERE id = ${id} AND tenant_id = ${tenantId}`,
        // Giấy tờ bị bỏ khỏi danh sách: file giữ nguyên nhưng thành "chưa phân loại".
        sql`UPDATE documents SET slot_key = NULL, updated_at = now() WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND slot_key = ANY(${removedSlotKeys})`,
      ] : []),
      // Đổi khách của hồ sơ thì tài liệu trong hồ sơ đi theo, để lọc theo khách luôn nhất quán.
      sql`
        UPDATE documents SET customer_id = ${customerId}, updated_at = now()
        WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND customer_id IS NOT DISTINCT FROM ${dossier.customer_id}
      `,
    ]);
    if (newSlots) await refreshDossier(sql, tenantId, id);   // cập nhật tiến độ theo danh sách mới
    await logEvent(sql, tenantId, { dossierId: id, action: status !== dossier.status ? `dossier_${status}` : "dossier_updated", actor: auth.userId,
      detail: newSlots ? { slots_edited: true } : body.fields !== undefined ? { fields_edited: true } : null });
    return json({ id, name, status });
  }

  if (method === "DELETE") {
    const used = await sql`SELECT COUNT(*)::int AS count FROM documents WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND deleted_at IS NULL`;
    if (used[0].count) return errorJson("Hồ sơ còn tài liệu, hãy chuyển hoặc xoá tài liệu trước (hoặc đóng hồ sơ)", 409, "DOSSIER_NOT_EMPTY");
    await sql.transaction([
      sql`UPDATE doc_request_links SET revoked_at = now() WHERE tenant_id = ${tenantId} AND dossier_id = ${id} AND revoked_at IS NULL`,
      sql`UPDATE documents SET dossier_id = NULL WHERE tenant_id = ${tenantId} AND dossier_id = ${id}`,
      sql`UPDATE doc_request_links SET dossier_id = NULL WHERE tenant_id = ${tenantId} AND dossier_id = ${id}`,
      sql`DELETE FROM doc_dossiers WHERE id = ${id} AND tenant_id = ${tenantId}`,
    ]);
    await logEvent(sql, tenantId, { action: "dossier_deleted", actor: auth.userId, detail: { code: dossier.code } });
    return json({ id, deleted: true });
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
