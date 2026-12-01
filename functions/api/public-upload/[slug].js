// Link nhận file CÔNG KHAI của cửa hàng — ai có link/QR đều gửi được, không cần đăng nhập.
// Cũng nhận link RIÊNG của từng khách (k.…): đã biết khách là ai nên chỉ cần chọn file rồi gửi.
// Chỉ có chiều GỬI LÊN: không trả lại bất cứ dữ liệu khách hàng hay file nào.
// Mọi file vào "Hộp thư khách gửi" ở trạng thái chờ duyệt.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { checkPass, tokenInfo } from "../../_captcha.js";
import { turnstileConfig, verifyTurnstile } from "../../_turnstile.js";
import { findShop, shopUnavailable, withNoStore, clientBucket, countHit, windowStart } from "../../_public-shop.js";
import { findCustomerByToken, isCustomerToken } from "../../_customer-link.js";
import {
  ALLOWED_EXTENSIONS, CATEGORIES, MAX_FILE_BYTES, documentStorage, storageNotConfigured, storeDocument,
  logEvent, normalizePhone, submissionCode, validationError,
} from "../../_documents.js";

const MAX_FILES = 10;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const PER_IP_PER_HOUR = 20;          // khách dùng chung wifi cửa hàng nên không đặt quá thấp
const PER_SHOP_PER_DAY = 300;        // trần chi phí lưu trữ nếu link bị phát tán
// Khi đã bật Turnstile, đường dự phòng (bấm hình) bị siết chặt: nếu không bot sẽ chọn đường dễ hơn.
const FALLBACK_PER_IP_PER_HOUR = 5;
const PER_CUSTOMER_PER_DAY = 50;     // link riêng bị chuyển tiếp lung tung thì cũng không gửi vô hạn

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const respond = withNoStore;
  const sql = getDb(context.env);
  const slug = context.params.slug || "";
  const personal = isCustomerToken(slug);
  const shop = personal ? await findCustomerByToken(sql, context.env.JWT_SECRET, slug) : await findShop(sql, slug);
  if (!shop) return respond(personal ? errorJson("Link này không còn dùng được. Vui lòng nhắn cửa hàng để nhận link mới.", 404, "CUSTOMER_LINK_UNAVAILABLE") : shopUnavailable());
  if (context.request.method === "GET") {
    return respond(json({
      business_name: shop.business_name, title: shop.title || "Gửi tài liệu cho cửa hàng", instructions: shop.instructions || null,
      customer_name: personal ? shop.customer_name : null,
      max_file_mb: MAX_FILE_BYTES / 1024 / 1024, max_total_mb: MAX_TOTAL_BYTES / 1024 / 1024, max_files: MAX_FILES,
      allowed_extensions: ALLOWED_EXTENSIONS, categories: CATEGORIES,
      turnstile_site_key: personal ? null : turnstileConfig(context.env, context.request.url)?.siteKey || null,
    }));
  }
  if (context.request.method === "POST") return respond(await receive(context, sql, shop, slug));
  return respond(errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED"));
}

