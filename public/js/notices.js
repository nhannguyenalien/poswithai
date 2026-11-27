import { api } from "./api.js?v=20261124c";
import { requireLogin } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261127a";
import { compressImage } from "./image-compress.js?v=20261123d";
import { parseYouTubeId } from "./youtube.js?v=20261127a";

requireLogin();
initSidebar();

const $ = id => document.getElementById(id);
const MAX_IMAGES = 10;
const state = { page: 1, editing: null, images: [], uploading: false, saving: false, snapshot: "" };

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}
function say(text, kind = "info") {
  const box = $("message");
  box.className = `alert alert-${kind}`; box.textContent = text; box.hidden = !text;
  if (text && kind === "success") setTimeout(() => { if (box.textContent === text) box.hidden = true; }, 6000);
}
const fail = error => say(error?.message || String(error), "danger");
const fmtDate = v => new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
const youtubeThumb = id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

async function copy(text) {
  try { await navigator.clipboard.writeText(text); say("Đã sao chép link", "success"); }
  catch { prompt("Sao chép link:", text); }
}

// ── Danh sách ────────────────────────────────────────────────────────────────
function card(item) {
  const published = item.status === "published";
  const cover = item.images[0]?.url || (item.videos[0] && youtubeThumb(item.videos[0]));
  return h("div", { class: "card mb-2" }, h("div", { class: "card-body d-flex gap-3 flex-wrap" },
    cover ? h("img", { class: "n-thumb", src: cover, alt: "", loading: "lazy" }) : h("div", { class: "n-thumb", "aria-hidden": "true" }, "📣"),
    h("div", { class: "flex-fill", style: "min-width:200px" },
      h("div", { class: "h3 mb-1 text-break" }, item.pinned ? "📌 " : "", item.title),
      h("div", { class: "d-flex flex-wrap gap-2 align-items-center text-secondary" },
        h("span", { class: `badge bg-${published ? "green" : "secondary"}-lt` }, published ? "Đang đăng" : "Nháp"),
        h("span", {}, published ? `Đăng ${fmtDate(item.published_at)}` : `Sửa ${fmtDate(item.updated_at)}`),
        item.images.length ? h("span", {}, `${item.images.length} ảnh`) : null,
        item.videos.length ? h("span", {}, `${item.videos.length} video`) : null)),
    h("div", { class: "btn-list align-self-center" },
      published ? h("a", { class: "btn btn-sm", href: item.url, target: "_blank", rel: "noopener" }, "Xem") : null,
      published ? h("button", { class: "btn btn-sm", onclick: () => copy(item.url) }, "Sao chép link") : null,
      h("button", { class: "btn btn-sm btn-primary", onclick: () => openEditor(item) }, "Sửa"),
      h("button", { class: "btn btn-sm btn-outline-danger", onclick: () => remove(item) }, "Xoá"))));
}

async function load() {
  try {
    const data = await api.get(`/api/notices?page=${state.page}&limit=20`);
    if (!data.items.length && state.page > 1) { state.page--; return load(); }
    $("store-url").textContent = data.store_url; $("store-open").href = data.store_url; $("store-card").hidden = false;
    $("store-copy").onclick = () => copy(data.store_url);
    $("list").replaceChildren(...(data.items.length ? data.items.map(card)
      : [h("div", { class: "card" }, h("div", { class: "card-body text-center text-secondary py-5" }, "Chưa có thông báo nào. Bấm “Viết thông báo” để bắt đầu."))]));
    $("page").textContent = `Trang ${data.page} • ${data.total} thông báo`;
    $("prev").disabled = data.page <= 1; $("next").disabled = data.page * data.limit >= data.total;
  } catch (error) { fail(error); }
}
$("prev").onclick = () => { state.page--; load(); };
$("next").onclick = () => { state.page++; load(); };

async function remove(item) {
  if (!confirm(`Xoá hẳn thông báo “${item.title}” cùng ảnh của nó? Không khôi phục được.`)) return;
  try { await api.delete(`/api/notices/${encodeURIComponent(item.id)}`); say("Đã xoá thông báo", "success"); await load(); }
  catch (error) { fail(error); }
}

// ── Soạn thông báo ───────────────────────────────────────────────────────────
const videoLines = () => $("f-videos").value.split("\n").map(v => v.trim()).filter(Boolean);
const formValues = () => ({
  title: $("f-title").value, body: $("f-body").value, pinned: $("f-pinned").checked,
  images: state.images.map(i => i.key), videos: videoLines(),
});

