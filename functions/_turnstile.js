// Cloudflare Turnstile cho link nhận file công khai. Chỉ bật khi đã đặt secret TURNSTILE_SECRET_KEY.
// Site key là khoá CÔNG KHAI (trình duyệt nào cũng thấy) nên để mặc định trong code; secret thì không bao giờ.
const DEFAULT_SITE_KEY = "0x4AAAAAAGToIVY0vZeyDS8h";
const DEFAULT_HOSTNAMES = "pos.schoolsai.work,pos.phanmemvangta.com";
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_ACTION = "public_upload";

/** null = chưa cấu hình, hoặc tên miền đang truy cập không nằm trong widget → dùng CAPTCHA hình. */
export function turnstileConfig(env, requestUrl) {
  if (!env.TURNSTILE_SECRET_KEY) return null;
  const hostnames = new Set(String(env.TURNSTILE_HOSTNAMES || DEFAULT_HOSTNAMES).split(",").map(h => h.trim()).filter(Boolean));
  if (!hostnames.has(new URL(requestUrl).hostname)) return null;
  return { secret: env.TURNSTILE_SECRET_KEY, siteKey: env.TURNSTILE_SITE_KEY || DEFAULT_SITE_KEY, hostnames };
}

/** Xác minh token với Cloudflare. Mọi trục trặc (mạng, HTTP lỗi, sai action / tên miền) đều là KHÔNG ĐẠT. */
export async function verifyTurnstile(config, token, remoteIp, fetcher = fetch) {
  if (typeof token !== "string" || !token || token.length > 2048 || !config?.hostnames.size) return false;
  const body = new URLSearchParams({ secret: config.secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  try {
    const res = await fetcher(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return false;
    const result = await res.json();
    const passed = result.success === true && result.action === TURNSTILE_ACTION && config.hostnames.has(result.hostname);
    if (!passed) console.warn(JSON.stringify({ event: "turnstile_rejected", errors: result["error-codes"], action: result.action, hostname: result.hostname }));
    return passed;
  } catch (error) {
    console.error(JSON.stringify({ event: "turnstile_unreachable", message: error?.message }));
    return false;
  }
}
