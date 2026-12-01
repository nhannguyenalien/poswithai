// Link gửi file riêng của từng khách hàng: /gui#k.<mã khách>.<chữ ký>
// Không lưu token: chữ ký HMAC tính lại được từ JWT_SECRET, nên link dùng mãi, xem lại lúc nào
// cũng được và không cần bảng mới. "Đổi link" = tăng số phiên bản (lưu trong settings), link cũ hỏng.
const encoder = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_RE = /^k\.([ur])([A-Za-z0-9_-]{1,200})\.([A-Za-z0-9_-]{22})$/;

const toBase64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
function fromBase64url(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}

export const versionKey = customerId => `upload_link_ver:${customerId}`;
export const isCustomerToken = token => String(token || "").startsWith("k.");

async function signature(secret, tenantId, customerId, version) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(["customer-upload", tenantId, customerId, Number(version) || 0])));
  return toBase64url(new Uint8Array(mac).slice(0, 16));
}

export async function customerToken(secret, tenantId, customerId, version = 0) {
  // UUID được nén còn 22 ký tự để link ngắn, dễ gửi qua Zalo.
  const ref = UUID_RE.test(customerId)
    ? `u${toBase64url(Uint8Array.from(customerId.replace(/-/g, "").match(/../g), h => parseInt(h, 16)))}`
    : `r${toBase64url(encoder.encode(customerId))}`;
  return `k.${ref}.${await signature(secret, tenantId, customerId, version)}`;
}

/** Lấy id khách từ token (CHƯA xác thực chữ ký). null nếu sai định dạng. */
export function parseCustomerToken(token) {
  const match = TOKEN_RE.exec(String(token || ""));
  if (!match) return null;
  const [, kind, ref, sig] = match;
  try {
    const bytes = fromBase64url(ref);
    if (kind === "r") return { customerId: new TextDecoder("utf-8", { fatal: true }).decode(bytes), sig };
    if (bytes.length !== 16) return null;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    return { customerId: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"), sig };
  } catch { return null; }
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Xác thực token. Trả về cửa hàng + khách hàng, hoặc null. */
export async function findCustomerByToken(sql, secret, token) {
  const parsed = parseCustomerToken(token);
  if (!parsed) return null;
  const rows = await sql`
    SELECT c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, c.tenant_id,
           t.name AS business_name, s.value AS version
    FROM customers c
    JOIN tenants t ON t.id = c.tenant_id AND t.status = 'active'
    LEFT JOIN settings s ON s.tenant_id = c.tenant_id AND s.key = ${versionKey(parsed.customerId)}
    WHERE c.id = ${parsed.customerId}
  `;
  const found = rows[0];
  if (!found) return null;
  const expected = await signature(secret, found.tenant_id, found.customer_id, found.version);
  return sameText(expected, parsed.sig) ? found : null;
}
