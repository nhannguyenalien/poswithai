// functions/_documents.js — logic dùng chung cho Kho văn bản (nội bộ + cổng khách gửi file).
import { errorJson, json } from "./_db.js";
import { sha256Hex } from "./_auth.js";
import { s3PutObject, s3GetObject, s3DeleteObject } from "./_s3.js";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const CATEGORIES = ["invoice", "contract", "id_document", "quotation", "receipt", "form", "other"];
export const REF_TYPES = ["order", "gold_invoice", "gold_order", "legacy_invoice", "contract", "other"];

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const startsWith = (bytes, sig) => sig.every((v, i) => bytes[i] === v);

// Quyết định loại file theo đuôi + chữ ký nội dung. MIME do client gửi KHÔNG được tin.
const TYPES = {
  pdf:  { mime: "application/pdf", check: b => startsWith(b, [0x25, 0x50, 0x44, 0x46]) },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", check: b => startsWith(b, ZIP) },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", check: b => startsWith(b, ZIP) },
  doc:  { mime: "application/msword", check: b => startsWith(b, OLE) },
  xls:  { mime: "application/vnd.ms-excel", check: b => startsWith(b, OLE) },
  jpg:  { mime: "image/jpeg", check: b => startsWith(b, [0xff, 0xd8, 0xff]) },
  png:  { mime: "image/png", check: b => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  webp: {
    mime: "image/webp",
    check: b => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
  },
};
TYPES.jpeg = TYPES.jpg;
export const ALLOWED_EXTENSIONS = ["pdf", "doc", "docx", "xls", "xlsx", "jpg", "jpeg", "png", "webp"];

export function cleanFileName(name) {
  const base = String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim();
  return (base || "tai-lieu").slice(-150);
}

/** @returns {{ ok: true, ext: string, mime: string, fileName: string } | { ok: false, code: string, message: string, status: number }} */
export function inspectUpload(fileName, bytes) {
  const name = cleanFileName(fileName);
  const ext = (name.includes(".") ? name.split(".").pop() : "").toLowerCase();
  const type = TYPES[ext];
  if (!type) {
    return { ok: false, status: 415, code: "UNSUPPORTED_FILE_TYPE", message: "Chỉ hỗ trợ PDF, Word, Excel và ảnh (JPG, PNG, WebP)" };
  }
  if (!bytes.byteLength) return { ok: false, status: 422, code: "EMPTY_FILE", message: "File rỗng" };
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, status: 413, code: "FILE_TOO_LARGE", message: `File vượt quá ${MAX_FILE_BYTES / 1024 / 1024} MB` };
  }
  if (!type.check(new Uint8Array(bytes.slice ? bytes.slice(0, 16) : bytes))) {
    return { ok: false, status: 415, code: "INVALID_FILE_CONTENT", message: "Nội dung file không khớp với đuôi file" };
  }
  return { ok: true, ext: ext === "jpeg" ? "jpg" : ext, mime: type.mime, fileName: name };
}

export function documentStorage(env) {
  const cfg = {
    bucket: env.DOCUMENTS_BUCKET,
    region: env.DOCUMENTS_REGION || env.S3_REGION,
    accessKeyId: env.DOCUMENTS_ACCESS_KEY_ID || env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.DOCUMENTS_SECRET_ACCESS_KEY || env.S3_SECRET_ACCESS_KEY,
    endpoint: env.DOCUMENTS_ENDPOINT || env.S3_ENDPOINT,
  };
  return { cfg, ready: !!(cfg.bucket && cfg.region && cfg.accessKeyId && cfg.secretAccessKey) };
}

export function storageNotConfigured() {
  return errorJson("Kho lưu trữ văn bản chưa được cấu hình", 503, "DOCUMENT_STORAGE_NOT_CONFIGURED", {
    required: ["DOCUMENTS_BUCKET", "DOCUMENTS_REGION", "DOCUMENTS_ACCESS_KEY_ID", "DOCUMENTS_SECRET_ACCESS_KEY"],
  });
}

