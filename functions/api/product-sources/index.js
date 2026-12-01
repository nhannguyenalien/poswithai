// POST /api/product-sources — gắn chứng từ nguồn gốc cho một hay nhiều sản phẩm.
// multipart: product_ids (JSON), file* , dossier_id (hồ sơ có sẵn) hoặc name / supplier / number / date (hồ sơ mới).
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import {
  CATEGORIES, documentStorage, generateDossierCode, inspectUpload, logEvent, normalizeFields,
  refreshDossier, storageNotConfigured, storeDocument,
} from "../../_documents.js";
import { appendCodes } from "../../_product-sources.js";

export const MAX_PRODUCTS = 200;
const MAX_FILES = 10;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
// Thông báo phải đọc được ngay trên hộp tải file.
const invalid = message => errorJson(message, 422, "VALIDATION_ERROR");

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  for (const permission of ["products.read", "documents.write"]) {
    const allowed = await requirePermission(context, auth, permission);
    if (allowed instanceof Response) return allowed;
  }
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
  return attach(context, auth);
}

async function attach({ request, env }, { tenantId, userId }) {
  let form;
  try { form = await request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  const text = (key, max) => String(form.get(key) || "").trim().slice(0, max);

  let ids;
  try { ids = [...new Set(JSON.parse(form.get("product_ids")))]; } catch { ids = null; }
  if (!ids?.length || ids.length > MAX_PRODUCTS || ids.some(id => typeof id !== "string")) {
    return invalid(`Chọn từ 1 đến ${MAX_PRODUCTS} sản phẩm`);
  }
  const category = text("category", 30) || "invoice";
  if (!CATEGORIES.includes(category)) return invalid("Loại chứng từ không hợp lệ");
  const date = text("date", 10);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return invalid("Ngày không hợp lệ");

  const sql = getDb(env);
  const products = await sql`SELECT id, sku FROM products WHERE tenant_id = ${tenantId} AND id = ANY(${ids}::text[])`;
  if (products.length !== ids.length) return errorJson("Có sản phẩm không tồn tại hoặc không thuộc cửa hàng", 422, "PRODUCT_NOT_FOUND");
  // Giữ đúng thứ tự người dùng chọn.
  const codes = ids.map(id => products.find(p => p.id === id).sku).filter(Boolean);
  if (!codes.length) return invalid("Sản phẩm đã chọn chưa có mã");

  // Kiểm tra hết file trước khi tạo hay sửa bất cứ thứ gì.
  const files = form.getAll("file").filter(f => f instanceof File);
  if (files.length > MAX_FILES) return invalid(`Mỗi lần tối đa ${MAX_FILES} file`);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) return invalid(`Tổng dung lượng tối đa ${MAX_TOTAL_BYTES / 1024 / 1024} MB mỗi lần`);
  for (const file of files) {
    const checked = inspectUpload(file.name, await file.arrayBuffer());
    if (!checked.ok) return errorJson(`${file.name}: ${checked.message}`, checked.status, checked.code);
  }
  if (files.length && !documentStorage(env).ready) return storageNotConfigured();

  const existingId = text("dossier_id", 100);
  let dossier;
  if (existingId) {
    [dossier] = await sql`SELECT id, code, name, fields FROM doc_dossiers WHERE id = ${existingId} AND tenant_id = ${tenantId}`;
    if (!dossier) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
    // Báo sớm nếu hồ sơ không còn chỗ ghi mã, trước khi tải file lên.
    const check = normalizeFields(appendCodes(parse(dossier.fields), codes).fields);
    if (check.error) return invalid(check.error);
  } else {
    if (!files.length) return invalid("Chọn ít nhất 1 file chứng từ");
    dossier = await createDossier(sql, tenantId, userId, {
      supplier: text("supplier", 200), number: text("number", 100), date, name: text("name", 200), codes,
    });
    if (dossier.error) return dossier.error;
  }

  const uploaded = [];
  const failed = [];
  for (const file of files) {
    let result;
    try {
      result = await storeDocument(sql, env, tenantId, file, {
        dossierId: dossier.id, category, source: "internal", status: "approved", uploadedBy: userId, title: "",
      });
    } catch (error) {
      console.error(JSON.stringify({ event: "product_source_upload_failed", message: error?.message }));
      failed.push({ file_name: file.name, message: "Không lưu được file" });
      continue;
    }
    if (result.error) {
      failed.push({ file_name: file.name, message: (await result.error.json()).message });
      continue;
    }
    uploaded.push({ id: result.id, file_name: result.fileName });
    await logEvent(sql, tenantId, { documentId: result.id, dossierId: dossier.id, action: "uploaded", actor: userId, detail: { file_name: result.fileName } });
  }

  // Không file nào lên được thì không gắn mã (hồ sơ mới thì bỏ luôn), để người dùng thử lại từ đầu.
  if (files.length && !uploaded.length) {
    if (!existingId) await sql`DELETE FROM doc_dossiers WHERE id = ${dossier.id} AND tenant_id = ${tenantId}`;
    return errorJson(`Không tải được file lên: ${failed[0].message}`, 502, "DOCUMENT_UPLOAD_FAILED");
  }
  if (existingId && !await linkCodes(sql, tenantId, dossier.id, codes)) {
    return errorJson("Hồ sơ vừa được người khác sửa, hãy bấm Lưu lại", 409, "DOSSIER_CHANGED");
  }
  await refreshDossier(sql, tenantId, dossier.id);
  await logEvent(sql, tenantId, { dossierId: dossier.id, action: "products_linked", actor: userId, detail: { codes } });
  return json({ dossier: { id: dossier.id, code: dossier.code, name: dossier.name }, codes, uploaded, failed }, 201);
}

