// CAPTCHA đơn giản cho người lớn tuổi: "Bấm vào hình CON CÁ" — một lần chạm, không phải gõ chữ.
// Không lưu phiên: câu hỏi được ký HMAC; mỗi câu chỉ trả lời được MỘT lần (đúng hay sai),
// nên bot không thể thử lần lượt 6 hình trên cùng một câu.
const PICTURES = [
  ["🐟", "con cá"], ["🐓", "con gà"], ["🐘", "con voi"], ["🌸", "bông hoa"], ["🌳", "cái cây"], ["🍌", "quả chuối"],
  ["🏠", "ngôi nhà"], ["🚗", "xe ô tô"], ["☂️", "cái ô (dù)"], ["⭐", "ngôi sao"], ["⏰", "đồng hồ"], ["🔑", "chìa khoá"],
];
export const CHALLENGE_TTL = 10 * 60;   // giây: đủ cho người thao tác chậm
export const PASS_TTL = 30 * 60;
const OPTION_COUNT = 6;

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const randomInt = max => crypto.getRandomValues(new Uint32Array(1))[0] % max;
const now = () => Math.floor(Date.now() / 1000);

async function sign(secret, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`captcha:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function split(token) {
  const m = /^([0-9a-f]{24})\.(\d{10})\.([0-9a-f]{64})$/.exec(String(token || ""));
  return m ? { nonce: m[1], exp: Number(m[2]), mac: m[3] } : null;
}

export async function createChallenge(secret, scope) {
  const pool = [...PICTURES];
  const picks = Array.from({ length: OPTION_COUNT }, () => pool.splice(randomInt(pool.length), 1)[0]);
  const options = picks.map(([emoji, name]) => ({ id: randomHex(6), emoji, name }));
  const answer = options[randomInt(options.length)];
  const nonce = randomHex(12);
  const exp = now() + CHALLENGE_TTL;
  const mac = await sign(secret, `q|${scope}|${nonce}|${exp}|${answer.id}`);
  // Không trả tên hình kèm từng lựa chọn: chỉ trả tên hình cần bấm.
  return { question: answer.name, options: options.map(({ id, emoji }) => ({ id, emoji })), token: `${nonce}.${exp}.${mac}` };
}

/** Thông tin để "đốt" mã dùng một lần (gọi TRƯỚC khi kiểm tra đáp án). null nếu mã hỏng hoặc hết hạn. */
export function tokenInfo(token) {
  const t = split(token);
  return t && t.exp >= now() ? { nonce: t.nonce, expiresAt: new Date(t.exp * 1000).toISOString() } : null;
}

export async function checkAnswer(secret, scope, token, answerId) {
  const t = split(token);
  if (!t || t.exp < now()) return false;
  return safeEqual(t.mac, await sign(secret, `q|${scope}|${t.nonce}|${t.exp}|${String(answerId)}`));
}

/** Vé "đã qua kiểm tra", đính kèm khi gửi file (cũng chỉ dùng một lần). */
export async function createPass(secret, scope) {
  const nonce = randomHex(12);
  const exp = now() + PASS_TTL;
  return `${nonce}.${exp}.${await sign(secret, `p|${scope}|${nonce}|${exp}`)}`;
}

export async function checkPass(secret, scope, token) {
  const t = split(token);
  if (!t || t.exp < now()) return false;
  return safeEqual(t.mac, await sign(secret, `p|${scope}|${t.nonce}|${t.exp}`));
}
