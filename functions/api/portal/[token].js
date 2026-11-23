// Cổng khách gửi file — KHÔNG cần đăng nhập. Quyền truy cập = giữ token trong link.
// Khách chỉ thấy: thông tin yêu cầu + trạng thái các file chính họ đã gửi qua link này.
// File khách gửi luôn vào trạng thái "pending" cho tới khi nhân viên duyệt.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { sha256Hex } from "../../_auth.js";
import {
  ALLOWED_EXTENSIONS, CATEGORIES, MAX_FILE_BYTES, documentStorage, storageNotConfigured,
  storeDocument, logEvent, guessSlot, refreshDossier, slotProgress, validationError,
} from "../../_documents.js";

const MAX_FILES_PER_REQUEST = 10;
const TOKEN_RE = /^dl_[0-9a-f]{48}$/;
const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

async function findLink(sql, token) {
  if (!TOKEN_RE.test(token || "")) return null;
  const rows = await sql`
    SELECT l.id, l.tenant_id, l.dossier_id, l.customer_id, l.title, l.instructions, l.max_files, l.upload_count,
           l.auto_approve, l.slot_key, l.category,
           l.expires_at, l.revoked_at, t.name AS business_name, c.name AS customer_name
    FROM doc_request_links l
    JOIN tenants t ON t.id = l.tenant_id
    LEFT JOIN customers c ON c.id = l.customer_id
    WHERE l.token_hash = ${await sha256Hex(token)}
  `;
  return rows[0] || null;
}

function linkProblem(link) {
  if (!link) return errorJson("Link không tồn tại", 404, "LINK_NOT_FOUND");
  if (link.revoked_at) return errorJson("Link này đã bị thu hồi. Vui lòng liên hệ doanh nghiệp để nhận link mới.", 410, "LINK_REVOKED");
  if (new Date(link.expires_at) <= new Date()) return errorJson("Link này đã hết hạn. Vui lòng liên hệ doanh nghiệp để nhận link mới.", 410, "LINK_EXPIRED");
  return null;
}

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const sql = getDb(context.env);
  const link = await findLink(sql, context.params.token);
  const problem = linkProblem(link);
  if (problem) return withHeaders(problem);
  if (context.request.method === "GET") return withHeaders(await linkInfo(sql, link));
  if (context.request.method === "POST") return withHeaders(await receiveFiles(context, sql, link));
  return errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED");
}

function withHeaders(response) {
  for (const [k, v] of Object.entries(NO_STORE)) response.headers.set(k, v);
  return response;
}

async function linkInfo(sql, link) {
  const submissions = await sql`
    SELECT file_name, status, review_note, slot_key, created_at FROM documents
    WHERE tenant_id = ${link.tenant_id} AND link_id = ${link.id} AND deleted_at IS NULL
    ORDER BY created_at DESC LIMIT 100
  `;
  // Danh sách giấy tờ cần gửi + trạng thái từng ô (chỉ trạng thái, không lộ tên file người khác đã gửi).
  let slots = [];
  if (link.dossier_id && !link.auto_approve) {
    const [dossier, docs] = await Promise.all([
      sql`SELECT slots FROM doc_dossiers WHERE id = ${link.dossier_id} AND tenant_id = ${link.tenant_id}`,
      sql`SELECT slot_key, status, review_note, created_at FROM documents
          WHERE tenant_id = ${link.tenant_id} AND dossier_id = ${link.dossier_id} AND deleted_at IS NULL`,
    ]);
    const defs = dossier.length ? (typeof dossier[0].slots === "string" ? JSON.parse(dossier[0].slots) : dossier[0].slots) : [];
    slots = slotProgress(defs, docs).map(({ key, label, required, status, reject_note }) => ({ key, label, required, status, reject_note }));
  }
  sql`UPDATE doc_request_links SET last_used_at = now() WHERE id = ${link.id}`.catch(() => {});
  return json({
    business_name: link.business_name,
    customer_name: link.customer_name,
    title: link.title,
    staff_mode: link.auto_approve,
    instructions: link.instructions,
    expires_at: link.expires_at,
    remaining: Math.max(0, link.max_files - link.upload_count),
    max_file_mb: MAX_FILE_BYTES / 1024 / 1024,
    max_files_per_request: MAX_FILES_PER_REQUEST,
    allowed_extensions: ALLOWED_EXTENSIONS,
    categories: CATEGORIES,
    slots,
    submissions,
  });
}

