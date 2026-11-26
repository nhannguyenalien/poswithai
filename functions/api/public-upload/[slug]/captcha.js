// GET: lấy câu hỏi hình. POST {token, answer}: trả lời; đúng thì nhận "vé" để gửi file.
// Kiểm tra TRƯỚC khi tải file lên, nên bấm sai không phải tải lại file.
import { getDb, json, errorJson, handleOptions } from "../../../_db.js";
import { createChallenge, checkAnswer, createPass, tokenInfo } from "../../../_captcha.js";
import { findShop, shopUnavailable, withNoStore, clientBucket, countHit, windowStart } from "../../../_public-shop.js";

const ATTEMPTS_PER_IP_PER_HOUR = 60;

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const { request, env } = context;
  const slug = context.params.slug || "";
  const sql = getDb(env);
  const shop = await findShop(sql, slug);
  if (!shop) return withNoStore(shopUnavailable());
  if (request.method === "GET") return withNoStore(json(await createChallenge(env.JWT_SECRET, slug)));
  if (request.method !== "POST") return withNoStore(errorJson("Method not allowed", 405, "METHOD_NOT_ALLOWED"));

  let body;
  try { body = await request.json(); } catch { return withNoStore(errorJson("JSON không hợp lệ", 400, "INVALID_JSON")); }
  const info = tokenInfo(body.token);
  if (!info) return withNoStore(errorJson("Câu hỏi đã hết hạn, mời làm câu mới", 403, "CAPTCHA_EXPIRED"));
  const ip = await clientBucket(request, shop.tenant_id);
  if (await countHit(sql, shop.tenant_id, `captry:${ip}`, windowStart(3600)) > ATTEMPTS_PER_IP_PER_HOUR) {
    return withNoStore(errorJson("Bạn thử quá nhiều lần. Vui lòng đợi một lúc hoặc nhờ cửa hàng hỗ trợ.", 429, "TOO_MANY_ATTEMPTS"));
  }
  // Mỗi câu hỏi chỉ được trả lời một lần (đúng hay sai) → không dò đáp án được.
  if (await countHit(sql, shop.tenant_id, `cap:${info.nonce}`, info.expiresAt) > 1) {
    return withNoStore(errorJson("Câu hỏi đã dùng rồi, mời làm câu mới", 403, "CAPTCHA_EXPIRED"));
  }
  if (!await checkAnswer(env.JWT_SECRET, slug, body.token, body.answer)) {
    return withNoStore(errorJson("Chưa đúng hình, mời bấm lại", 403, "CAPTCHA_WRONG"));
  }
  return withNoStore(json({ pass: await createPass(env.JWT_SECRET, slug) }));
}
