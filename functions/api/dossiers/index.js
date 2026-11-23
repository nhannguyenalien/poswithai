import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { REF_TYPES, generateDossierCode, getTemplate, getTemplateFields, logEvent, pageParams, validationError } from "../../_documents.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const method = context.request.method;
  const allowed = await requirePermission(context, auth, method === "GET" ? "documents.read" : "documents.write");
  if (allowed instanceof Response) return allowed;
  if (method === "GET") return listDossiers(context, auth);
  if (method === "POST") return createDossier(context, auth);
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}

async function listDossiers({ request, env }, { tenantId }) {
  const sql = getDb(env);
  const url = new URL(request.url);
  const { limit, page, offset } = pageParams(url);
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
  const customerId = url.searchParams.get("customer_id") || "";
  const status = url.searchParams.get("status") || "";
  const refType = url.searchParams.get("ref_type") || "";
  const refId = url.searchParams.get("ref_id") || "";
  const view = url.searchParams.get("view") || "";   // missing | pending | complete
  const [items, totals] = await Promise.all([
    sql`
      SELECT h.id, h.code, h.name, h.status, h.ref_type, h.ref_id, h.ref_label, h.customer_id, c.name AS customer_name,
             h.created_at, h.updated_at, h.document_count, h.pending_count, h.required_total, h.required_done
      FROM doc_dossiers h LEFT JOIN customers c ON c.id = h.customer_id
      WHERE h.tenant_id = ${tenantId}
        AND (${q} = '' OR h.name ILIKE ${like} OR h.code ILIKE ${like} OR h.ref_label ILIKE ${like} OR h.ref_id ILIKE ${like}
             OR c.name ILIKE ${like} OR c.phone ILIKE ${like} OR h.fields::text ILIKE ${like})
        AND (${customerId} = '' OR h.customer_id = ${customerId})
        AND (${status} = '' OR h.status = ${status})
        AND (${refType} = '' OR h.ref_type = ${refType})
        AND (${refId} = '' OR h.ref_id = ${refId})
        AND (${view} = ''
             OR (${view} = 'missing' AND h.status = 'open' AND h.required_done < h.required_total)
             OR (${view} = 'pending' AND h.pending_count > 0)
             OR (${view} = 'complete' AND h.required_total > 0 AND h.required_done >= h.required_total))
      ORDER BY (h.pending_count > 0) DESC, h.updated_at DESC, h.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
    sql`
      SELECT COUNT(*)::int AS count
      FROM doc_dossiers h LEFT JOIN customers c ON c.id = h.customer_id
      WHERE h.tenant_id = ${tenantId}
        AND (${q} = '' OR h.name ILIKE ${like} OR h.code ILIKE ${like} OR h.ref_label ILIKE ${like} OR h.ref_id ILIKE ${like}
             OR c.name ILIKE ${like} OR c.phone ILIKE ${like} OR h.fields::text ILIKE ${like})
        AND (${customerId} = '' OR h.customer_id = ${customerId})
        AND (${status} = '' OR h.status = ${status})
        AND (${refType} = '' OR h.ref_type = ${refType})
        AND (${refId} = '' OR h.ref_id = ${refId})
        AND (${view} = ''
             OR (${view} = 'missing' AND h.status = 'open' AND h.required_done < h.required_total)
             OR (${view} = 'pending' AND h.pending_count > 0)
             OR (${view} = 'complete' AND h.required_total > 0 AND h.required_done >= h.required_total))
    `,
  ]);
  return json({ items, total: totals[0].count, page, limit });
}

async function createDossier({ request, env }, { tenantId, userId }) {
  const sql = getDb(env);
  let body;
  try { body = await request.json(); } catch { return errorJson("JSON không hợp lệ", 400, "INVALID_JSON"); }
  const name = String(body.name || "").trim().slice(0, 200);
  if (!name) return validationError("name", "Tên hồ sơ là bắt buộc");
  const refType = body.ref_type ? String(body.ref_type) : null;
  if (refType && !REF_TYPES.includes(refType)) return validationError("ref_type", "Loại giao dịch không hợp lệ");
  const refId = body.ref_id ? String(body.ref_id).trim().slice(0, 100) : null;
  const customerId = body.customer_id ? String(body.customer_id) : null;
  if (customerId) {
    const rows = await sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId}`;
    if (!rows.length) return errorJson("Không tìm thấy khách hàng", 404, "CUSTOMER_NOT_FOUND");
  }
  const description = body.description ? String(body.description).trim().slice(0, 1000) : null;

  const slots = await getTemplate(sql, tenantId, refType || "other");
  const fields = await getTemplateFields(sql, tenantId, refType || "other");
  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateDossierCode();
    try {
      await sql`
        INSERT INTO doc_dossiers (id, tenant_id, code, name, customer_id, ref_type, ref_id, ref_label, description, slots, required_total, fields, created_by)
        VALUES (${id}, ${tenantId}, ${code}, ${name}, ${customerId}, ${refType}, ${refId}, ${refId}, ${description},
          ${JSON.stringify(slots)}::jsonb, ${slots.filter(s => s.required).length}, ${JSON.stringify(fields)}::jsonb, ${userId || null})
      `;
      await logEvent(sql, tenantId, { dossierId: id, action: "dossier_created", actor: userId, detail: { code, name } });
      return json({ id, code, name }, 201);
    } catch (error) {
      if (/doc_dossiers_one_per_ref/.test(error?.message || "")) {
        return errorJson("Giao dịch này đã có hồ sơ", 409, "DOSSIER_EXISTS");
      }
      if (!/doc_dossiers_tenant_id_code_key|duplicate key/i.test(error?.message || "")) throw error;
    }
  }
  return errorJson("Không tạo được mã hồ sơ, thử lại", 503, "DOSSIER_CODE_CONFLICT");
}