const parse = fields => (typeof fields === "string" ? JSON.parse(fields) : (fields || []));

async function createDossier(sql, tenantId, userId, { name, supplier, number, date, codes }) {
  const details = [
    { label: "Nhà sản xuất", type: "text", value: supplier },
    { label: "Số hóa đơn", type: "text", value: number },
    { label: "Ngày hóa đơn", type: "date", value: date },
  ].filter(f => f.value);
  const { fields, error } = normalizeFields(appendCodes(details, codes).fields);
  if (error) return { error: invalid(error) };
  const title = name || ["Chứng từ nguồn gốc", supplier, number && `số ${number}`, !supplier && !number && codes[0]].filter(Boolean).join(" – ");
  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateDossierCode();
    try {
      await sql`
        INSERT INTO doc_dossiers (id, tenant_id, code, name, ref_type, slots, required_total, fields, created_by)
        VALUES (${id}, ${tenantId}, ${code}, ${title.slice(0, 200)}, 'other', '[]'::jsonb, 0, ${JSON.stringify(fields)}::jsonb, ${userId || null})
      `;
      await logEvent(sql, tenantId, { dossierId: id, action: "dossier_created", actor: userId, detail: { code, name: title } });
      return { id, code, name: title.slice(0, 200) };
    } catch (error) {
      if (!/duplicate key/i.test(error?.message || "")) throw error;
    }
  }
  return { error: errorJson("Không tạo được mã hồ sơ, thử lại", 503, "DOSSIER_CODE_CONFLICT") };
}

// Chỉ ghi khi danh sách trường chưa bị ai đổi từ lúc đọc, để hai người gắn cùng lúc không mất mã của nhau.
async function linkCodes(sql, tenantId, dossierId, codes) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [row] = await sql`SELECT fields FROM doc_dossiers WHERE id = ${dossierId} AND tenant_id = ${tenantId}`;
    if (!row) return false;
    const current = parse(row.fields);
    const { fields, added } = appendCodes(current, codes);
    if (!added.length) return true;
    const normalized = normalizeFields(fields);
    if (normalized.error) return false;
    const saved = await sql`
      UPDATE doc_dossiers SET fields = ${JSON.stringify(normalized.fields)}::jsonb, updated_at = now()
      WHERE id = ${dossierId} AND tenant_id = ${tenantId} AND fields = ${JSON.stringify(current)}::jsonb
      RETURNING id
    `;
    if (saved.length) return true;
  }
  return false;
}
