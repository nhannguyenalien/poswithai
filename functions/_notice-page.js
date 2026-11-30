// Dựng HTML phía server cho trang thông báo công khai: link gửi qua Zalo/Facebook có sẵn
// tiêu đề + ảnh xem trước, và trang không cần JavaScript.
import { parseYouTubeId } from "../public/js/youtube.js";
import { NOTICE_STYLE } from "./_notice-style.js";

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ESCAPES[c]);

const youtubeThumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

export const videoEmbed = id => `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${escapeHtml(id)}" title="Video YouTube" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;

/** Chữ thường → HTML an toàn, link http(s) bấm được. */
function linkify(line) {
  return line.split(/(https?:\/\/[^\s<>"']+)/g).map((part, index) => {
    if (index % 2 === 0) return escapeHtml(part);
    const url = part.replace(/[.,;:!?)\]]+$/, "");          // dấu câu cuối câu không thuộc link
    return `<a href="${escapeHtml(url)}" target="_blank" rel="nofollow noopener noreferrer">${escapeHtml(url)}</a>${escapeHtml(part.slice(url.length))}`;
  }).join("");
}

/** Dòng trống = sang đoạn; dòng chỉ có link YouTube = chèn video. */
export function renderBody(body) {
  const blocks = [];
  let lines = [];
  const flush = () => {
    if (lines.length) blocks.push(`<p>${lines.map(linkify).join("<br>")}</p>`);
    lines = [];
  };
  for (const raw of String(body || "").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    const video = /^\S+$/.test(line.trim()) ? parseYouTubeId(line) : null;
    if (video) { flush(); blocks.push(videoEmbed(video)); } else lines.push(line);
  }
  flush();
  return blocks.join("\n");
}

export function excerpt(body, length = 160) {
  const text = String(body || "").split("\n").filter(line => !parseYouTubeId(line)).join(" ").replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

export const formatDate = value => new Date(value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: "long", year: "numeric" });
const dateTag = value => `<time datetime="${new Date(value).toISOString()}">${formatDate(value)}</time>`;

// Mỗi cửa hàng có một tông màu tươi riêng, cố định theo slug.
// [màu chữ/nút (đủ tương phản trên nền sáng), màu tươi trang trí, nền đầu trang từ, đến]
const THEMES = [
  ["#b45309", "#f59e0b", "#fff1bd", "#ffd3a1"], ["#0f766e", "#14b8a6", "#c6fbee", "#bde5ff"],
  ["#1d4ed8", "#3b82f6", "#d6e8ff", "#d4d4ff"], ["#7c3aed", "#a78bfa", "#e9e2ff", "#ffd3ec"],
  ["#d0104c", "#ff5c85", "#ffdbe4", "#ffe4bd"], ["#15803d", "#22c55e", "#d2f9dd", "#fff6b8"],
  ["#0e7490", "#06b6d4", "#c9f7fd", "#e0fbb4"], ["#c2410c", "#fb923c", "#ffe6cc", "#ffd0d6"],
];
export function storeTheme(slug) {
  let hash = 0;
  for (const char of String(slug || "")) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return THEMES[hash % THEMES.length];
}

/** Chữ viết tắt của 2 từ cuối trong tên: "Tiệm Vàng Kim Phát" → "KP". */
export function initials(name) {
  const words = String(name || "").match(/[\p{L}\p{N}]+/gu) || [];
  return words.slice(-2).map(word => Array.from(word)[0]).join("").toUpperCase() || "★";
}

const avatar = name => `<span class="avatar" aria-hidden="true">${escapeHtml(initials(name))}</span>`;

function layout({ title, description, image, url, slug, content }) {
  const meta = (property, value) => (value ? `<meta property="${property}" content="${escapeHtml(value)}">` : "");
  const [main, bright, from, to] = storeTheme(slug);
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="${from}">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${url ? `<link rel="canonical" href="${escapeHtml(url)}">` : ""}
${meta("og:type", "article")}${meta("og:title", title)}${meta("og:description", description)}${meta("og:url", url)}${meta("og:image", image)}
<style>${NOTICE_STYLE}</style>
</head>
<body style="--a:${main};--b:${bright};--h1:${from};--h2:${to}">
${content}
</body>
</html>`;
}

