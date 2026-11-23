import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { CATEGORIES, storeDocument, logEvent, pageParams, refreshDossier, validationError } from "../../_documents.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
  if (allowed instanceof Response) return allowed;
  if (method === "GET") return listDocuments(context, auth);
  if (method === "POST") return uploadDocument(context, auth);
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}

async function listDocuments({ request, env }, { tenantId }) {
  const sql = getDb(env);
  const url = new URL(request.url);
  const { limit, page, offset } = pageParams(url);
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const customerId = url.searchParams.get("customer_id") || "";
  const dossierId = url.searchParams.get("dossier_id") || "";
  const category = url.searchParams.get("category") || "";
  const status = url.searchParams.get("status") || "";
  const unfiled = url.searchParams.get("unfiled") === "1";
  const [items, totals, pending] = await Promise.all([
    sql`
      SELECT d.id, d.title, d.category, d.slot_key, d.file_name, d.mime_type, d.size_bytes, d.sha256, d.source, d.status,
             d.review_note, d.uploader_name, d.uploader_contact, d.created_at, d.reviewed_at,
             d.customer_id, c.name AS customer_name, d.dossier_id, h.code AS dossier_code, h.name AS dossier_name
      FROM documents d
      LEFT JOIN customers c ON c.id = d.customer_id
      LEFT JOIN doc_dossiers h ON h.id = d.dossier_id
      WHERE d.tenant_id = ${tenantId} AND d.deleted_at IS NULL
        AND (${q} = '' OR d.title ILIKE ${like} OR d.file_name ILIKE ${like})
        AND (${customerId} = '' OR d.customer_id = ${customerId})
        AND (${dossierId} = '' OR d.dossier_id = ${dossierId})
        AND (${category} = '' OR d.category = ${category})
        AND (${status} = '' OR d.status = ${status})
        AND (${unfiled} = false OR d.dossier_id IS NULL)
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
    sql`
      SELECT COUNT(*)::int AS count FROM documents d
      WHERE d.tenant_id = ${tenantId} AND d.deleted_at IS NULL
        AND (${q} = '' OR d.title ILIKE ${like} OR d.file_name ILIKE ${like})
        AND (${customerId} = '' OR d.customer_id = ${customerId})
        AND (${dossierId} = '' OR d.dossier_id = ${dossierId})
        AND (${category} = '' OR d.category = ${category})
        AND (${status} = '' OR d.status = ${status})
        AND (${unfiled} = false OR d.dossier_id IS NULL)
    `,
    sql`SELECT COUNT(*)::int AS count FROM documents WHERE tenant_id = ${tenantId} AND deleted_at IS NULL AND status = 'pending'`,
  ]);
  return json({ items, total: totals[0].count, pending_review: pending[0].count, page, limit });
}

async function uploadDocument({ request, env }, { tenantId, userId }) {
  const sql = getDb(env);
  let form;
  try { form = await request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  const files = form.getAll("file").filter(f => f instanceof File);
  if (!files.length) return validationError("file", "Chọn ít nhất 1 file");
  if (files.length > 20) return validationError("file", "Tối đa 20 file mỗi lần tải lên");

  let category = String(form.get("category") || "other");
  if (!CATEGORIES.includes(category)) return validationError("category", "Loại tài liệu không hợp lệ");
  const slotKey = String(form.get("slot_key") || "") || null;
  const dossierId = String(form.get("dossier_id") || "") || null;
  let customerId = String(form.get("customer_id") || "") || null;
  const title = String(form.get("title") || "").trim().slice(0, 200);

  if (dossierId) {
    const rows = await sql`SELECT id, customer_id, slots FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${tenantId}`;
    if (!rows.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
    if (slotKey) {
      const slots = typeof rows[0].slots === "string" ? JSON.parse(rows[0].slots) : rows[0].slots;
      const slot = slots.find(s => s.key === slotKey);
      if (!slot) return validationError("slot_key", "Loại giấy tờ không thuộc hồ sơ này");
      category = slot.category;
    }
    customerId = customerId || rows[0].customer_id;   // tài liệu thừa hưởng khách hàng của hồ sơ
  }
  if (slotKey && !dossierId) return validationError("slot_key", "Chọn hồ sơ trước khi chọn loại giấy tờ");
  if (customerId) {
    const rows = await sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
    if (!rows.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
  }

  const created = [];
  const failed = [];
  for (const file of files) {
    const result = await storeDocument(sql, env, tenantId, file, {
      dossierId, customerId, category, slotKey, source: "internal", status: "approved", uploadedBy: userId,
      title: files.length === 1 ? title : "",
    });
    if (result.error) {
      if (result.error.status === 503) return result.error;
      const body = await result.error.json();
      failed.push({ file_name: file.name, code: body.code, message: body.message });
      continue;
    }
    created.push({ id: result.id, file_name: result.fileName, size_bytes: result.size, sha256: result.sha256 });
    await logEvent(sql, tenantId, { documentId: result.id, dossierId, action: "uploaded", actor: userId, detail: { file_name: result.fileName } });
  }
  await refreshDossier(sql, tenantId, dossierId);
  return json({ created, failed }, created.length ? 201 : 422);
}