async function receive({ request, env }, sql, shop, slug) {
  if (!documentStorage(env).ready) return storageNotConfigured();
  if (Number(request.headers.get("Content-Length") || 0) > MAX_TOTAL_BYTES + 1024 * 1024) {
    return errorJson("Tổng dung lượng file quá lớn", 413, "PAYLOAD_TOO_LARGE");
  }
  let form;
  try { form = await request.formData(); } catch { return errorJson("Form upload không hợp lệ", 400, "INVALID_MULTIPART_FORM"); }
  // Bẫy bot: ô ẩn "website" người thật không bao giờ điền. Trả thành công giả để bot không dò.
  if (String(form.get("website") || "")) return json({ code: submissionCode(), accepted: [], rejected: [] }, 201);

  // Link riêng: lấy tên và số điện thoại từ hồ sơ khách, không tin dữ liệu gửi lên.
  const customerId = shop.customer_id || null;
  const name = customerId ? String(shop.customer_name).trim().slice(0, 120) : String(form.get("name") || "").trim().slice(0, 120);
  if (!customerId && name.length < 2) return validationError("name", "Vui lòng nhập họ tên");
  const phone = customerId ? normalizePhone(shop.customer_phone) || "" : normalizePhone(form.get("phone"));
  if (!customerId && !phone) return validationError("phone", "Vui lòng nhập số điện thoại hợp lệ để cửa hàng liên hệ lại");
  const category = CATEGORIES.includes(String(form.get("category"))) ? String(form.get("category")) : "other";
  const note = String(form.get("note") || "").trim().slice(0, 1000) || null;
  const files = form.getAll("file").filter(f => f instanceof File);
  if (!files.length) return validationError("file", "Vui lòng chọn ít nhất 1 file");
  if (files.length > MAX_FILES) return validationError("file", `Mỗi lần gửi tối đa ${MAX_FILES} file`);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) return validationError("file", `Tổng dung lượng tối đa ${MAX_TOTAL_BYTES / 1024 / 1024} MB mỗi lần gửi`);

  const tooMany = () => errorJson("Bạn gửi quá nhiều lần. Vui lòng thử lại sau hoặc liên hệ cửa hàng.", 429, "TOO_MANY_SUBMISSIONS");
  const ip = await clientBucket(request, shop.tenant_id);
  if (customerId) {
    // Link riêng có chữ ký không đoán được nên không bắt xác minh, chỉ giới hạn số lần.
    if (await countHit(sql, shop.tenant_id, `ip:${ip}`, windowStart(3600)) > PER_IP_PER_HOUR
        || await countHit(sql, shop.tenant_id, `cust:${customerId}`, windowStart(86400)) > PER_CUSTOMER_PER_DAY) return tooMany();
  } else {
    const blocked = await checkHuman(request, env, sql, shop, slug, form);
    if (blocked.response) return blocked.response;
    if (blocked.fallback && await countHit(sql, shop.tenant_id, `pic:${ip}`, windowStart(3600)) > FALLBACK_PER_IP_PER_HOUR) return tooMany();
    if (await countHit(sql, shop.tenant_id, `ip:${ip}`, windowStart(3600)) > PER_IP_PER_HOUR
        || await countHit(sql, shop.tenant_id, "shop", windowStart(86400)) > PER_SHOP_PER_DAY) return tooMany();
  }
  if (Math.random() < 0.02) sql`DELETE FROM doc_upload_counters WHERE window_start < now() - interval '3 days'`.catch(() => {});

  const id = crypto.randomUUID();
  const code = submissionCode();
  // "processing" trong lúc đang nhận file để hộp thư không hiện phiếu dở dang.
  await sql`
    INSERT INTO doc_submissions (id, tenant_id, code, sender_name, sender_phone, category, note, status, customer_id)
    VALUES (${id}, ${shop.tenant_id}, ${code}, ${name}, ${phone}, ${category}, ${note}, 'processing', ${customerId})
  `;
  const accepted = [];
  const rejected = [];
  for (const file of files) {
    let outcome;
    try {
      outcome = await storeDocument(sql, env, shop.tenant_id, file, {
        category, source: "portal", status: "pending", uploaderName: name, uploaderContact: phone, submissionId: id, customerId,
      });
    } catch (error) {
      console.error(JSON.stringify({ event: "public_upload_failed", submission_id: id, message: error?.message }));
      outcome = { error: errorJson("Lỗi hệ thống khi lưu file", 500, "UPLOAD_FAILED") };
    }
    if (outcome.error) {
      const body = await outcome.error.json();
      rejected.push({ file_name: file.name, code: body.code, message: body.message });
    } else accepted.push({ file_name: outcome.fileName, size_bytes: outcome.size });
  }
  if (!accepted.length) {
    await sql`DELETE FROM doc_submissions WHERE id = ${id} AND tenant_id = ${shop.tenant_id}`;
    return json({ code: null, accepted, rejected, message: rejected[0]?.message || "Không nhận được file" }, 422);
  }
  await sql`UPDATE doc_submissions SET status = 'new' WHERE id = ${id} AND tenant_id = ${shop.tenant_id}`;
  await logEvent(sql, shop.tenant_id, { action: "public_submission", actor: `portal:${name}`, detail: { code, files: accepted.length } });
  return json({ code, accepted, rejected }, 201);
}

// Xác minh "không phải bot": Turnstile là chính; CAPTCHA hình là dự phòng khi Turnstile không dùng được.
// Chỉ kiểm tra (và "đốt" token) sau khi thông tin đã đúng. fallback = đi đường bấm hình dù Turnstile đang bật.
async function checkHuman(request, env, sql, shop, slug, form) {
  const turnstile = turnstileConfig(env, request.url);
  const turnstileToken = String(form.get("cf-turnstile-response") || "");
  if (turnstile && turnstileToken) {
    if (!await verifyTurnstile(turnstile, turnstileToken, request.headers.get("CF-Connecting-IP"))) {
      return { response: errorJson("Chưa xác minh được. Mời bấm Gửi lần nữa.", 403, "TURNSTILE_FAILED") };
    }
    return { fallback: false };
  }
  const pass = String(form.get("captcha") || "");
  const passInfo = tokenInfo(pass);
  const needCaptcha = () => ({ response: errorJson("Mời bấm đúng hình để gửi", 403, "CAPTCHA_REQUIRED") });
  if (!passInfo || !await checkPass(env.JWT_SECRET, slug, pass)) return needCaptcha();
  if (await countHit(sql, shop.tenant_id, `pass:${passInfo.nonce}`, passInfo.expiresAt) > 1) return needCaptcha();
  return { fallback: !!turnstile };
}
