import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { FORM_TYPES, allocateFormNumber, logEvent, pageParams, validationError } from "../../_documents.js";

const MAX_LINES = 40;

/** Làm sạch dữ liệu phiếu do client gửi: chỉ giữ kiểu dữ liệu mong đợi, giới hạn độ dài. */
export function cleanFormData(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const text = (v, max = 300) => String(v ?? "").slice(0, max);
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const party = o => ({ name: text(o?.name, 200), address: text(o?.address, 300), tax_code: text(o?.tax_code, 30) });
  const lines = (Array.isArray(input.lines) ? input.lines : []).slice(0, MAX_LINES).map(l => ({
    name: text(l?.name, 200), purity: text(l?.purity, 20), unit: text(l?.unit, 20), qty: num(l?.qty), stone: text(l?.stone, 50),
    fee: num(l?.fee), total_fee: num(l?.total_fee), weight: num(l?.weight),
  }));
  return {
    issuer: party(input.issuer), party: party(input.party), lines,
    content: text(input.content), reason: text(input.reason), warehouse: text(input.warehouse, 400),
    amount: num(input.amount), original_docs: text(input.original_docs, 200), note: text(input.note, 500),
    order_ref: input.order_ref ? { number: text(input.order_ref.number, 60), date: text(input.order_ref.date, 30) } : null,
    attach: { series: text(input.attach?.series, 30), no: text(input.attach?.no, 30), date: text(input.attach?.date, 30) },
  };
}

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
    const formType = url.searchParams.get("form_type") || "";
    const status = url.searchParams.get("status") || "";
    const q = (url.searchParams.get("q") || "").trim();
    const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
    const { limit, page, offset } = pageParams(url);
    // Dùng chung cho tab "Phiếu gia công" (mọi hồ sơ) và thẻ phiếu trong 1 hồ sơ (dossier_id).
    const [items, totals] = await Promise.all([
      sql`
        SELECT f.id, f.dossier_id, f.form_type, f.number, to_char(f.form_date, 'YYYY-MM-DD') AS form_date, f.status, f.document_id, f.signed_document_id,
               f.signature_detected, f.sent_at, f.signed_at, f.created_at, d.status AS signed_status, d.review_note AS signed_note,
               h.code AS dossier_code, h.ref_label, c.name AS customer_name
        FROM doc_forms f
        JOIN doc_dossiers h ON h.id = f.dossier_id
        LEFT JOIN customers c ON c.id = h.customer_id
        LEFT JOIN documents d ON d.id = f.signed_document_id AND d.deleted_at IS NULL
        WHERE f.tenant_id = ${tenantId}
          AND (${dossierId} = '' OR f.dossier_id = ${dossierId})
          AND (${formType} = '' OR f.form_type = ${formType})
          AND (${status} = '' OR f.status = ${status})
          AND (${q} = '' OR f.number ILIKE ${like} OR c.name ILIKE ${like} OR h.code ILIKE ${like} OR h.ref_label ILIKE ${like})
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql`
        SELECT COUNT(*)::int AS count
        FROM doc_forms f
        JOIN doc_dossiers h ON h.id = f.dossier_id
        LEFT JOIN customers c ON c.id = h.customer_id
        WHERE f.tenant_id = ${tenantId}
          AND (${dossierId} = '' OR f.dossier_id = ${dossierId})
          AND (${formType} = '' OR f.form_type = ${formType})
          AND (${status} = '' OR f.status = ${status})
          AND (${q} = '' OR f.number ILIKE ${like} OR c.name ILIKE ${like} OR h.code ILIKE ${like} OR h.ref_label ILIKE ${like})
      `,
    ]);
    const waiting = await sql`
      SELECT COUNT(*)::int AS count FROM doc_forms f JOIN documents d ON d.id = f.signed_document_id AND d.deleted_at IS NULL
      WHERE f.tenant_id = ${tenantId} AND f.status = 'sent' AND d.status = 'pending'
    `;
    return json({ items, total: totals[0].count, waiting_review: waiting[0].count, page, limit });
  }

  if (method === "POST") {
    let body;
    try { body = await context.request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
    const formType = String(body.form_type || "");
    if (!FORM_TYPES[formType]) return validationError("form_type", "Loại phiếu không hợp lệ");
    const data = cleanFormData(body.data);
    if (!data) return validationError("data", "Nội dung phiếu không hợp lệ");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.form_date || "") ? body.form_date : new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const dossiers = await sql`SELECT id FROM doc_dossiers WHERE id = ${body.dossier_id} AND tenant_id = ${tenantId}`;
    if (!dossiers.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");

    const typed = String(body.number || "").trim().slice(0, 60);
    const number = typed || await allocateFormNumber(sql, tenantId, formType, date);
    const id = crypto.randomUUID();
    try {
      await sql`
        INSERT INTO doc_forms (id, tenant_id, dossier_id, form_type, number, form_date, data, created_by)
        VALUES (${id}, ${tenantId}, ${body.dossier_id}, ${formType}, ${number}, ${date}, ${JSON.stringify(data)}::jsonb, ${userId || null})
      `;
    } catch (error) {
      if (/doc_forms_tenant_id_form_type_number_key|duplicate key/i.test(error?.message || "")) {
        return errorJson(`Số phiếu ${number} đã tồn tại`, 409, "FORM_NUMBER_EXISTS");
      }
      throw error;
    }
    await logEvent(sql, tenantId, { dossierId: body.dossier_id, action: "form_created", actor: userId, detail: { type: formType, number } });
    return json({ id, number }, 201);
  }
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}
