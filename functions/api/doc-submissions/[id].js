import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import {
  REF_TYPES, documentStorage, generateDossierCode, getTemplate, getTemplateFields, guessSlot, logEvent, refreshDossier, validationError,
} from "../../_documents.js";
import { s3DeleteObject } from "../../_s3.js";

const parse = v => (typeof v === "string" ? JSON.parse(v) : v || []);

// Xử lý 1 phiếu khách gửi: "accept" (đưa vào lưu trữ), "reject" (từ chối), "spam" (xoá hẳn file rác).
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.review");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  let body;
  try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const action = body.action;
  if (!["accept", "reject", "spam"].includes(action)) return validationError("action", "Thao tác không hợp lệ");
  if (action === "reject" && !String(body.note || "").trim()) return validationError("note", "Nhập lý do từ chối");

  const sql = getDb(context.env);
  const { tenantId, userId } = auth;
  const { id } = context.params;
  const found = await sql`SELECT * FROM doc_submissions WHERE id = ${id} AND tenant_id = ${tenantId} AND status <> 'processing'`;
  if (!found.length) return errorJson("Không tìm thấy phiếu gửi", 404, "SUBMISSION_NOT_FOUND");
  const submission = found[0];
  const files = await sql`SELECT id, file_name, category, status, object_key, dossier_id FROM documents WHERE tenant_id = ${tenantId} AND submission_id = ${id} AND deleted_at IS NULL`;

  if (action === "accept" && !["new", "rejected"].includes(submission.status)) return errorJson("Phiếu này đã được xử lý", 409, "SUBMISSION_HANDLED");
  if (action === "reject" && submission.status !== "new") return errorJson("Phiếu này đã được xử lý", 409, "SUBMISSION_HANDLED");
  if (action === "spam" && (submission.status === "spam" || files.some(f => f.status === "approved"))) {
    return errorJson("Phiếu đã có file được lưu trữ nên không xoá như spam được", 409, "SUBMISSION_HANDLED");
  }
  // Giữ chỗ nguyên tử: hai nhân viên bấm cùng lúc thì chỉ một người xử lý được (tránh tạo trùng khách / hồ sơ).
  const claimed = await sql`UPDATE doc_submissions SET status = 'processing' WHERE id = ${id} AND tenant_id = ${tenantId} AND status = ${submission.status} RETURNING id`;
  if (!claimed.length) return errorJson("Phiếu đang được người khác xử lý", 409, "SUBMISSION_HANDLED");
  const release = () => sql`UPDATE doc_submissions SET status = ${submission.status} WHERE id = ${id} AND tenant_id = ${tenantId}`;

  try {
    if (action === "reject") {
      const note = String(body.note).trim().slice(0, 500);
      await sql.transaction([
        sql`UPDATE documents SET status = 'rejected', review_note = ${note}, reviewed_by = ${userId}, reviewed_at = now(), updated_at = now()
            WHERE tenant_id = ${tenantId} AND submission_id = ${id} AND deleted_at IS NULL AND status = 'pending'`,
        sql`UPDATE doc_submissions SET status = 'rejected', review_note = ${note}, handled_by = ${userId}, handled_at = now() WHERE id = ${id} AND tenant_id = ${tenantId}`,
      ]);
      await logEvent(sql, tenantId, { action: "submission_rejected", actor: userId, detail: { code: submission.code, note } });
      return json({ id, status: "rejected" });
    }

    if (action === "spam") {
      const storage = documentStorage(context.env);
      if (storage.ready) for (const f of files) await s3DeleteObject(storage.cfg, f.object_key);
      await sql.transaction([
        sql`UPDATE documents SET deleted_at = now(), status = 'rejected', review_note = 'Spam' WHERE tenant_id = ${tenantId} AND submission_id = ${id} AND deleted_at IS NULL`,
        sql`UPDATE doc_submissions SET status = 'spam', handled_by = ${userId}, handled_at = now() WHERE id = ${id} AND tenant_id = ${tenantId}`,
      ]);
      await logEvent(sql, tenantId, { action: "submission_spam", actor: userId, detail: { code: submission.code, files: files.length } });
      return json({ id, status: "spam" });
    }

    // ── accept: đưa vào lưu trữ ──
    const wanted = Array.isArray(body.file_ids) ? new Set(body.file_ids.map(String)) : new Set(files.map(f => f.id));
    const keep = files.filter(f => wanted.has(f.id));
    if (!keep.length) { await release(); return validationError("file_ids", "Chọn ít nhất 1 file để lưu"); }

    let customerId = body.customer_id ? String(body.customer_id) : null;
    let dossier = null;
    if (body.dossier_id) {
      const rows = await sql`SELECT id, code, customer_id, slots FROM doc_dossiers WHERE id = ${String(body.dossier_id)} AND tenant_id = ${tenantId}`;
      if (!rows.length) { await release(); return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND"); }
      dossier = rows[0];
    }
    if (customerId) {
      const rows = await sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
      if (!rows.length) { await release(); return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND"); }
    } else if (body.new_customer === true) {
      customerId = crypto.randomUUID();
      const now = new Date().toISOString();
      await sql`INSERT INTO customers (id, tenant_id, name, phone, created_at, updated_at)
                VALUES (${customerId}, ${tenantId}, ${submission.sender_name}, ${submission.sender_phone}, ${now}, ${now})`;
    } else if (dossier) customerId = dossier.customer_id;

    const newName = String(body.new_dossier_name || "").trim().slice(0, 200);
    if (!dossier && newName) {
      const type = REF_TYPES.includes(body.new_dossier_type) ? body.new_dossier_type : "other";
      const slots = await getTemplate(sql, tenantId, type);
      const fields = await getTemplateFields(sql, tenantId, type);
      const dossierId = crypto.randomUUID();
      const code = generateDossierCode();
      await sql`
        INSERT INTO doc_dossiers (id, tenant_id, code, name, customer_id, ref_type, slots, required_total, fields, created_by)
        VALUES (${dossierId}, ${tenantId}, ${code}, ${newName}, ${customerId}, ${type === "other" ? null : type},
          ${JSON.stringify(slots)}::jsonb, ${slots.filter(s => s.required).length}, ${JSON.stringify(fields)}::jsonb, ${userId || null})
      `;
      dossier = { id: dossierId, code, customer_id: customerId, slots };
    }

    const slots = dossier ? parse(dossier.slots) : [];
    const dossierId = dossier?.id || null;
    await sql.transaction([
      ...keep.map(f => {
        const guess = guessSlot(f.file_name, slots);
        return sql`UPDATE documents SET status = 'approved', review_note = NULL, dossier_id = ${dossierId}, customer_id = ${customerId},
          slot_key = ${guess?.key || null}, reviewed_by = ${userId}, reviewed_at = now(), updated_at = now()
          WHERE id = ${f.id} AND tenant_id = ${tenantId}`;
      }),
      ...files.filter(f => !wanted.has(f.id)).map(f => sql`UPDATE documents SET status = 'rejected', review_note = 'Không lưu trữ',
        reviewed_by = ${userId}, reviewed_at = now(), updated_at = now() WHERE id = ${f.id} AND tenant_id = ${tenantId}`),
      sql`UPDATE doc_submissions SET status = 'filed', review_note = NULL, customer_id = ${customerId}, dossier_id = ${dossierId},
          handled_by = ${userId}, handled_at = now() WHERE id = ${id} AND tenant_id = ${tenantId}`,
    ]);
    await refreshDossier(sql, tenantId, dossierId);
    await logEvent(sql, tenantId, { dossierId, action: "submission_filed", actor: userId, detail: { code: submission.code, files: keep.length } });
    return json({ id, status: "filed", customer_id: customerId, dossier_id: dossierId, dossier_code: dossier?.code || null, stored: keep.length });
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
}
