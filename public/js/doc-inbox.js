import { api } from "./api.js?v=20261124c";
import { requireLogin, getAuthHeaders } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261127a";
import { CATEGORY_LABELS, REF_TYPE_LABELS, formatSize } from "./documents-format.js?v=20261126a";
import { drawQr, printQrSheet } from "./qr.js?v=20261126a";
import { openCustomerPicker } from "./customer-link.js?v=20261130c";

requireLogin();
initSidebar();

const $ = id => document.getElementById(id);
const LABELS = { ...CATEGORY_LABELS, form: "Phiếu đã ký" };
const STATUS = { new: ["Chờ duyệt", "orange"], filed: ["Đã lưu", "green"], rejected: ["Từ chối", "red"], spam: ["Spam", "secondary"] };
const fmtDate = v => new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
const state = { page: 1, status: "new", seq: 0, link: null };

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
function say(text, kind = "info", link = null) {
  const box = $("message");
  box.className = `alert alert-${kind}`; box.textContent = text; box.hidden = !text;
  if (link) box.append(" ", h("a", { href: link.href, class: "alert-link" }, link.label));
  if (text && kind === "success") setTimeout(() => { if (box.textContent.startsWith(text)) box.hidden = true; }, 8000);
}
const fail = error => say(error?.message || String(error), "danger");
for (const dlg of document.querySelectorAll("dialog")) dlg.addEventListener("click", e => { if (e.target.closest("[data-close]") || e.target === dlg) dlg.close(); });