function card(path, item, featured) {
  const image = item.cover || (item.video && youtubeThumb(item.video));
  // Thẻ nổi bật không có ảnh thì chỉ hiện chữ; thẻ trong lưới luôn có khung ảnh cho đều.
  const media = image || !featured
    ? `<div class="media${image ? "" : " blank"}">${image ? `<img src="${escapeHtml(image)}" alt=""${featured ? "" : ` loading="lazy"`}>` : `<span aria-hidden="true">📣</span>`}${item.video ? `<i class="play" role="img" aria-label="Có video"></i>` : ""}</div>`
    : "";
  const text = excerpt(item.body, featured ? 220 : 120);
  return `<a class="card item${featured ? " featured" : ""}${media ? "" : " textonly"}" href="${escapeHtml(path)}/${escapeHtml(item.id)}">
${media}
<div class="info">
<div class="meta">${item.pinned ? `<span class="pill">📌&ensp;Ghim</span>` : ""}${dateTag(item.published_at)}</div>
<h2>${escapeHtml(item.title)}</h2>
${text ? `<p>${escapeHtml(text)}</p>` : ""}
${featured ? `<span class="more">Xem chi tiết →</span>` : ""}
</div>
</a>`;
}

/** Danh sách thông báo của một cửa hàng. Trang đầu làm nổi bật bài trên cùng. */
export function listPage({ origin, store, items, page, hasNext }) {
  const path = `/notice/${store.slug}`;
  const featured = page === 1 ? items[0] : null;
  const rest = featured ? items.slice(1) : items;
  const pager = page > 1 || hasNext ? `<nav class="pager">
${page > 1 ? `<a class="button" href="${escapeHtml(path)}?page=${page - 1}">← Mới hơn</a>` : "<span></span>"}
<span class="muted">Trang ${page}</span>
${hasNext ? `<a class="button" href="${escapeHtml(path)}?page=${page + 1}">Cũ hơn →</a>` : "<span></span>"}
</nav>` : "";
  const content = `<header class="hero"><div class="hero-in">
${avatar(store.name)}
<div><h1>${escapeHtml(store.name)}</h1><p>Bảng tin &amp; thông báo của cửa hàng</p></div>
</div></header>
<main class="wrap list">
${featured ? card(path, featured, true) : ""}
${rest.length ? `${featured ? `<h3 class="section">Thông báo khác</h3>` : ""}<div class="grid">${rest.map(item => card(path, item, false)).join("\n")}</div>` : ""}
${items.length ? "" : `<div class="card empty"><span aria-hidden="true">📭</span><h2>Chưa có thông báo nào</h2><p class="muted">Cửa hàng sẽ đăng tin mới tại đây. Bạn ghé lại sau nhé.</p></div>`}
${pager}
</main>
<footer>Trang thông báo của ${escapeHtml(store.name)}</footer>`;
  return layout({
    title: `Thông báo — ${store.name}`,
    description: `Thông báo mới nhất từ ${store.name}`,
    image: items[0]?.cover,
    url: `${origin}${path}`,
    slug: store.slug,
    content,
  });
}

export function noticePage({ origin, store, notice, images }) {
  const path = `/notice/${store.slug}`;
  const [cover, ...rest] = images;
  const gallery = rest.map((src, i) => `<a href="${escapeHtml(src)}" target="_blank" rel="noopener"><img src="${escapeHtml(src)}" alt="${escapeHtml(notice.title)} — ảnh ${i + 2}" loading="lazy"></a>`).join("");
  const content = `<header class="hero slim"><div class="hero-in">
<a class="brand" href="${escapeHtml(path)}">${avatar(store.name)}<span><strong>${escapeHtml(store.name)}</strong><small>← Tất cả thông báo</small></span></a>
</div></header>
<main class="wrap post">
<article class="card">
${cover ? `<a class="cover" href="${escapeHtml(cover)}" target="_blank" rel="noopener"><img src="${escapeHtml(cover)}" alt="${escapeHtml(notice.title)}"></a>` : ""}
<div class="body">
<div class="meta">${dateTag(notice.published_at)}</div>
<h1>${escapeHtml(notice.title)}</h1>
<div class="prose">
${renderBody(notice.body)}
${notice.videos.map(videoEmbed).join("\n")}
</div>
${gallery ? `<div class="gallery">${gallery}</div>` : ""}
</div>
</article>
<div class="back"><a class="button primary" href="${escapeHtml(path)}">Xem thêm thông báo của cửa hàng</a></div>
</main>
<footer>Trang thông báo của ${escapeHtml(store.name)}</footer>`;
  return layout({
    title: `${notice.title} — ${store.name}`,
    description: excerpt(notice.body) || `Thông báo từ ${store.name}`,
    image: cover || (notice.videos[0] && youtubeThumb(notice.videos[0])),
    url: `${origin}${path}/${notice.id}`,
    slug: store.slug,
    content,
  });
}

export function notFoundPage() {
  return layout({
    title: "Không tìm thấy thông báo",
    description: "Thông báo không tồn tại hoặc đã được gỡ.",
    slug: "",
    content: `<main class="wrap solo"><div class="card empty"><span aria-hidden="true">🔍</span><h2>Không tìm thấy</h2><p class="muted">Thông báo không tồn tại hoặc đã được gỡ. Vui lòng dùng link thông báo do cửa hàng gửi.</p></div></main>`,
  });
}