export async function digestHex(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Kiểm tra + đẩy file lên storage + ghi 1 dòng `documents`.
 * Nếu ghi DB lỗi thì cố gắng xoá object vừa đẩy để không để file mồ côi.
 */
export async function storeDocument(sql, env, tenantId, file, meta) {
  const bytes = await file.arrayBuffer();
  const checked = inspectUpload(file.name, bytes);
  if (!checked.ok) return { error: errorJson(checked.message, checked.status, checked.code) };
  const storage = documentStorage(env);
  if (!storage.ready) return { error: storageNotConfigured() };

  const id = crypto.randomUUID();
  const sha256 = await digestHex(bytes);
  const year = new Date().getUTCFullYear();
  const objectKey = `documents/${tenantId}/${year}/${id}.${checked.ext}`;
  const put = await s3PutObject(storage.cfg, objectKey, bytes, checked.mime);
  if (!put.ok) return { error: errorJson("Không thể lưu file lên kho", 502, "DOCUMENT_UPLOAD_FAILED", { storage_status: put.status }) };

  try {
    await sql`
      INSERT INTO documents (id, tenant_id, dossier_id, customer_id, title, category, file_name, mime_type,
        size_bytes, sha256, object_key, source, status, uploaded_by, uploader_name, uploader_contact, link_id, slot_key, submission_id)
      VALUES (${id}, ${tenantId}, ${meta.dossierId || null}, ${meta.customerId || null},
        ${meta.title || checked.fileName}, ${meta.category || "other"}, ${checked.fileName}, ${checked.mime},
        ${bytes.byteLength}, ${sha256}, ${objectKey}, ${meta.source}, ${meta.status},
        ${meta.uploadedBy || null}, ${meta.uploaderName || null}, ${meta.uploaderContact || null}, ${meta.linkId || null}, ${meta.slotKey || null}, ${meta.submissionId || null})
    `;
  } catch (error) {
    await s3DeleteObject(storage.cfg, objectKey).catch(() => {});
    throw error;
  }
  return { id, sha256, size: bytes.byteLength, mime: checked.mime, fileName: checked.fileName };
}

export async function logEvent(sql, tenantId, event) {
  try {
    await sql`
      INSERT INTO document_events (id, tenant_id, document_id, dossier_id, link_id, action, actor, detail)
      VALUES (${crypto.randomUUID()}, ${tenantId}, ${event.documentId || null}, ${event.dossierId || null},
        ${event.linkId || null}, ${event.action}, ${event.actor || null},
        ${event.detail ? JSON.stringify(event.detail) : null}::jsonb)
    `;
  } catch (error) {
    // Nhật ký không được làm hỏng thao tác chính.
    console.error(JSON.stringify({ event: "document_event_failed", action: event.action, message: error?.message }));
  }
}

/** Stream file từ storage về client; bucket vẫn private. */
export async function streamDocument(env, doc, { inline = false } = {}) {
  const storage = documentStorage(env);
  if (!storage.ready) return storageNotConfigured();
  const res = await s3GetObject(storage.cfg, doc.object_key);
  if (!res.ok) return errorJson("Không đọc được file từ kho lưu trữ", 502, "DOCUMENT_READ_FAILED", { storage_status: res.status });
  const encoded = encodeURIComponent(doc.file_name).replace(/['()]/g, escape);
  return new Response(res.body, {
    headers: {
      "Content-Type": doc.mime_type,
      "Content-Length": String(doc.size_bytes),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function generateLinkToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = `dl_${Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("")}`;
  return { token, hash: await sha256Hex(token), prefix: `${token.slice(0, 9)}…` };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function generateDossierCode(now = new Date()) {
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return `HS-${ymd}-${rand}`;
}

export function pageParams(url) {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 25));
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  return { limit, page, offset: (page - 1) * limit };
}

export function validationError(field, message) {
  return errorJson("Dữ liệu không hợp lệ", 422, "VALIDATION_ERROR", [{ field, message }]);
}

// ── Phiếu gia công (lập trong hồ sơ, khách ký số rồi gửi lại) ─────────────────
export const FORM_TYPES = {
  order: { label: "Đơn đặt hàng gia công", suffix: "ĐĐH" },
  goods_in: { label: "Phiếu nhập kho", suffix: "ĐĐHPNKGC" },
  goods_out: { label: "Phiếu xuất kho", suffix: "ĐĐHPXKGC" },
  receipt: { label: "Phiếu thu", suffix: "PT" },
};

const pad2 = n => String(n).padStart(2, "0");
export function formatFormNumber(seq, formType, date) {
  return `${pad2(seq)}-${pad2(new Date(date).getUTCMonth() + 1)}/${FORM_TYPES[formType].suffix}`;
}

// Phiếu nào "lấp" ô giấy tờ nào trong combo của hoá đơn / đơn (chọn ô đầu tiên có trong hồ sơ).
// Chỉ bản khách đã ký mới được xếp vào ô, nên ô chỉ xanh khi khách ký và nhân viên xác nhận.
const FORM_SLOT_KEYS = {
  order: ["contract", "order_form"],
  goods_in: ["weighing", "goods_in"],
  goods_out: ["delivery", "goods_out"],
  receipt: ["payment", "receipt"],
};
export function formSlotFor(formType, slots) {
  const keys = new Set((slots || []).map(s => s.key));
  return (FORM_SLOT_KEYS[formType] || []).find(k => keys.has(k)) || null;
}

/** Số tiếp theo (không giữ chỗ) để gợi ý trong form. */
export async function peekFormNumber(sql, tenantId, formType, date) {
  const ym = new Date(date).toISOString().slice(0, 7);
  const rows = await sql`SELECT last_no FROM doc_form_counters WHERE tenant_id = ${tenantId} AND form_type = ${formType} AND ym = ${ym}`;
  return formatFormNumber((rows[0]?.last_no || 0) + 1, formType, date);
}

/** Cấp số phiếu nguyên tử: hai người lập cùng lúc không bao giờ trùng số. */
export async function allocateFormNumber(sql, tenantId, formType, date) {
  const ym = new Date(date).toISOString().slice(0, 7);
  const rows = await sql`
    INSERT INTO doc_form_counters (id, tenant_id, form_type, ym, last_no)
    VALUES (${crypto.randomUUID()}, ${tenantId}, ${formType}, ${ym}, 1)
    ON CONFLICT (tenant_id, form_type, ym) DO UPDATE SET last_no = doc_form_counters.last_no + 1
    RETURNING last_no
  `;
  return formatFormNumber(rows[0].last_no, formType, date);
}

/** PDF có chữ ký số không? (nhận biết sơ bộ qua từ điển chữ ký; việc xác minh chứng thư thuộc phần mềm của người duyệt). */
export function hasDigitalSignature(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = new TextDecoder("latin1").decode(view);
  return /\/ByteRange\s*\[/.test(text) && /\/Type\s*\/Sig\b|\/SubFilter\s*\/(adbe\.pkcs7|ETSI\.CAdES)/.test(text);
}

// ── Checklist giấy tờ theo loại giao dịch ───────────────────────────────────
const slot = (key, label, required, category) => ({ key, label, required, category });
export const DEFAULT_TEMPLATES = {
  order: [
    slot("invoice", "Hoá đơn bán hàng", true, "invoice"),
    slot("payment", "Chứng từ thanh toán", false, "receipt"),
    slot("delivery", "Biên bản giao nhận", false, "other"),
    slot("id_document", "CCCD / giấy phép kinh doanh", false, "id_document"),
  ],
  gold_invoice: [
    slot("invoice", "Hoá đơn", true, "invoice"),
    slot("id_document", "CCCD người mua / bán", true, "id_document"),
    slot("weighing", "Phiếu cân / kiểm định", false, "other"),
    slot("payment", "Chứng từ thanh toán", false, "receipt"),
    slot("contract", "Hợp đồng / cam kết", false, "contract"),
  ],
  gold_order: [
    slot("id_document", "CCCD khách hàng", true, "id_document"),
    slot("contract", "Hợp đồng gia công", true, "contract"),
    slot("weighing", "Phiếu cân", true, "other"),
    slot("delivery", "Biên bản giao nhận", true, "other"),
    slot("invoice", "Hoá đơn", true, "invoice"),
    slot("payment", "Phiếu thu / chứng từ thanh toán", false, "receipt"),
  ],
  legacy_invoice: [
    slot("invoice", "Hoá đơn gốc", true, "invoice"),
    slot("attachment", "Chứng từ kèm theo", false, "other"),
  ],
  contract: [
    slot("contract", "Hợp đồng", true, "contract"),
    slot("annex", "Phụ lục", false, "contract"),
    slot("payment", "Chứng từ thanh toán", false, "receipt"),
  ],
  other: [],
};
export const OTHER_SLOT = "other";

function slugify(text) {
  return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

/** Làm sạch danh sách giấy tờ do người dùng nhập. Trả { slots } hoặc { error }. */
export function normalizeSlots(input) {
  if (!Array.isArray(input)) return { error: "Danh sách giấy tờ không hợp lệ" };
  if (input.length > 12) return { error: "Tối đa 12 loại giấy tờ mỗi mẫu" };
  const seen = new Set();
  const slots = [];
  for (const item of input) {
    const label = String(item?.label || "").trim().slice(0, 80);
    if (!label) continue;
    let key = slugify(item.key || label) || "giay_to";
    if (key === OTHER_SLOT) key = "other_doc";
    for (let n = 2; seen.has(key); n++) key = `${key.replace(/_\d+$/, "")}_${n}`;
    seen.add(key);
    const category = CATEGORIES.includes(item.category) ? item.category : "other";
    slots.push({ key, label, required: !!item.required, category });
  }
  return { slots };
}

// ── Trường thông tin tuỳ chỉnh của hồ sơ ─────────────────────────────────────
export const FIELD_TYPES = ["text", "number", "money", "date", "note"];
const field = (label, type = "text") => ({ key: slugify(label), label, type, value: null });
export const DEFAULT_FIELDS = {
  order: [field("Nhân viên phụ trách")],
  gold_invoice: [field("Số hợp đồng"), field("Nhân viên phụ trách")],
  gold_order: [field("Ngày hẹn giao", "date"), field("Nhân viên phụ trách")],
  legacy_invoice: [],
  contract: [field("Số hợp đồng"), field("Giá trị hợp đồng", "money"), field("Ngày hiệu lực", "date"), field("Ngày hết hạn", "date")],
  other: [],
};

/**
 * Giá trị trường: nhập kiểu gì cũng được, KHÔNG bao giờ bỏ mất chữ người dùng gõ.
 * Kiểu (số / tiền / ngày) chỉ để gợi ý hiển thị; chuỗi không đúng dạng vẫn được giữ nguyên.
 */
function coerceValue(type, value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value).trim();
  if (text === "") return null;
  if ((type === "number" || type === "money") && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);   // "1500000" → số; "1,5 triệu" giữ nguyên chữ
  return text.slice(0, type === "note" ? 2000 : 300);
}

/** Làm sạch danh sách trường: nhãn bắt buộc, khoá duy nhất (giữ khoá cũ để không mất dữ liệu), ép kiểu giá trị. */
export function normalizeFields(input) {
  if (!Array.isArray(input)) return { error: "Danh sách trường không hợp lệ" };
  if (input.length > 30) return { error: "Tối đa 30 trường thông tin mỗi hồ sơ" };
  const seen = new Set();
  const fields = [];
  for (const item of input) {
    const label = String(item?.label || "").trim().slice(0, 80);
    if (!label) continue;
    const type = FIELD_TYPES.includes(item.type) ? item.type : "text";
    let key = slugify(item.key || label) || "truong";
    for (let n = 2; seen.has(key); n++) key = `${key.replace(/_\d+$/, "")}_${n}`;
    seen.add(key);
    fields.push({ key, label, type, value: coerceValue(type, item.value) });
  }
  return { fields };
}

/** Trường mặc định của cửa hàng cho 1 loại giao dịch (giá trị rỗng) — chụp vào hồ sơ lúc tạo. */
export async function getTemplateFields(sql, tenantId, refType) {
  const rows = await sql`SELECT fields FROM doc_templates WHERE tenant_id = ${tenantId} AND ref_type = ${refType}`;
  const custom = rows[0]?.fields;
  const defs = custom ? (typeof custom === "string" ? JSON.parse(custom) : custom) : (DEFAULT_FIELDS[refType] || []);
  return defs.map(f => ({ key: f.key, label: f.label, type: f.type, value: null }));
}

export async function getTemplate(sql, tenantId, refType) {
  const rows = await sql`SELECT slots FROM doc_templates WHERE tenant_id = ${tenantId} AND ref_type = ${refType}`;
  if (rows.length) return typeof rows[0].slots === "string" ? JSON.parse(rows[0].slots) : rows[0].slots;
  return DEFAULT_TEMPLATES[refType] || [];
}

// Đoán ô giấy tờ từ tên file khách gửi (nhân viên vẫn kiểm tra và sửa được trước khi duyệt).
const SLOT_HINTS = {
  id_document: /cccd|cmnd|can cuoc|chung minh|passport|ho chieu|gpkd|dang ky kinh doanh/,
  contract: /hop dong|contract|phu luc|cam ket/,
  weighing: /phieu can|can vang|kiem dinh/,
  delivery: /giao nhan|ban giao|bien ban/,
  invoice: /hoa don|invoice|vat/,
  payment: /thanh toan|chuyen khoan|ủy nhiệm|uy nhiem|payment|sao ke|bien lai|phieu thu|phieu chi/,
};
export function guessSlot(fileName, slots) {
  const text = String(fileName).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ");
  for (const slot of slots) {
    const hint = SLOT_HINTS[slot.key];
    if (hint && hint.test(text)) return slot;
  }
  return null;
}

/** Tìm giao dịch gốc để lấy khách hàng + nhãn hiển thị. null nếu không thuộc cửa hàng này. */
export async function resolveRef(sql, tenantId, refType, refId) {
  let rows;
  if (refType === "order") {
    rows = await sql`SELECT order_number AS num, customer_id FROM orders WHERE id = ${refId} AND tenant_id = ${tenantId}`;
    return rows[0] && { customerId: rows[0].customer_id, label: `Đơn #${rows[0].num}` };
  }
  if (refType === "gold_invoice") {
    rows = await sql`SELECT invoice_number AS num, customer_id FROM gold_invoices WHERE id = ${refId} AND tenant_id = ${tenantId}`;
    return rows[0] && { customerId: rows[0].customer_id, label: `HĐ vàng #${rows[0].num}` };
  }
  if (refType === "gold_order") {
    rows = await sql`SELECT order_number AS num, customer_id FROM gold_orders WHERE id = ${refId} AND tenant_id = ${tenantId}`;
    return rows[0] && { customerId: rows[0].customer_id, label: `Gia công #${rows[0].num}` };
  }
  if (refType === "legacy_invoice") {
    rows = await sql`SELECT invoice_number AS num FROM legacy_invoices WHERE id = ${refId} AND tenant_id = ${tenantId}`;
    return rows[0] && { customerId: null, label: `Chứng từ cũ #${rows[0].num}` };
  }
  return null;
}

/** Đếm lại bộ đếm của hồ sơ sau mọi thay đổi tài liệu. Gọi cho cả hồ sơ cũ lẫn mới khi chuyển tài liệu. */
export async function refreshDossier(sql, tenantId, dossierId) {
  if (!dossierId) return;
  await sql`
    WITH req AS (
      SELECT s->>'key' AS k FROM doc_dossiers h, jsonb_array_elements(h.slots) s
      WHERE h.id = ${dossierId} AND h.tenant_id = ${tenantId} AND COALESCE((s->>'required')::boolean, false)
    ), d AS (
      SELECT slot_key, status FROM documents
      WHERE dossier_id = ${dossierId} AND tenant_id = ${tenantId} AND deleted_at IS NULL
    )
    UPDATE doc_dossiers SET
      required_total = (SELECT COUNT(*) FROM req),
      required_done = (SELECT COUNT(*) FROM req WHERE k IN (SELECT slot_key FROM d WHERE status = 'approved')),
      pending_count = (SELECT COUNT(*) FROM d WHERE status = 'pending'),
      document_count = (SELECT COUNT(*) FROM d),
      updated_at = now()
    WHERE id = ${dossierId} AND tenant_id = ${tenantId}
  `;
}

/** Trạng thái từng ô giấy tờ: approved > pending > rejected > missing. */
export function slotProgress(slots, docs) {
  return slots.map(s => {
    const mine = docs.filter(d => d.slot_key === s.key);
    const status = mine.some(d => d.status === "approved") ? "approved"
      : mine.some(d => d.status === "pending") ? "pending"
      : mine.some(d => d.status === "rejected") ? "rejected" : "missing";
    const rejected = mine.filter(d => d.status === "rejected").sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    return { ...s, status, count: mine.length, reject_note: status === "rejected" ? rejected?.review_note || null : null };
  });
}

// ── Link nhận file công khai của cửa hàng ────────────────────────────────────
const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export function randomCode(length, alphabet = SLUG_ALPHABET) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), b => alphabet[b % alphabet.length]).join("");
}
export const submissionCode = () => `GUI-${randomCode(6, CODE_ALPHABET)}`;

/** Chuẩn hoá số điện thoại Việt Nam về dạng chỉ chữ số bắt đầu bằng 0. null nếu không hợp lệ. */
export function normalizePhone(input) {
  let digits = String(input || "").replace(/\D/g, "");
  if (digits.startsWith("84") && digits.length >= 11) digits = `0${digits.slice(2)}`;
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}

/** Trạng thái phiếu tiếp nhận suy ra từ các file của nó (khi duyệt lẻ từng file ở nơi khác). */
export async function syncSubmission(sql, tenantId, submissionId) {
  if (!submissionId) return;
  await sql`
    UPDATE doc_submissions s SET
      status = CASE
        WHEN EXISTS (SELECT 1 FROM documents d WHERE d.tenant_id = s.tenant_id AND d.submission_id = s.id AND d.deleted_at IS NULL AND d.status = 'pending') THEN 'new'
        WHEN EXISTS (SELECT 1 FROM documents d WHERE d.tenant_id = s.tenant_id AND d.submission_id = s.id AND d.deleted_at IS NULL AND d.status = 'approved') THEN 'filed'
        ELSE 'rejected' END,
      handled_at = now()
    WHERE s.id = ${submissionId} AND s.tenant_id = ${tenantId} AND s.status <> 'spam'
  `;
}

export { json, errorJson };