function renderImages() {
  $("f-images").replaceChildren(...state.images.map((image, index) => h("div", { class: `img-tile${index === 0 ? " cover" : ""}` },
    h("img", { src: image.url, alt: `Ảnh ${index + 1}` }),
    h("div", { class: "d-flex justify-content-between align-items-center mt-1" },
      index === 0 ? h("span", { class: "badge bg-blue-lt" }, "Ảnh bìa")
        : h("button", { type: "button", class: "btn btn-sm", onclick: () => { state.images.splice(index, 1); state.images.unshift(image); renderImages(); } }, "Làm bìa"),
      h("button", { type: "button", class: "btn btn-sm btn-outline-danger", "aria-label": `Bỏ ảnh ${index + 1}`, onclick: () => { state.images.splice(index, 1); renderImages(); } }, "✕")))));
}

function renderVideos() {
  $("f-video-preview").replaceChildren(...videoLines().map(line => {
    const id = parseYouTubeId(line) || (/^[A-Za-z0-9_-]{11}$/.test(line) ? line : null);
    return id ? h("img", { src: youtubeThumb(id), alt: "Xem trước video" })
      : h("div", { class: "text-danger w-100" }, `Không phải link YouTube: ${line}`);
  }));
}
$("f-videos").addEventListener("input", renderVideos);

function setBusy() {
  const busy = state.uploading || state.saving;
  $("f-draft").disabled = busy; $("f-publish").disabled = busy;
}

function openEditor(item = null) {
  state.editing = item;
  state.images = item ? [...item.images] : [];
  $("form").reset();
  $("edit-title").textContent = item ? "Sửa thông báo" : "Viết thông báo";
  $("f-title").value = item?.title || "";
  $("f-body").value = item?.body || "";
  $("f-pinned").checked = !!item?.pinned;
  $("f-videos").value = (item?.videos || []).map(id => `https://youtu.be/${id}`).join("\n");
  $("f-msg").textContent = ""; $("f-uploading").textContent = "";
  $("f-draft").textContent = item?.status === "published" ? "Gỡ xuống (về nháp)" : "Lưu nháp";
  $("f-publish").textContent = item?.status === "published" ? "Lưu thay đổi" : "Đăng công khai";
  renderImages(); renderVideos(); setBusy();
  state.snapshot = JSON.stringify(formValues());
  $("dlg-edit").showModal();
}
$("btn-new").onclick = () => openEditor();

function closeEditor() {
  if (state.saving || state.uploading) return;
  if (JSON.stringify(formValues()) !== state.snapshot && !confirm("Bỏ các thay đổi chưa lưu?")) return;
  $("dlg-edit").close();
}
$("f-cancel").onclick = closeEditor;
$("dlg-edit").addEventListener("cancel", e => { e.preventDefault(); closeEditor(); });   // phím Esc

$("f-files").addEventListener("change", async e => {
  const files = [...e.target.files];
  e.target.value = "";
  const room = MAX_IMAGES - state.images.length;
  const errors = files.length > room ? [`Chỉ thêm được ${Math.max(0, room)} ảnh nữa (tối đa ${MAX_IMAGES}).`] : [];
  state.uploading = true; setBusy();
  $("f-files").disabled = true;
  for (const [index, original] of files.slice(0, room).entries()) {
    $("f-uploading").textContent = `Đang tải ảnh ${index + 1}/${Math.min(files.length, room)}…`;
    try {
      const { file, error } = await compressImage(original, { targetBytes: 500 * 1024 });
      if (error) throw new Error("máy này không đọc được ảnh, hãy dùng JPG hoặc PNG");
      const form = new FormData();
      form.append("image", file);
      state.images.push(await api.upload("/api/notices/images", form));
      renderImages();
    } catch (error) { errors.push(`${original.name}: ${error.message}`); }
  }
  state.uploading = false; setBusy();
  $("f-files").disabled = false;
  $("f-uploading").textContent = "";
  $("f-msg").textContent = errors.join(" ");
});

$("form").addEventListener("submit", async e => {
  e.preventDefault();
  if (state.saving || state.uploading) return;
  // Bấm Enter trong ô tiêu đề thì chỉ lưu nháp, không vô tình đăng công khai.
  const status = e.submitter?.value || state.editing?.status || "draft";
  state.saving = true; setBusy(); $("f-msg").textContent = "";
  try {
    const payload = { ...formValues(), status };
    if (state.editing) await api.put(`/api/notices/${encodeURIComponent(state.editing.id)}`, payload);
    else { await api.post("/api/notices", payload); state.page = 1; }
    $("dlg-edit").close();
    say(status === "published" ? "Đã đăng thông báo" : "Đã lưu nháp", "success");
    await load();
  } catch (error) { $("f-msg").textContent = error.message; }
  finally { state.saving = false; setBusy(); }
});
$("f-title").addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });

load();
