// Thông báo cửa hàng: kiểm tra dữ liệu, nhận link YouTube, ảnh.
// Ảnh nằm trong kho văn bản (bucket private) dưới tiền tố notices/ và chỉ riêng tiền tố đó
// được phát công khai qua /notice-image/*.
import { s3DeleteObject } from "./_s3.js";
import { documentStorage } from "./_documents.js";
import { VIDEO_ID, parseYouTubeId } from "../public/js/youtube.js";

export { parseYouTubeId };

export const MAX_TITLE = 200;
export const MAX_BODY = 20000;
export const MAX_IMAGES = 10;
export const MAX_VIDEOS = 5;

export const imageKeyPattern = tenantId =>
  new RegExp(`^notices/${String(tenantId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[0-9a-f-]{36}\\.(jpg|png|webp)$`);

export const asList = value => (typeof value === "string" ? JSON.parse(value) : value || []);

export const imageUrl = (origin, key) => `${origin}/notice-image/${key.slice("notices/".length)}`;

/**
 * Làm sạch dữ liệu người dùng nhập. Ảnh chỉ nhận key thuộc đúng cửa hàng.
 * @returns {{ value: object } | { field: string, message: string }}
 */
export function normalizeNotice(input, tenantId) {
  const title = String(input?.title || "").replace(/\s+/g, " ").trim();
  if (!title) return { field: "title", message: "Nhập tiêu đề" };
  if (title.length > MAX_TITLE) return { field: "title", message: `Tiêu đề tối đa ${MAX_TITLE} ký tự` };
  const body = String(input.body || "").replace(/\r\n?/g, "\n").trim();
  if (body.length > MAX_BODY) return { field: "body", message: `Nội dung tối đa ${MAX_BODY} ký tự` };

  const pattern = imageKeyPattern(tenantId);
  const images = input.images ?? [];
  if (!Array.isArray(images) || images.some(key => typeof key !== "string" || !pattern.test(key))) {
    return { field: "images", message: "Danh sách ảnh không hợp lệ" };
  }
  if (images.length > MAX_IMAGES) return { field: "images", message: `Tối đa ${MAX_IMAGES} ảnh` };

  const links = input.videos ?? [];
  if (!Array.isArray(links)) return { field: "videos", message: "Danh sách video không hợp lệ" };
  const videos = [];
  for (const link of links.map(v => String(v).trim()).filter(Boolean)) {
    const id = VIDEO_ID.test(link) ? link : parseYouTubeId(link);
    if (!id) return { field: "videos", message: `Không phải link YouTube: ${link.slice(0, 80)}` };
    if (!videos.includes(id)) videos.push(id);
  }
  if (videos.length > MAX_VIDEOS) return { field: "videos", message: `Tối đa ${MAX_VIDEOS} video` };

  const status = input.status === "published" ? "published" : "draft";
  if (status === "published" && !body && !images.length && !videos.length) {
    return { field: "body", message: "Thêm nội dung, ảnh hoặc video trước khi đăng" };
  }
  return { value: { title, body, images: [...new Set(images)], videos, status, pinned: input.pinned === true } };
}

/** Xoá ảnh không còn thông báo nào dùng. Lỗi storage không làm hỏng thao tác chính. */
export async function deleteUnusedImages(sql, env, tenantId, keys) {
  const storage = documentStorage(env);
  if (!storage.ready) return;
  for (const key of keys) {
    try {
      const used = await sql`SELECT 1 FROM store_notices WHERE tenant_id = ${tenantId} AND images @> ${JSON.stringify([key])}::jsonb LIMIT 1`;
      if (!used.length) await s3DeleteObject(storage.cfg, key);
    } catch (error) {
      console.error(JSON.stringify({ event: "notice_image_delete_failed", key, message: error?.message }));
    }
  }
}

/** Dạng trả về cho trang quản lý. */
export function shapeNotice(row, storeSlug, origin) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    images: asList(row.images).map(key => ({ key, url: imageUrl(origin, key) })),
    videos: asList(row.videos),
    status: row.status,
    pinned: row.pinned,
    published_at: row.published_at,
    updated_at: row.updated_at,
    url: `${origin}/notice/${storeSlug}/${row.id}`,
  };
}
