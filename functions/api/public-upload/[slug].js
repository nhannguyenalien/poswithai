// Link nhận file CÔNG KHAI của cửa hàng — ai có link/QR đều gửi được, không cần đăng nhập.
// Chỉ có chiều GỬI LÊN: không trả lại bất cứ dữ liệu khách hàng hay file nào.
// Mọi file vào "Hộp thư khách gửi" ở trạng thái chờ duyệt.
import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { checkPass, tokenInfo } from "../../_captcha.js";
import { turnstileConfig, verifyTurnstile } from "../../_turnstile.js";
import { findShop, shopUnavailable, withNoStore, clientBucket, countHit, windowStart } from "../../_public-shop.js";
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

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const respond = withNoStore;
  const sql = getDb(context.env);
  const slug = context.params.slug || "";
  const shop = await findShop(sql, slug);
  if (!shop) return respond(shopUnavailable());
  if (context.request.method === "GET") {
    return respond(json({
      business_name: shop.business_name, title: shop.title || "Gửi tài liệu cho cửa hàng", instructions: shop.instructions,
      max_file_mb: MAX_FILE_BYTES / 1024 / 1024, max_total_mb: MAX_TOTAL_BYTES / 1024 / 1024, max_files: MAX_FILES,
      allowed_extensions: ALLOWED_EXTENSIONS, categories: CATEGORIES,
      turnstile_site_key: turnstileConfig(context.env, context.request.url)?.siteKey || null,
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

  const name = String(form.get("name") || "").trim().slice(0, 120);
  if (name.length < 2) return validationError("name", "Vui lòng nhập họ tên");
  const phone = normalizePhone(form.get("phone"));
  if (!phone) return validationError("phone", "Vui lòng nhập số điện thoại hợp lệ để cửa hàng liên hệ lại");
  const category = CATEGORIES.includes(String(form.get("category"))) ? String(form.get("category")) : "other";
  const note = String(form.get("note") || "").trim().slice(0, 1000) || null;
  const files = form.getAll("file").filter(f => f instanceof File);
  if (!files.length) return validationError("file", "Vui lòng chọn ít nhất 1 file");
  if (files.length > MAX_FILES) return validationError("file", `Mỗi lần gửi tối đa ${MAX_FILES} file`);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) return validationError("file", `Tổng dung lượng tối đa ${MAX_TOTAL_BYTES / 1024 / 1024} MB mỗi lần gửi`);

  // Xác minh "không phải bot": Turnstile là chính; CAPTCHA hình là dự phòng khi Turnstile không dùng được.
  // Chỉ kiểm tra (và "đốt" token) sau khi thông tin đã đúng.
  const turnstile = turnstileConfig(env, request.url);
  const turnstileToken = String(form.get("cf-turnstile-response") || "");
  let fallback = false;
  if (turnstile && turnstileToken) {
    if (!await verifyTurnstile(turnstile, turnstileToken, request.headers.get("CF-Connecting-IP"))) {
      return errorJson("Chưa xác minh được. Mời bấm Gửi lần nữa.", 403, "TURNSTILE_FAILED");
    }
  } else {
    const pass = String(form.get("captcha") || "");
    const passInfo = tokenInfo(pass);
    const needCaptcha = () => errorJson("Mời bấm đúng hình để gửi", 403, "CAPTCHA_REQUIRED");
    if (!passInfo || !await checkPass(env.JWT_SECRET, slug, pass)) return needCaptcha();
    if (await countHit(sql, shop.tenant_id, `pass:${passInfo.nonce}`, passInfo.expiresAt) > 1) return needCaptcha();
    fallback = !!turnstile;
  }

  const ip = await clientBucket(request, shop.tenant_id);
  if (fallback && await countHit(sql, shop.tenant_id, `pic:${ip}`, windowStart(3600)) > FALLBACK_PER_IP_PER_HOUR) {
    return errorJson("Bạn gửi quá nhiều lần. Vui lòng thử lại sau hoặc liên hệ cửa hàng.", 429, "TOO_MANY_SUBMISSIONS");
  }
  if (await countHit(sql, shop.tenant_id, `ip:${ip}`, windowStart(3600)) > PER_IP_PER_HOUR
      || await countHit(sql, shop.tenant_id, "shop", windowStart(86400)) > PER_SHOP_PER_DAY) {
    return errorJson("Bạn gửi quá nhiều lần. Vui lòng thử lại sau hoặc liên hệ cửa hàng.", 429, "TOO_MANY_SUBMISSIONS");
  }
  if (Math.random() < 0.02) sql`DELETE FROM doc_upload_counters WHERE window_start < now() - interval '3 days'`.catch(() => {});

  const id = crypto.randomUUID();
  const code = submissionCode();
  // "processing" trong lúc đang nhận file để hộp thư không hiện phiếu dở dang.
  await sql`
    INSERT INTO doc_submissions (id, tenant_id, code, sender_name, sender_phone, category, note, status)
    VALUES (${id}, ${shop.tenant_id}, ${code}, ${name}, ${phone}, ${category}, ${note}, 'processing')
  `;
  const accepted = [];
  const rejected = [];
  for (const file of files) {
    let outcome;
    try {
      outcome = await storeDocument(sql, env, shop.tenant_id, file, {
        category, source: "portal", status: "pending", uploaderName: name, uploaderContact: phone, submissionId: id,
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
