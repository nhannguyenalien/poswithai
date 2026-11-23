// Cổng khách gửi file — KHÔNG cần đăng nhập. Quyền truy cập = giữ token trong link.
// Khách chỉ thấy: thông tin yêu cầu + trạng thái các file chính họ đã gửi qua link này.
// File khách gửi luôn vào trạng thái "pending" cho tới khi nhân viên duyệt.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { NO_STORE, findLink, linkProblem } from "../../_portal.js";
import {
  ALLOWED_EXTENSIONS, CATEGORIES, MAX_FILE_BYTES, documentStorage, storageNotConfigured,
  storeDocument, logEvent, guessSlot, formSlotFor, hasDigitalSignature, refreshDossier, slotProgress, validationError, FORM_TYPES,
} from "../../_documents.js";

const MAX_FILES_PER_REQUEST = 10;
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
  // Phiếu nhân viên đã gửi để khách tải về ký số rồi tải bản đã ký lên lại.
  let forms = [];
  if (link.dossier_id && !link.auto_approve) {
    const rows = await sql`
      SELECT f.id, f.form_type, f.number, f.status, d.status AS signed_status, d.review_note AS signed_note
      FROM doc_forms f LEFT JOIN documents d ON d.id = f.signed_document_id AND d.deleted_at IS NULL
      WHERE f.tenant_id = ${link.tenant_id} AND f.dossier_id = ${link.dossier_id} AND f.status IN ('sent', 'signed')
      ORDER BY f.created_at
    `;
    forms = rows.map(f => ({
      id: f.id, title: FORM_TYPES[f.form_type].label, number: f.number,
      state: f.status === "signed" ? "accepted" : f.signed_status === "pending" ? "uploaded" : f.signed_status === "rejected" ? "rejected" : "waiting",
      note: f.signed_status === "rejected" ? f.signed_note : null,
    }));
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
    forms,
    submissions,
  });
}

async function receiveFiles({ request, env }, sql, link) {
  if (!documentStorage(env).ready) return storageNotConfigured();
  let form;
  try { form = await request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  if (String(form.get("form_id") || "")) return receiveSignedForm(sql, env, link, form);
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

// Khách gửi lại bản PDF đã ký số của 1 phiếu. Luôn "chờ duyệt" cho tới khi nhân viên xem chữ ký.
async function receiveSignedForm(sql, env, link, form) {
  const file = form.get("file");
  if (!(file instanceof File)) return validationError("file", "Vui lòng chọn file PDF đã ký");
  if (!/\.pdf$/i.test(file.name)) return validationError("file", "Bản đã ký phải là file PDF");
  const name = String(form.get("uploader_name") || "").trim().slice(0, 100) || "Khách (không ghi tên)";
  const rows = await sql`
    SELECT id, form_type, number, status, signed_document_id FROM doc_forms
    WHERE id = ${String(form.get("form_id"))} AND tenant_id = ${link.tenant_id} AND dossier_id = ${link.dossier_id}
      AND status IN ('sent', 'signed')
  `;
  if (!rows.length) return errorJson("Không tìm thấy phiếu cần ký", 404, "FORM_NOT_FOUND");
  const target = rows[0];
  if (target.status === "signed") return errorJson("Phiếu này đã được doanh nghiệp xác nhận, không cần gửi lại.", 409, "FORM_ALREADY_SIGNED");

  const reserved = await sql`
    UPDATE doc_request_links SET upload_count = upload_count + 1, last_used_at = now()
    WHERE id = ${link.id} AND revoked_at IS NULL AND expires_at > now() AND upload_count + 1 <= max_files RETURNING upload_count
  `;
  if (!reserved.length) return errorJson("Link đã đạt số file tối đa. Vui lòng liên hệ doanh nghiệp.", 409, "LINK_LIMIT_REACHED");

  const label = FORM_TYPES[target.form_type].label;
  // Bản ký tự vào ô tương ứng trong combo giấy tờ của hồ sơ (VD phiếu xuất kho → "Biên bản giao nhận").
  const dossierRows = await sql`SELECT slots FROM doc_dossiers WHERE id = ${link.dossier_id} AND tenant_id = ${link.tenant_id}`;
  const defs = dossierRows.length ? (typeof dossierRows[0].slots === "string" ? JSON.parse(dossierRows[0].slots) : dossierRows[0].slots) : [];
  const slotKey = formSlotFor(target.form_type, defs);
  const signature = hasDigitalSignature(new Uint8Array(await file.arrayBuffer()));
  const outcome = await storeDocument(sql, env, link.tenant_id, new File([file], `Bản đã ký - ${label} ${target.number.replace(/[\\/]/g, "-")}.pdf`, { type: "application/pdf" }), {
    dossierId: link.dossier_id, customerId: link.customer_id, category: "form", slotKey, source: "portal", status: "pending",
    uploaderName: name, linkId: link.id, title: `Bản đã ký: ${label} ${target.number}`,
  });
  if (outcome.error) {
    await sql`UPDATE doc_request_links SET upload_count = GREATEST(0, upload_count - 1) WHERE id = ${link.id}`;
    const body = await outcome.error.json();
    return errorJson(body.message, outcome.error.status, body.code);
  }
  // Bản ký cũ chưa được duyệt thì bỏ đi để chỉ còn bản mới nhất.
  if (target.signed_document_id) {
    await sql`UPDATE documents SET deleted_at = now() WHERE id = ${target.signed_document_id} AND tenant_id = ${link.tenant_id} AND status <> 'approved'`;
  }
  await sql`UPDATE doc_forms SET signed_document_id = ${outcome.id}, signature_detected = ${signature}, updated_at = now() WHERE id = ${target.id}`;
  await refreshDossier(sql, link.tenant_id, link.dossier_id);
  await logEvent(sql, link.tenant_id, {
    documentId: outcome.id, dossierId: link.dossier_id, linkId: link.id, action: "form_signed_uploaded",
    actor: `portal:${name}`, detail: { number: target.number, signature_detected: signature },
  });
  return json({ accepted: [{ file_name: outcome.fileName, size_bytes: outcome.size }], rejected: [] }, 201);
}
