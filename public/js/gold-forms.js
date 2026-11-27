import { api } from "./api.js?v=20261124c";
import { requireLogin, getAuthHeaders } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261127a";
import { formState } from "./documents-format.js?v=20261124c";
import { FORM_LABELS } from "./doc-form-render.js?v=20261124c";

requireLogin();
initSidebar();

const $ = id => document.getElementById(id);
const fmtDate = v => (v ? new Date(v).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "");
const state = { page: 1, status: "", seq: 0 };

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
  if (text && kind === "success") setTimeout(() => { if (box.textContent === text) box.hidden = true; }, 5000);
}
const fail = error => say(error?.message || String(error), "danger");

for (const dlg of document.querySelectorAll("dialog")) dlg.addEventListener("click", e => { if (e.target.closest("[data-close]") || e.target === dlg) dlg.close(); });
for (const [value, label] of Object.entries(FORM_LABELS)) { $("type").append(h("option", { value }, label)); $("n-type").append(h("option", { value }, label)); }

async function openFile(documentId) {
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/file?inline=1`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Lỗi ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) { fail(error); }
}

async function review(f, action) {
  let note = "";
  if (action === "reject") { note = prompt("Lý do từ chối (khách sẽ thấy để ký lại):") || ""; if (!note.trim()) return; }
  try { await api.post(`/api/documents/${encodeURIComponent(f.signed_document_id)}/review`, { action, note }); say(action === "approve" ? "Đã xác nhận bản ký — phiếu hoàn tất" : "Đã từ chối bản ký", "success"); await load(); }
  catch (error) { fail(error); }
}
async function send(f) {
  try {
    await api.post(`/api/doc-forms/${encodeURIComponent(f.id)}/send`, {});
    location.href = `/documents.html?dossier=${encodeURIComponent(f.dossier_id)}&newlink=1`;   // sang hồ sơ tạo link/QR cho khách
  } catch (error) { fail(error); }
}

function row(f) {
  const [text, color] = formState(f);
  const actions = h("div", { class: "btn-list flex-nowrap" });
  actions.append(h("a", { class: "btn btn-sm", href: `/doc-form.html?id=${encodeURIComponent(f.id)}` }, f.status === "draft" ? "Sửa" : "Xem"));
  if (f.document_id) actions.append(h("button", { class: "btn btn-sm", onclick: () => openFile(f.document_id) }, "PDF"));
  if (f.status === "draft" && f.document_id) actions.append(h("button", { class: "btn btn-sm btn-primary", onclick: () => send(f) }, "Gửi khách ký"));
  if (f.status === "sent" && f.signed_status === "pending") {
    actions.append(h("button", { class: "btn btn-sm", onclick: () => openFile(f.signed_document_id) }, "Xem bản ký"),
      h("button", { class: "btn btn-sm btn-success", onclick: () => review(f, "approve") }, "Xác nhận"),
      h("button", { class: "btn btn-sm btn-outline-danger", onclick: () => review(f, "reject") }, "Từ chối"));
  } else if (f.status === "signed" && f.signed_document_id) {
    actions.append(h("button", { class: "btn btn-sm", onclick: () => openFile(f.signed_document_id) }, "Bản ký"));
  }
  actions.append(h("a", { class: "btn btn-sm btn-ghost-secondary", href: `/documents.html?dossier=${encodeURIComponent(f.dossier_id)}` }, "📁 Hồ sơ"));
  return h("tr", {},
    h("td", { class: "fw-medium" }, f.number),
    h("td", {}, FORM_LABELS[f.form_type] || f.form_type),
    h("td", {}, fmtDate(f.form_date)),
    h("td", {}, f.customer_name || "—"),
    h("td", {}, f.ref_label || f.dossier_code),
    h("td", {}, h("span", { class: `badge bg-${color}-lt` }, text), f.signed_note && f.signed_status === "rejected" ? h("div", { class: "text-danger small" }, f.signed_note) : null),
    h("td", {}, actions));
}

async function load() {
  const seq = ++state.seq;
  const params = new URLSearchParams({ page: state.page, q: $("q").value, form_type: $("type").value, status: state.status });
  try {
    const data = await api.get(`/api/doc-forms?${params}`);
    if (seq !== state.seq) return;
    $("rows").replaceChildren(...(data.items.length ? data.items.map(row) : [h("tr", {}, h("td", { colspan: 7, class: "text-center text-secondary py-4" }, "Chưa có phiếu nào. Bấm “+ Lập phiếu mới” để bắt đầu."))]));
    $("page").textContent = `Trang ${data.page} • ${data.total} phiếu`;
    $("prev").disabled = data.page <= 1; $("next").disabled = data.page * data.limit >= data.total;
    $("waiting").textContent = data.waiting_review; $("waiting").hidden = !data.waiting_review;
  } catch (error) { fail(error); }
}
$("filters").onsubmit = e => { e.preventDefault(); state.page = 1; load(); };
$("prev").onclick = () => { state.page--; load(); };
$("next").onclick = () => { state.page++; load(); };
$("views").addEventListener("click", e => {
  const btn = e.target.closest("[data-status]"); if (!btn) return;
  state.status = btn.dataset.status; state.page = 1;
  for (const b of $("views").querySelectorAll("[data-status]")) b.classList.toggle("active", b === btn);
  load();
});

$("btn-new").onclick = async () => {
  $("n-msg").textContent = "";
  try {
    const data = await api.get("/api/dossiers?ref_type=gold_order&status=open&limit=100");
    const select = $("n-dossier");
    select.replaceChildren(h("option", { value: "" }, data.items.length ? "— Chọn đơn gia công —" : "Chưa có hồ sơ đơn gia công. Mở “📁 Hồ sơ” từ danh sách Gia Công trước."),
      ...data.items.map(d => h("option", { value: d.id }, `${d.ref_label || d.name} — ${d.customer_name || "khách lẻ"}`)));
    $("dlg-new").showModal();
  } catch (error) { fail(error); }
};
$("form-new").addEventListener("submit", e => {
  e.preventDefault();
  if (!$("n-dossier").value) { $("n-msg").textContent = "Chọn đơn gia công"; return; }
  location.href = `/doc-form.html?dossier=${encodeURIComponent($("n-dossier").value)}&type=${encodeURIComponent($("n-type").value)}`;
});

load();
