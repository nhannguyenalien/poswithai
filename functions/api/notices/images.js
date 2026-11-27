import { json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { documentStorage, inspectUpload, storageNotConfigured } from "../../_documents.js";
import { imageUrl } from "../../_notices.js";
import { s3PutObject } from "../../_s3.js";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// Tải 1 ảnh cho thông báo lên kho (tiền tố notices/); trả về key để gắn vào thông báo.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "notices.write");
  if (allowed instanceof Response) return allowed;
  if (context.request.method !== "POST") return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");

  const storage = documentStorage(context.env);
  if (!storage.ready) return storageNotConfigured();
  let form;
  try { form = await context.request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  const file = form.get("image");
  if (!(file instanceof File)) return errorJson("Thiếu file ảnh", 422, "VALIDATION_ERROR");
  if (file.size > MAX_IMAGE_BYTES) return errorJson("Ảnh tối đa 8 MB", 413, "IMAGE_TOO_LARGE");
  const bytes = await file.arrayBuffer();
  const checked = inspectUpload(file.name, bytes);
  if (!checked.ok || !checked.mime.startsWith("image/")) {
    return errorJson("Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP", 415, "UNSUPPORTED_IMAGE_TYPE");
  }
  const key = `notices/${auth.tenantId}/${crypto.randomUUID()}.${checked.ext}`;
  const put = await s3PutObject(storage.cfg, key, bytes, checked.mime);
  if (!put.ok) return errorJson("Không thể tải ảnh lên kho", 502, "IMAGE_UPLOAD_FAILED", { storage_status: put.status });
  return json({ key, url: imageUrl(new URL(context.request.url).origin, key) }, 201);
}
