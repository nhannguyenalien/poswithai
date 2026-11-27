// Trang công khai, không cần đăng nhập:
//   /notice/<slug>               — danh sách thông báo của 1 cửa hàng
//   /notice/<slug>/<id>          — 1 thông báo
// Mỗi cửa hàng một trang riêng: không có trang gộp hay danh sách cửa hàng (/notice trả 404).
// Chỉ đọc bản đã đăng của cửa hàng đang hoạt động.
import { getDb } from "../_db.js";
import { asList, imageUrl } from "../_notices.js";
import { listPage, noticePage, notFoundPage } from "../_notice-page.js";

const PAGE_SIZE = 12;
const SLUG_RE = /^[a-z0-9-]{1,100}$/;
const ID_RE = /^[a-z0-9]{10}$/;

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=60" : "no-store",
      // Trang không chạy script nào; chỉ cho ảnh và khung video YouTube.
      "Content-Security-Policy": `default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  const url = new URL(request.url);
  const origin = url.origin;
  const [slug, id, ...extra] = [].concat(params.path || []).filter(Boolean);
  const missing = () => html(notFoundPage(), 404);
  if (!slug || extra.length || !SLUG_RE.test(slug) || (id && !ID_RE.test(id))) return missing();

  const sql = getDb(env);
  const [store] = await sql`SELECT id, name, slug FROM tenants WHERE slug = ${slug} AND status = 'active'`;
  if (!store) return missing();

  if (id) {
    const [notice] = await sql`
      SELECT id, title, body, images, videos, published_at FROM store_notices
      WHERE id = ${id} AND tenant_id = ${store.id} AND status = 'published'
    `;
    if (!notice) return missing();
    return html(noticePage({
      origin, store,
      notice: { ...notice, videos: asList(notice.videos) },
      images: asList(notice.images).map(key => imageUrl(origin, key)),
    }));
  }

  const page = Math.min(1000, Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1));
  const offset = (page - 1) * PAGE_SIZE;
  const limit = PAGE_SIZE + 1;   // lấy dư 1 dòng để biết còn trang sau
  const rows = await sql`
    SELECT id, title, body, images, videos, pinned, published_at FROM store_notices
    WHERE tenant_id = ${store.id} AND status = 'published'
    ORDER BY pinned DESC, published_at DESC, id
    LIMIT ${limit} OFFSET ${offset}
  `;
  const items = rows.slice(0, PAGE_SIZE).map(row => {
    const [first] = asList(row.images);
    return { ...row, cover: first ? imageUrl(origin, first) : null, video: asList(row.videos)[0] || null };
  });
  return html(listPage({ origin, store, items, page, hasNext: rows.length > PAGE_SIZE }));
}