async function receiveFiles({ request, env }, sql, link) {
  if (!documentStorage(env).ready) return storageNotConfigured();
  let form;
  try { form = await request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  const files = form.getAll("file").filter(f => f instanceof File);
  if (!files.length) return validationError("file", "Vui lòng chọn file cần gửi");
  if (files.length > MAX_FILES_PER_REQUEST) return validationError("file", `Mỗi lần gửi tối đa ${MAX_FILES_PER_REQUEST} file`);
  // Tên không bắt buộc để khách gửi nhanh bằng cách quét QR; vẫn ghi lại để phân biệt các lần gửi.
  const name = String(form.get("uploader_name") || "").trim().slice(0, 100) || (link.auto_approve ? "Điện thoại nhân viên" : "Khách (không ghi tên)");
  const contact = String(form.get("uploader_contact") || "").trim().slice(0, 100) || null;
  let category = link.category || (CATEGORIES.includes(String(form.get("category"))) ? String(form.get("category")) : "other");
  // Link của nhân viên: ô giấy tờ do nhân viên đặt sẵn khi tạo link, người dùng điện thoại không đổi được.
  const slotKey = link.auto_approve ? (link.slot_key || null) : (String(form.get("slot_key") || "") || null);
  if (slotKey && !link.auto_approve) {
    const dossier = link.dossier_id
      ? await sql`SELECT slots FROM doc_dossiers WHERE id = ${link.dossier_id} AND tenant_id = ${link.tenant_id}`
      : [];
    const defs = dossier.length ? (typeof dossier[0].slots === "string" ? JSON.parse(dossier[0].slots) : dossier[0].slots) : [];
    const slot = defs.find(s => s.key === slotKey);
    if (!slot) return validationError("slot_key", "Loại giấy tờ không hợp lệ");
    category = slot.category;
  }

  // Giữ chỗ nguyên tử TRƯỚC khi tải: nhiều request song song cũng không vượt max_files.
  const reserved = await sql`
    UPDATE doc_request_links SET upload_count = upload_count + ${files.length}, last_used_at = now()
    WHERE id = ${link.id} AND revoked_at IS NULL AND expires_at > now() AND upload_count + ${files.length} <= max_files
    RETURNING upload_count
  `;
  if (!reserved.length) {
    return errorJson("Link đã đạt số file tối đa. Vui lòng liên hệ doanh nghiệp.", 409, "LINK_LIMIT_REACHED");
  }

  // Khách không phải phân loại: đoán ô giấy tờ từ tên file, nhân viên kiểm tra khi duyệt.
  let guessable = [];
  if (!slotKey && link.dossier_id && !link.auto_approve) {
    const dossier = await sql`SELECT slots FROM doc_dossiers WHERE id = ${link.dossier_id} AND tenant_id = ${link.tenant_id}`;
    guessable = dossier.length ? (typeof dossier[0].slots === "string" ? JSON.parse(dossier[0].slots) : dossier[0].slots) : [];
  }
  const accepted = [];
  const rejected = [];
  for (const file of files) {
    let outcome;
    const guess = slotKey ? null : guessSlot(file.name, guessable);
    try {
      outcome = await storeDocument(sql, env, link.tenant_id, file, {
        dossierId: link.dossier_id, customerId: link.customer_id, category: guess ? guess.category : category,
        slotKey: slotKey || guess?.key || null, source: "portal", status: link.auto_approve ? "approved" : "pending",
        uploaderName: name, uploaderContact: contact, linkId: link.id,
      });
    } catch (error) {
      console.error(JSON.stringify({ event: "portal_upload_failed", link_id: link.id, message: error?.message }));
      outcome = { error: errorJson("Lỗi hệ thống khi lưu file", 500, "UPLOAD_FAILED") };
    }
    if (outcome.error) {
      const body = await outcome.error.json();
      rejected.push({ file_name: file.name, code: body.code, message: body.message });
      continue;
    }
    accepted.push({ file_name: outcome.fileName, size_bytes: outcome.size });
    await logEvent(sql, link.tenant_id, {
      documentId: outcome.id, dossierId: link.dossier_id, linkId: link.id, action: "received",
      actor: `portal:${name}`, detail: { file_name: outcome.fileName, contact },
    });
  }
  await refreshDossier(sql, link.tenant_id, link.dossier_id);
  if (rejected.length) {
    // Trả lại chỗ cho các file không lưu được để khách gửi lại.
    await sql`UPDATE doc_request_links SET upload_count = GREATEST(0, upload_count - ${rejected.length}) WHERE id = ${link.id}`;
  }
  return json({ accepted, rejected, remaining: Math.max(0, link.max_files - reserved[0].upload_count + rejected.length) },
    accepted.length ? 201 : 422);
}
