// functions/_documents.js — logic dùng chung cho Kho văn bản (nội bộ + cổng khách gửi file).
import { errorJson, json } from "./_db.js";
import { sha256Hex } from "./_auth.js";
import { s3PutObject, s3GetObject, s3DeleteObject } from "./_s3.js";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const CATEGORIES = ["invoice", "contract", "id_document", "quotation", "receipt", "other"];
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
        size_bytes, sha256, object_key, source, status, uploaded_by, uploader_name, uploader_contact, link_id)
      VALUES (${id}, ${tenantId}, ${meta.dossierId || null}, ${meta.customerId || null},
        ${meta.title || checked.fileName}, ${meta.category || "other"}, ${checked.fileName}, ${checked.mime},
        ${bytes.byteLength}, ${sha256}, ${objectKey}, ${meta.source}, ${meta.status},
        ${meta.uploadedBy || null}, ${meta.uploaderName || null}, ${meta.uploaderContact || null}, ${meta.linkId || null})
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

export { json, errorJson };
