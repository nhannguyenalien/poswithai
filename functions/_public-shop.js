// Dùng chung cho các route /api/public-upload/*: tìm cửa hàng theo slug, đếm giới hạn tần suất.
import { errorJson } from "./_db.js";
import { sha256Hex } from "./_auth.js";

const SLUG_RE = /^[a-z0-9]{8,40}$/;
export const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function findShop(sql, slug) {
  if (!SLUG_RE.test(slug || "")) return null;
  const rows = await sql`
    SELECT l.tenant_id, l.enabled, l.title, l.instructions, t.name AS business_name
    FROM doc_shop_links l JOIN tenants t ON t.id = l.tenant_id WHERE l.slug = ${slug}
  `;
  return rows[0]?.enabled ? rows[0] : null;
}

export const shopUnavailable = () => errorJson("Link nhận tài liệu không tồn tại hoặc đang tạm đóng. Vui lòng liên hệ cửa hàng.", 404, "SHOP_LINK_UNAVAILABLE");

export function withNoStore(response) {
  for (const [k, v] of Object.entries(NO_STORE)) response.headers.set(k, v);
  return response;
}

/** Chỉ lưu băm của địa chỉ IP (kèm id cửa hàng). */
export async function clientBucket(request, tenantId) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return (await sha256Hex(`${tenantId}:${ip}`)).slice(0, 32);
}

/** Tăng bộ đếm (nguyên tử) tại mốc `windowStart` và trả giá trị mới. */
export async function countHit(sql, tenantId, bucket, windowStart) {
  const rows = await sql`
    INSERT INTO doc_upload_counters (tenant_id, bucket, window_start, hits) VALUES (${tenantId}, ${bucket}, ${windowStart}, 1)
    ON CONFLICT (tenant_id, bucket, window_start) DO UPDATE SET hits = doc_upload_counters.hits + 1
    RETURNING hits
  `;
  return rows[0].hits;
}

export const windowStart = seconds => new Date(Math.floor(Date.now() / (seconds * 1000)) * seconds * 1000).toISOString();