// ── File: xem + ảnh thu nhỏ (file private, tải kèm token) ─────────────────────
const thumbUrls = new Set();
async function fetchBlob(file) {
  const res = await fetch(`/api/documents/${encodeURIComponent(file.id)}/file?inline=1`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Lỗi ${res.status}`);
  return res.blob();
}
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    const file = entry.target.file;
    fetchBlob(file).then(blob => { const url = URL.createObjectURL(blob); thumbUrls.add(url); entry.target.replaceChildren(h("img", { src: url, alt: file.file_name })); }).catch(() => {});
  }
});
let viewerUrl = null;
$("dlg-viewer").addEventListener("close", () => { if (viewerUrl) URL.revokeObjectURL(viewerUrl); viewerUrl = null; $("viewer-body").replaceChildren(); });
async function view(file) {
  const body = $("viewer-body");
  body.replaceChildren(h("p", { class: "p-3" }, "Đang tải…"));
  $("v-title").textContent = file.file_name;
  $("v-download").removeAttribute("href");
  $("dlg-viewer").showModal();
  try {
    const blob = await fetchBlob(file);
    viewerUrl = URL.createObjectURL(blob);
    $("v-download").href = viewerUrl; $("v-download").setAttribute("download", file.file_name);
    body.replaceChildren(file.mime_type.startsWith("image/") ? h("img", { src: viewerUrl, alt: file.file_name })
      : file.mime_type === "application/pdf" ? h("iframe", { src: viewerUrl, title: file.file_name })
      : h("p", { class: "p-3" }, "Loại file này không xem trước được. Bấm “Tải về”."));
  } catch (error) { body.replaceChildren(h("p", { class: "p-3 text-danger" }, error.message)); }
}

// ── Danh sách phiếu gửi ──────────────────────────────────────────────────────
function card(item) {
  const [label, color] = STATUS[item.status] || [item.status, "secondary"];
  const selectable = item.status === "new" || item.status === "rejected";
  const checks = new Map();
  const tiles = item.files.map(file => {
    const thumb = h("div", { class: "thumb", title: "Bấm để xem", onclick: () => view(file) }, h("span", { class: "text-secondary small fw-bold" }, file.file_name.split(".").pop().toUpperCase()));
    if (file.mime_type.startsWith("image/")) { thumb.file = file; observer.observe(thumb); }
    const check = selectable ? h("input", { type: "checkbox", class: "form-check-input", checked: true, "aria-label": `Chọn ${file.file_name}` }) : null;
    if (check) checks.set(file.id, check);
    return h("div", { class: "file-tile" }, thumb,
      h("label", { class: "d-flex gap-1 align-items-center mt-1" }, check, h("span", { class: "name", title: file.file_name }, file.file_name)),
      h("div", { class: "text-secondary small" }, formatSize(Number(file.size_bytes))));
  });
  const chosen = () => item.files.filter(f => !checks.has(f.id) || checks.get(f.id).checked);

  const actions = h("div", { class: "btn-list mt-3" });
  if (item.status === "new") actions.append(
    h("button", { class: "btn btn-success", onclick: () => openAccept(item, chosen()) }, "✓ Duyệt & lưu"),
    h("button", { class: "btn btn-outline-danger", onclick: () => openReject(item) }, "Từ chối"),
    h("button", { class: "btn btn-ghost-secondary", onclick: () => markSpam(item) }, "Spam (xoá hẳn)"));
  if (item.status === "rejected") actions.append(
    h("button", { class: "btn", onclick: () => openAccept(item, chosen()) }, "Duyệt lại & lưu"),
    h("button", { class: "btn btn-ghost-secondary", onclick: () => markSpam(item) }, "Spam (xoá hẳn)"));

  return h("div", { class: "card mb-3" }, h("div", { class: "card-body" },
    h("div", { class: "d-flex flex-wrap justify-content-between gap-2" },
      h("div", {},
        h("div", { class: "h3 mb-1" }, item.sender_name, " ", item.sender_phone ? h("a", { href: `tel:${item.sender_phone}`, class: "fs-4 fw-normal ms-1" }, item.sender_phone) : null),
        h("div", { class: "text-secondary" }, `${item.code} • ${LABELS[item.category] || item.category} • ${fmtDate(item.created_at)}`)),
      h("span", { class: `badge bg-${color}-lt align-self-start` }, label)),
    item.note ? h("div", { class: "mt-2", style: "white-space:pre-line" }, item.note) : null,
    item.status === "new" && item.customer_id ? h("div", { class: "mt-2" }, h("span", { class: "badge bg-green-lt" }, `Gửi qua link riêng: ${item.customer_name}`)) : null,
    item.status === "new" && !item.customer_id && item.match_name ? h("div", { class: "mt-2" }, h("span", { class: "badge bg-blue-lt" }, `Trùng SĐT với khách: ${item.match_name}`)) : null,
    item.status === "filed" ? h("div", { class: "mt-2" }, "Khách: ", item.customer_name || "—", item.dossier_id ? [" • Hồ sơ: ", h("a", { href: `/documents.html?dossier=${encodeURIComponent(item.dossier_id)}` }, `${item.dossier_code} — ${item.dossier_name}`)] : " • Lưu lẻ (không vào hồ sơ)") : null,
    item.status === "rejected" && item.review_note ? h("div", { class: "mt-2 text-danger" }, `Lý do: ${item.review_note}`) : null,
    h("div", { class: "d-flex flex-wrap gap-3 mt-3" }, tiles.length ? tiles : h("span", { class: "text-secondary" }, "Không còn file")),
    actions));
}

async function load() {
  const seq = ++state.seq;
  const params = new URLSearchParams({ page: state.page, limit: 10, status: state.status, q: $("q").value });
  try {
    const data = await api.get(`/api/doc-submissions?${params}`);
    if (seq !== state.seq) return;
    observer.disconnect();
    for (const url of thumbUrls) URL.revokeObjectURL(url);
    thumbUrls.clear();
    $("list").replaceChildren(...(data.items.length ? data.items.map(card) : [h("div", { class: "card" }, h("div", { class: "card-body text-center text-secondary py-5" }, state.status === "new" ? "Không có phiếu nào chờ duyệt 🎉" : "Không có phiếu phù hợp"))]));
    $("page").textContent = `Trang ${data.page} • ${data.total} phiếu`;
    $("prev").disabled = data.page <= 1; $("next").disabled = data.page * data.limit >= data.total;
    $("n-new").textContent = data.counts.new || 0; $("n-new").hidden = !data.counts.new;
  } catch (error) { fail(error); }
}
$("search").onsubmit = e => { e.preventDefault(); state.page = 1; load(); };
$("prev").onclick = () => { state.page--; load(); };
$("next").onclick = () => { state.page++; load(); };
$("views").addEventListener("click", e => {
  const btn = e.target.closest("[data-status]"); if (!btn) return;
  state.status = btn.dataset.status; state.page = 1;
  for (const b of $("views").querySelectorAll("[data-status]")) b.classList.toggle("active", b === btn);
  load();
});

async function act(item, body) { return api.post(`/api/doc-submissions/${encodeURIComponent(item.id)}`, body); }
async function markSpam(item) {
  if (!confirm(`Xoá hẳn ${item.files.length} file của phiếu ${item.code} (${item.sender_name})? Không khôi phục được.`)) return;
  try { await act(item, { action: "spam" }); say("Đã xoá phiếu spam", "success"); await load(); } catch (error) { fail(error); }
}
let rejecting = null;
function openReject(item) { rejecting = item; $("r-summary").textContent = `${item.code} • ${item.sender_name}`; $("r-note").value = ""; $("dlg-reject").showModal(); }
$("form-reject").addEventListener("submit", async e => {
  e.preventDefault();
  try { await act(rejecting, { action: "reject", note: $("r-note").value }); $("dlg-reject").close(); say("Đã từ chối", "success"); await load(); }
  catch (error) { fail(error); }
});

// ── Duyệt & lưu ──────────────────────────────────────────────────────────────
let accepting = null;
const picker = new Map();   // nhãn gợi ý → id khách
for (const type of ["other", "order", "gold_order", "gold_invoice", "contract"]) $("a-type").append(h("option", { value: type }, type === "other" ? "Không có danh sách giấy tờ" : `Mẫu: ${REF_TYPE_LABELS[type]}`));

function customerRadio(value, label, checked) {
  return h("label", { class: "form-check" }, h("input", { class: "form-check-input", type: "radio", name: "customer", value, checked }), h("span", { class: "form-check-label" }, label));
}
const radio = name => document.querySelector(`input[name="${name}"]:checked`)?.value;

function selectedCustomerId() {
  const choice = radio("customer");
  if (choice === "match") return accepting.item.match_id;
  if (choice === "other") return picker.get($("a-customer-search").value.trim()) || null;
  return choice === "current" ? accepting.item.customer_id : null;
}
async function loadDossiers() {
  const params = new URLSearchParams({ limit: 50, status: "open", q: $("a-dossier-search").value.trim() });
  const customer = selectedCustomerId();
  if (customer && !$("a-dossier-search").value.trim()) params.set("customer_id", customer);
  try {
    const data = await api.get(`/api/dossiers?${params}`);
    $("a-dossier").replaceChildren(h("option", { value: "" }, data.items.length ? "— Chọn hồ sơ —" : "Không thấy hồ sơ, hãy gõ để tìm"),
      ...data.items.map(d => h("option", { value: d.id }, `${d.code} — ${d.ref_label || d.name}${d.customer_name ? ` (${d.customer_name})` : ""}`)));
    if (data.items.length === 1) $("a-dossier").value = data.items[0].id;
  } catch (error) { $("a-msg").textContent = error.message; }
}
function syncAccept() {
  $("a-customer-search").hidden = radio("customer") !== "other";
  $("a-new-wrap").hidden = radio("dossier") !== "new";
  $("a-existing-wrap").hidden = radio("dossier") !== "existing";
}
function openAccept(item, files) {
  if (!files.length) { say("Chọn ít nhất 1 file để lưu", "warning"); return; }
  accepting = { item, files };
  $("form-accept").reset();
  $("a-msg").textContent = "";
  $("a-summary").textContent = `${item.code} • ${item.sender_name} • lưu ${files.length}/${item.files.length} file${files.length < item.files.length ? " (file bỏ chọn sẽ bị đánh dấu không lưu)" : ""}`;
  $("a-customers").replaceChildren(
    item.customer_id ? customerRadio("current", `${item.customer_name} (khách của phiếu này)`, true) :
    item.match_id ? customerRadio("match", `${item.match_name} (trùng số điện thoại)`, true) : customerRadio("create", `Tạo khách mới: ${item.sender_name} — ${item.sender_phone}`, true),
    customerRadio("other", "Chọn khách khác", false),
    customerRadio("none", "Không gắn khách hàng", false));
  $("a-name").value = `${LABELS[item.category] || "Tài liệu"} — ${item.sender_name} (${item.code})`;
  syncAccept();
  $("dlg-accept").showModal();
}
$("form-accept").addEventListener("change", e => { syncAccept(); if (e.target.name === "customer" || (e.target.name === "dossier" && e.target.value === "existing")) loadDossiers(); });
let timer;
$("a-dossier-search").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(loadDossiers, 300); });
$("a-customer-search").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const term = $("a-customer-search").value.trim();
    if (!term || picker.has(term)) { loadDossiers(); return; }
    const data = await api.get(`/api/customers?${new URLSearchParams({ search: term, limit: 15 })}`).catch(() => ({ customers: [] }));
    $("dl-a-customer").replaceChildren(...(data.customers || []).map(c => { const label = c.phone ? `${c.name} — ${c.phone}` : c.name; picker.set(label, c.id); return h("option", { value: label }); }));
  }, 250);
});
$("form-accept").addEventListener("submit", async e => {
  e.preventDefault();
  const { item, files } = accepting;
  const body = { action: "accept", file_ids: files.map(f => f.id) };
  const customer = radio("customer");
  if (customer === "create") body.new_customer = true;
  else if (customer !== "none") {
    body.customer_id = selectedCustomerId();
    if (!body.customer_id) { $("a-msg").textContent = "Chọn khách hàng từ danh sách gợi ý"; return; }
  }
  const dossier = radio("dossier");
  if (dossier === "new") { body.new_dossier_name = $("a-name").value.trim(); body.new_dossier_type = $("a-type").value; if (!body.new_dossier_name) { $("a-msg").textContent = "Nhập tên hồ sơ"; return; } }
  if (dossier === "existing") { body.dossier_id = $("a-dossier").value; if (!body.dossier_id) { $("a-msg").textContent = "Chọn hồ sơ"; return; } }
  $("a-submit").disabled = true;
  try {
    const result = await act(item, body);
    $("dlg-accept").close();
    say(`Đã lưu ${result.stored} file${result.dossier_code ? ` vào hồ sơ ${result.dossier_code}` : ""}.`, "success", result.dossier_id ? { href: `/documents.html?dossier=${encodeURIComponent(result.dossier_id)}`, label: "Mở hồ sơ" } : null);
    await load();
  } catch (error) { $("a-msg").textContent = error.message; }
  finally { $("a-submit").disabled = false; }
});

// ── Link công khai + QR ──────────────────────────────────────────────────────
async function showLink(link) {
  state.link = link;
  $("link-none").hidden = !!link; $("link-have").hidden = !link;
  if (!link) return;
  $("link-url").textContent = link.url; $("link-open").href = link.url;
  $("link-enabled").checked = link.enabled;
  $("link-title").value = link.title || ""; $("link-instr").value = link.instructions || "";
  try { await drawQr($("link-qr"), link.url, 220); } catch { say("Không tạo được mã QR, hãy dùng link", "warning"); }
}
async function saveLink(body, message) {
  try { await showLink((await api.post("/api/doc-shop-link", body)).link); if (message) say(message, "success"); }
  catch (error) { fail(error); if (state.link) $("link-enabled").checked = state.link.enabled; }
}
$("btn-customer-link").onclick = openCustomerPicker;
$("btn-link").onclick = () => { $("link-card").hidden = !$("link-card").hidden; };
$("link-create").onclick = () => saveLink({}, "Đã tạo link công khai");
$("link-enabled").onchange = () => saveLink({ enabled: $("link-enabled").checked }, $("link-enabled").checked ? "Đã mở nhận file" : "Đã tạm đóng: khách mở link sẽ không gửi được");
$("link-form").onsubmit = e => { e.preventDefault(); saveLink({ title: $("link-title").value, instructions: $("link-instr").value }, "Đã lưu nội dung"); };
$("link-regen").onclick = () => { if (confirm("Đổi link mới? Link và mã QR đã in sẽ không dùng được nữa.")) saveLink({ regenerate: true }, "Đã đổi link, hãy in lại mã QR"); };
$("link-copy").onclick = async () => { try { await navigator.clipboard.writeText(state.link.url); say("Đã sao chép link", "success"); } catch { say("Không sao chép được, hãy bôi đen link để chép", "warning"); } };
$("qr-save").onclick = () => { const a = h("a", { href: $("link-qr").toDataURL("image/png"), download: "qr-gui-tai-lieu.png" }); document.body.append(a); a.click(); a.remove(); };
$("qr-print").onclick = () => { if (!printQrSheet($("link-qr"), { title: state.link.title || "Gửi tài liệu cho cửa hàng", subtitle: "Quét mã bằng camera điện thoại để gửi tài liệu", footer: state.link.url })) say("Trình duyệt chặn cửa sổ in, hãy cho phép pop-up", "warning"); };

api.get("/api/doc-shop-link").then(async data => { await showLink(data.link); if (!data.link) $("link-card").hidden = false; }).catch(fail);
load();
