import { api } from "./api.js?v=20261124c";
import { requireLogin, getAuthHeaders } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261201d";
import { CATEGORY_LABELS, REF_TYPE_LABELS, STATUS_LABELS, formatSize, formState } from "./documents-format.js?v=20261124c";
import { FORM_LABELS } from "./doc-form-render.js?v=20261124c";
import { compressImage } from "./image-compress.js?v=20261123d";

requireLogin();
initSidebar();

const contractCustomerId = new URLSearchParams(location.search).get("customer_id");
if (contractCustomerId) {
  document.getElementById("contracts-tab").href = `/contracts.html?${new URLSearchParams({ customer_id: contractCustomerId })}`;
}

const $ = id => document.getElementById(id);
const fmtDate = v => (v ? new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }) : "");

/** Tạo phần tử DOM an toàn: mọi dữ liệu người dùng đi qua textContent, không dùng innerHTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) el.append(child.nodeType ? child : document.createTextNode(String(child)));
  return el;
}
const td = (...children) => h("td", {}, ...children);
const badge = (text, color) => h("span", { class: `badge bg-${color}-lt` }, text);
const STATUS_COLORS = { approved: "green", pending: "orange", rejected: "red", open: "blue", closed: "secondary" };

function say(text, kind = "info") {
  const box = $("message");
  box.className = `alert alert-${kind}`;
  box.textContent = text;
  box.hidden = !text;
  if (text && kind !== "danger") setTimeout(() => { if (box.textContent === text) box.hidden = true; }, 5000);
}
// "Không tìm thấy hồ sơ" thường là do trang đang mở một hồ sơ đã bị xoá: nói rõ để người dùng biết phải làm gì.
const friendly = message => (/không tìm thấy hồ sơ/i.test(message || "") ? "Hồ sơ này không còn tồn tại (có thể đã bị xoá). Hãy quay lại danh sách hồ sơ." : message);
const fail = error => say(friendly(error?.message || String(error)), "danger");

// ── Dialog helpers ───────────────────────────────────────────────────────────
for (const dlg of document.querySelectorAll("dialog")) {
  dlg.addEventListener("click", event => { if (event.target.closest("[data-close]") || event.target === dlg) dlg.close(); });
}

// ── Chọn khách hàng (datalist + tra cứu từ API) ──────────────────────────────
const customerIndex = new Map(); // nhãn hiển thị → id
function labelFor(c, taken) {
  let label = c.phone ? `${c.name} — ${c.phone}` : c.name;
  if (taken.has(label) && taken.get(label) !== c.id) label = `${label} (#${c.id.slice(0, 6)})`;
  return label;
}
function bindCustomerPicker(input, listId) {
  const list = $(listId);
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const term = input.value.trim();
      if (term.length < 1 || customerIndex.has(input.value)) return;
      try {
        const data = await api.get(`/api/customers?${new URLSearchParams({ search: term, limit: 15 })}`);
        list.replaceChildren();
        for (const c of data.customers || []) {
          const label = labelFor(c, customerIndex);
          customerIndex.set(label, c.id);
          list.append(h("option", { value: label }));
        }
      } catch { /* gợi ý khách là tiện ích, lỗi mạng không chặn thao tác */ }
    }, 250);
  });
}
function customerId(input) {
  const value = input.value.trim();
  return value ? customerIndex.get(value) || null : "";
}
function customerOrError(input, msgEl) {
  const id = customerId(input);
  if (id === null) { msgEl.textContent = "Chọn khách hàng từ danh sách gợi ý"; return undefined; }
  return id;
}
for (const [inputId, listId] of [["f-customer", "dl-f-customer"], ["d-customer", "dl-d-customer"], ["u-customer", "dl-u-customer"], ["ds-customer", "dl-ds-customer"], ["e-customer", "dl-e-customer"]]) {
  bindCustomerPicker($(inputId), listId);
}
function setCustomerInput(input, id, name) {
  input.value = "";
  if (id && name) { customerIndex.set(name, id); input.value = name; }
}

// ── Danh mục tĩnh ────────────────────────────────────────────────────────────
function fillSelect(select, labels, { keepFirst = true } = {}) {
  if (!keepFirst) select.replaceChildren();
  for (const [value, label] of Object.entries(labels)) select.append(h("option", { value }, label));
}
fillSelect($("f-category"), CATEGORY_LABELS);
fillSelect($("u-category"), CATEGORY_LABELS, { keepFirst: false });
fillSelect($("e-category"), CATEGORY_LABELS, { keepFirst: false });
fillSelect($("ds-ref-type"), REF_TYPE_LABELS);

async function loadDossierOptions(select, current) {
  while (select.options.length > 1) select.remove(1);
  try {
    const data = await api.get("/api/dossiers?limit=100&status=open");
    const seen = new Set();
    for (const d of data.items) { seen.add(d.id); select.append(h("option", { value: d.id }, `${d.code} — ${d.name}`)); }
    if (current && !seen.has(current.id)) select.append(h("option", { value: current.id }, `${current.code} — ${current.name}`));
  } catch (error) { fail(error); }
  select.value = current?.id || "";
}

/** Ô "Giấy tờ" trong hộp thoại: chỉ hiện khi đã chọn hồ sơ có danh sách giấy tờ. */
async function fillSlotSelect(select, wrap, dossierId, current = "") {
  select.replaceChildren(h("option", { value: "" }, "— Bổ sung (ngoài danh sách) —"));
  wrap.hidden = true;
  if (!dossierId) return;
  try {
    const data = await api.get(`/api/dossiers/${encodeURIComponent(dossierId)}`);
    if (!data.slots.length) return;
    for (const slot of data.slots) select.append(h("option", { value: slot.key }, `${slot.label}${slot.required ? " *" : ""}`));
    select.value = data.slots.some(x => x.key === current) ? current : "";
    wrap.hidden = false;
  } catch (error) { fail(error); }
}
$("u-dossier").addEventListener("change", () => fillSlotSelect($("u-slot"), $("u-slot-wrap"), $("u-dossier").value));
$("e-dossier").addEventListener("change", () => fillSlotSelect($("e-slot"), $("e-slot-wrap"), $("e-dossier").value));

// ── Xem / tải tài liệu (file private → lấy bằng token, không có URL công khai) ───
async function fetchFile(doc, inline) {
  const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/file${inline ? "?inline=1" : ""}`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Lỗi ${res.status}`);
  return res.blob();
}
async function downloadDoc(doc) {
  try {
    const url = URL.createObjectURL(await fetchFile(doc, false));
    const a = h("a", { href: url, download: doc.file_name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) { fail(error); }
}
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = h("script", { src });
    s.onload = resolve; s.onerror = () => reject(new Error(`Không tải được ${src}`));
    document.head.append(s);
  });
}
let viewerUrl = null;
$("dlg-viewer").addEventListener("close", () => { if (viewerUrl) URL.revokeObjectURL(viewerUrl); viewerUrl = null; $("viewer-body").replaceChildren(); });
async function viewDoc(doc) {
  const body = $("viewer-body");
  body.replaceChildren(h("p", { class: "p-3" }, "Đang tải…"));
  $("v-title").textContent = doc.title || doc.file_name;
  $("v-download").onclick = () => downloadDoc(doc);
  $("dlg-viewer").showModal();
  try {
    const blob = await fetchFile(doc, true);
    body.replaceChildren();
    if (doc.mime_type === "application/pdf") {
      viewerUrl = URL.createObjectURL(blob);
      body.append(h("iframe", { src: viewerUrl, title: doc.file_name }));
    } else if (doc.mime_type.startsWith("image/")) {
      viewerUrl = URL.createObjectURL(blob);
      body.append(h("img", { src: viewerUrl, alt: doc.file_name }));
    } else if (doc.file_name.toLowerCase().endsWith(".docx")) {
      try {
        if (!window.JSZip) await loadScript("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js");
        if (!window.docx) await loadScript("https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js");
        await window.docx.renderAsync(blob, body);
      } catch {
        body.replaceChildren(h("p", { class: "p-3" }, "Không xem trước được file Word này. Hãy bấm “Tải về”."));
      }
    } else {
      body.replaceChildren(h("p", { class: "p-3" }, "Loại file này không xem trước được trên trình duyệt. Hãy bấm “Tải về”."));
    }
  } catch (error) { body.replaceChildren(h("p", { class: "p-3 text-danger" }, error.message)); }
}

/** Chọn nhanh ô giấy tờ cho file (khách gửi không phân loại; hệ thống chỉ đoán theo tên file). */
function slotPicker(doc, slots, onChange) {
  const select = h("select", { class: `form-select form-select-sm${doc.slot_key ? "" : " border-warning"}`, "aria-label": "Giấy tờ" },
    h("option", { value: "" }, "— Chưa phân loại —"), ...slots.map(s => h("option", { value: s.key }, s.label)));
  select.value = doc.slot_key || "";
  select.addEventListener("change", async () => {
    select.disabled = true;
    try { await api.put(`/api/documents/${encodeURIComponent(doc.id)}`, { slot_key: select.value || null }); await onChange(); }
    catch (error) { fail(error); select.value = doc.slot_key || ""; select.disabled = false; }
  });
  return select;
}

// ── Hàng tài liệu ────────────────────────────────────────────────────────────
function docRow(doc, { onChange, reviewMode = false, slots = null }) {
  const actions = h("div", { class: "btn-list flex-nowrap" },
    h("button", { class: "btn btn-sm", onclick: () => viewDoc(doc) }, "Xem"),
    h("button", { class: "btn btn-sm", onclick: () => downloadDoc(doc) }, "Tải"),
  );
  if (doc.status === "pending" || reviewMode) {
    actions.append(
      h("button", { class: "btn btn-sm btn-success", onclick: () => review(doc, "approve", onChange) }, "Duyệt"),
      h("button", { class: "btn btn-sm btn-outline-danger", onclick: () => askReject(doc, onChange) }, "Từ chối"),
    );
  } else if (doc.status === "rejected") {
    actions.append(h("button", { class: "btn btn-sm", onclick: () => review(doc, "approve", onChange) }, "Duyệt lại"));
  }
  actions.append(
    h("button", { class: "btn btn-sm", onclick: () => openEditDoc(doc, onChange) }, "Sửa"),
    h("button", { class: "btn btn-sm btn-outline-danger", onclick: () => removeDoc(doc, onChange) }, "Xoá"),
  );
  const source = doc.source === "portal" ? h("div", { class: "text-secondary small" }, `Khách gửi: ${doc.uploader_name || "—"}${doc.uploader_contact ? ` (${doc.uploader_contact})` : ""}`) : null;
  const note = doc.review_note ? h("div", { class: "text-secondary small" }, `Ghi chú: ${doc.review_note}`) : null;
  return h("tr", {},
    td(h("div", { class: "fw-medium" }, doc.title || doc.file_name), h("div", { class: "text-secondary small" }, doc.file_name), source),
    td(doc.customer_name || "—"),
    td(doc.dossier_code ? h("span", {}, `${doc.dossier_code}`) : "—"),
    td(slots?.length && doc.category !== "form" ? slotPicker(doc, slots, onChange) : (state.slotLabels[doc.slot_key] || CATEGORY_LABELS[doc.category] || doc.category)),
    td(formatSize(Number(doc.size_bytes))),
    td(badge(STATUS_LABELS[doc.status] || doc.status, STATUS_COLORS[doc.status] || "secondary"), note),
    td(fmtDate(doc.created_at)),
    td(actions),
  );
}

async function review(doc, action, onChange) {
  try { await api.post(`/api/documents/${encodeURIComponent(doc.id)}/review`, { action }); say(action === "approve" ? "Đã duyệt tài liệu" : "Đã từ chối", "success"); await onChange(); }
  catch (error) { fail(error); }
}
let rejectTarget = null;
function askReject(doc, onChange) {
  rejectTarget = { doc, onChange };
  $("r-file").textContent = doc.file_name;
  $("r-note").value = "";
  $("dlg-reject").showModal();
}
$("form-reject").addEventListener("submit", async event => {
  event.preventDefault();
  const { doc, onChange } = rejectTarget;
  try {
    await api.post(`/api/documents/${encodeURIComponent(doc.id)}/review`, { action: "reject", note: $("r-note").value });
    $("dlg-reject").close(); say("Đã từ chối tài liệu", "success"); await onChange();
  } catch (error) { fail(error); }
});
async function removeDoc(doc, onChange) {
  if (!confirm(`Xoá “${doc.title || doc.file_name}” khỏi kho? File gốc vẫn được giữ trong storage để đối soát.`)) return;
  try { await api.delete(`/api/documents/${encodeURIComponent(doc.id)}`); say("Đã xoá tài liệu", "success"); await onChange(); }
  catch (error) { fail(error); }
}

// ── Sửa tài liệu ─────────────────────────────────────────────────────────────
let editTarget = null;
async function openEditDoc(doc, onChange) {
  editTarget = { doc, onChange };
  $("e-title").value = doc.title || "";
  $("e-category").value = doc.category;
  $("e-msg").textContent = "";
  setCustomerInput($("e-customer"), doc.customer_id, doc.customer_name);
  await loadDossierOptions($("e-dossier"), doc.dossier_id ? { id: doc.dossier_id, code: doc.dossier_code, name: doc.dossier_name || "" } : null);
  await fillSlotSelect($("e-slot"), $("e-slot-wrap"), doc.dossier_id, doc.slot_key || "");
  $("dlg-doc").showModal();
}
$("form-doc").addEventListener("submit", async event => {
  event.preventDefault();
  const cust = customerOrError($("e-customer"), $("e-msg"));
  if (cust === undefined) return;
  try {
    await api.put(`/api/documents/${encodeURIComponent(editTarget.doc.id)}`, {
      title: $("e-title").value, category: $("e-category").value, dossier_id: $("e-dossier").value || null, customer_id: cust || null,
      slot_key: $("e-slot-wrap").hidden ? null : ($("e-slot").value || null),
    });
    $("dlg-doc").close(); say("Đã lưu", "success"); await editTarget.onChange();
  } catch (error) { $("e-msg").textContent = error.message; }
});

// ── Tải lên ──────────────────────────────────────────────────────────────────
let uploadContext = { dossier: null, onDone: () => loadDocuments() };
async function openUpload(dossier = null, onDone = () => loadDocuments(), slotKey = "") {
  uploadContext = { dossier, onDone };
  $("form-upload").reset();
  $("u-msg").textContent = "";
  setCustomerInput($("u-customer"), dossier?.customer_id, dossier?.customer_name);
  await loadDossierOptions($("u-dossier"), dossier ? { id: dossier.id, code: dossier.code, name: dossier.name } : null);
  await fillSlotSelect($("u-slot"), $("u-slot-wrap"), dossier?.id, slotKey);
  $("dlg-upload").showModal();
}
$("form-upload").addEventListener("submit", async event => {
  event.preventDefault();
  const cust = customerOrError($("u-customer"), $("u-msg"));
  if (cust === undefined) return;
  const form = new FormData();
  $("u-submit").disabled = true;
  let saved = 0;
  for (const original of $("u-files").files) {
    $("u-msg").textContent = `Đang xử lý ${original.name}…`;
    const result = await compressImage(original);          // ảnh chụp 2–5 MB → ~300 KB trước khi tải lên
    if (result.error) { $("u-msg").textContent = `Không đọc được ảnh “${original.name}”`; $("u-submit").disabled = false; return; }
    saved += original.size - result.file.size;
    form.append("file", result.file);
  }
  form.set("category", $("u-category").value);
  form.set("title", $("u-title").value);
  if ($("u-dossier").value) form.set("dossier_id", $("u-dossier").value);
  if (cust) form.set("customer_id", cust);
  if (!$("u-slot-wrap").hidden && $("u-slot").value) form.set("slot_key", $("u-slot").value);
  $("u-msg").textContent = saved > 0 ? `Đang tải lên (đã giảm ${formatSize(saved)})…` : "Đang tải lên…";
  try {
    const result = await api.upload("/api/documents", form);
    $("dlg-upload").close();
    const failed = result.failed?.length ? ` — lỗi ${result.failed.length} file: ${result.failed.map(f => `${f.file_name} (${f.message})`).join("; ")}` : "";
    say(`Đã tải lên ${result.created.length} file${failed}`, result.failed?.length ? "warning" : "success");
    await uploadContext.onDone();
  } catch (error) { $("u-msg").textContent = error.message; }
  finally { $("u-submit").disabled = false; }
});
$("btn-upload").onclick = () => openUpload();

// ── Tải lên bằng điện thoại (quét QR, không cần đăng nhập trên điện thoại) ─────
let phone = null;   // { id, timer, received }
function stopPhone({ revoke = true } = {}) {
  if (!phone) return 0;
  clearInterval(phone.timer);
  const { id, received } = phone;
  phone = null;
  if (revoke) api.delete(`/api/doc-links/${encodeURIComponent(id)}`).catch(() => {});
  $("u-phone-panel").hidden = true;
  return received;
}
$("u-phone").onclick = async () => {
  const cust = customerOrError($("u-customer"), $("u-msg"));
  if (cust === undefined) return;
  $("u-msg").textContent = "";
  stopPhone();
  $("u-phone").disabled = true;
  try {
    const link = await api.post("/api/doc-links", {
      auto_approve: true, expires_in_minutes: 30,
      dossier_id: $("u-dossier").value || null, customer_id: cust || null,
      slot_key: $("u-slot-wrap").hidden ? null : ($("u-slot").value || null), category: $("u-category").value,
    });
    await drawQr($("u-qr"), link.url, 220);
    $("u-phone-panel").hidden = false;
    $("u-phone-status").textContent = "Đang chờ file từ điện thoại…";
    const current = { id: link.id, received: 0, timer: null };
    phone = current;
    current.timer = setInterval(async () => {
      try {
        const info = await api.get(`/api/doc-links/${encodeURIComponent(current.id)}`);
        current.received = info.files.length;
        $("u-phone-status").textContent = info.files.length
          ? `✓ Đã nhận ${info.files.length} file: ${info.files.map(f => f.file_name).join(", ")}`
          : "Đang chờ file từ điện thoại…";
        if (info.revoked_at || new Date(info.expires_at) <= new Date()) { stopPhone({ revoke: false }); $("u-phone-status").textContent += " (mã đã hết hạn)"; $("u-phone-panel").hidden = false; }
      } catch { /* mất mạng thoáng qua: lần sau thử lại */ }
    }, 3000);
  } catch (error) { $("u-msg").textContent = error.message; }
  finally { $("u-phone").disabled = false; }
};
$("dlg-upload").addEventListener("close", async () => {
  const received = stopPhone();
  if (received) { say(`Đã nhận ${received} file từ điện thoại`, "success"); await uploadContext.onDone(); }
});

// ── Danh sách tài liệu ───────────────────────────────────────────────────────
const state = { tab: "dossiers", docPage: 1, dossierPage: 1, dossierId: null, seq: 0, view: "", slotLabels: {} };

async function loadDocuments() {
  const seq = ++state.seq;
  const reviewOnly = state.tab === "review";
  const params = new URLSearchParams({ page: state.docPage, q: $("f-q").value, category: $("f-category").value, status: reviewOnly ? "pending" : $("f-status").value });
  const cust = customerId($("f-customer"));
  if (cust) params.set("customer_id", cust);
  try {
    const data = await api.get(`/api/documents?${params}`);
    if (seq !== state.seq) return;
    const body = $("doc-rows");
    body.replaceChildren(...(data.items.length ? data.items.map(d => docRow(d, { onChange: loadDocuments, reviewMode: reviewOnly })) : [h("tr", {}, h("td", { colspan: 8, class: "text-center text-secondary py-4" }, reviewOnly ? "Không có tài liệu nào chờ duyệt" : "Chưa có tài liệu"))]));
    $("doc-page").textContent = `Trang ${data.page} • ${data.total} tài liệu`;
    $("doc-prev").disabled = data.page <= 1;
    $("doc-next").disabled = data.page * data.limit >= data.total;
    const pending = $("pending-count");
    pending.textContent = data.pending_review; pending.hidden = !data.pending_review;
  } catch (error) { fail(error); }
}
$("doc-filters").onsubmit = event => { event.preventDefault(); state.docPage = 1; loadDocuments(); };
$("doc-prev").onclick = () => { state.docPage--; loadDocuments(); };
$("doc-next").onclick = () => { state.docPage++; loadDocuments(); };

// ── Danh sách hồ sơ ──────────────────────────────────────────────────────────
function progressCell(d) {
  if (!d.required_total) return h("span", { class: "text-secondary" }, `${d.document_count} file`);
  const pct = Math.round((d.required_done / d.required_total) * 100);
  const color = d.required_done >= d.required_total ? "success" : "warning";
  return h("div", {},
    h("div", { class: "small mb-1" }, `${d.required_done}/${d.required_total} bắt buộc`, d.pending_count ? h("span", { class: "badge bg-orange text-white ms-2" }, `${d.pending_count} chờ duyệt`) : null),
    h("div", { class: "progress progress-sm" }, h("div", { class: `progress-bar bg-${color}`, style: `width:${pct}%` })));
}
async function loadDossiers() {
  const params = new URLSearchParams({ page: state.dossierPage, q: $("d-q").value, view: state.view });
  const cust = customerId($("d-customer"));
  if (cust) params.set("customer_id", cust);
  try {
    const data = await api.get(`/api/dossiers?${params}`);
    $("dossier-rows").replaceChildren(...(data.items.length ? data.items.map(d => h("tr", { style: "cursor:pointer", onclick: () => openDossier(d.id) },
      td(h("div", { class: "fw-medium" }, d.ref_label || d.name), h("div", { class: "text-secondary small" }, d.code)),
      td(d.customer_name || "—"),
      td(d.ref_type ? (REF_TYPE_LABELS[d.ref_type] || d.ref_type) : "Hồ sơ riêng"),
      td(progressCell(d)),
      td(d.status === "closed" ? badge("Đã đóng", "secondary") : d.required_total && d.required_done >= d.required_total ? badge("Đủ giấy tờ", "green") : d.required_total ? badge("Còn thiếu", "orange") : badge("Đang mở", "blue")),
    )) : [h("tr", {}, h("td", { colspan: 5, class: "text-center text-secondary py-4" }, state.view || $("d-q").value ? "Không có hồ sơ phù hợp" : "Chưa có hồ sơ. Mở “📁 Hồ sơ” từ đơn hàng để bắt đầu."))]));
    $("dossier-page").textContent = `Trang ${data.page} • ${data.total} hồ sơ`;
    $("dossier-prev").disabled = data.page <= 1;
    $("dossier-next").disabled = data.page * data.limit >= data.total;
  } catch (error) { fail(error); }
}
$("dossier-views").addEventListener("click", event => {
  const btn = event.target.closest("[data-view]");
  if (!btn) return;
  state.view = btn.dataset.view; state.dossierPage = 1;
  for (const b of $("dossier-views").querySelectorAll("[data-view]")) b.classList.toggle("active", b === btn);
  loadDossiers();
});
$("dossier-filters").onsubmit = event => { event.preventDefault(); state.dossierPage = 1; loadDossiers(); };
$("dossier-prev").onclick = () => { state.dossierPage--; loadDossiers(); };
$("dossier-next").onclick = () => { state.dossierPage++; loadDossiers(); };

// ── Tạo / sửa hồ sơ ──────────────────────────────────────────────────────────
let dossierEditing = null;
function openDossierForm(dossier = null) {
  dossierEditing = dossier;
  $("ds-title").textContent = dossier ? "Sửa hồ sơ" : "Tạo hồ sơ";
  $("ds-name").value = dossier?.name || "";
  $("ds-ref-type").value = dossier?.ref_type || "";
  $("ds-ref-type").disabled = !!dossier;
  $("ds-desc").value = dossier?.description || "";
  $("ds-msg").textContent = "";
  setCustomerInput($("ds-customer"), dossier?.customer_id, dossier?.customer_name);
  $("dlg-dossier").showModal();
}
$("btn-new-dossier").onclick = () => openDossierForm();
$("form-dossier").addEventListener("submit", async event => {
  event.preventDefault();
  const cust = customerOrError($("ds-customer"), $("ds-msg"));
  if (cust === undefined) return;
  const payload = { name: $("ds-name").value, customer_id: cust || null, description: $("ds-desc").value };
  if (!dossierEditing) payload.ref_type = $("ds-ref-type").value || null;
  try {
    if (dossierEditing) {
      await api.put(`/api/dossiers/${encodeURIComponent(dossierEditing.id)}`, payload);
      $("dlg-dossier").close(); say("Đã lưu hồ sơ", "success"); await openDossier(dossierEditing.id);
    } else {
      const created = await api.post("/api/dossiers", payload);
      $("dlg-dossier").close(); say(`Đã tạo hồ sơ ${created.code}`, "success"); await openDossier(created.id);
    }
  } catch (error) { $("ds-msg").textContent = error.message; }
});

// ── Chi tiết hồ sơ ───────────────────────────────────────────────────────────
const ACTION_LABELS = {
  uploaded: "Tải lên", received: "Khách gửi file", approved: "Duyệt", rejected: "Từ chối", updated: "Sửa thông tin", deleted: "Xoá tài liệu",
  viewed: "Xem", downloaded: "Tải về", link_created: "Tạo link thu thập", link_revoked: "Thu hồi link",
  dossier_created: "Tạo hồ sơ", dossier_updated: "Sửa hồ sơ", dossier_closed: "Đóng hồ sơ", dossier_open: "Mở lại hồ sơ",
};
const actorLabel = actor => (!actor ? "" : actor.startsWith("portal:") ? `Khách: ${actor.slice(7)}` : "Nhân viên");

async function openDossier(id) {
  state.dossierId = id;
  try {
    const data = await api.get(`/api/dossiers/${encodeURIComponent(id)}`);
    const d = data.dossier;
    showView("dossier");
    $("dd-name").textContent = `${d.code} — ${d.name}`;
    $("dd-meta").textContent = [d.customer_name ? `Khách: ${d.customer_name}` : null, d.ref_type ? (d.ref_label || `${REF_TYPE_LABELS[d.ref_type] || d.ref_type}${d.ref_id ? `: ${d.ref_id}` : ""}`) : null, d.status === "open" ? "Đang mở" : "Đã đóng"].filter(Boolean).join(" • ");
    $("dd-desc").textContent = d.description || "";
    $("dd-toggle").textContent = d.status === "open" ? "Đóng hồ sơ" : "Mở lại";
    $("dd-edit").onclick = () => openDossierForm(d);
    $("dd-toggle").onclick = async () => {
      try { await api.put(`/api/dossiers/${encodeURIComponent(id)}`, { status: d.status === "open" ? "closed" : "open" }); await openDossier(id); } catch (e) { fail(e); }
    };
    const refresh = () => openDossier(id);
    state.current = { dossier: d, refresh };
    renderFields(d);
    state.slotDefs = data.slots.map(({ key, label, required, category, count }) => ({ key, label, required, category, count }));
    loadForms(d, refresh);
    state.slotLabels = Object.fromEntries(data.slots.map(x => [x.key, x.label]));
    renderSlots(data.slots, d, refresh);
    $("dd-upload").onclick = () => openUpload(d, refresh);
    $("dd-link").onclick = () => openLinkForm(d, refresh);
    const docs = data.documents.map(x => ({ ...x, customer_name: d.customer_name, dossier_code: d.code, dossier_name: d.name, customer_id: d.customer_id, dossier_id: d.id }));
    $("dd-docs").replaceChildren(...(docs.length ? docs.map(x => docRow(x, { onChange: refresh, slots: data.slots })) : [h("tr", {}, h("td", { colspan: 8, class: "text-center text-secondary py-4" }, "Hồ sơ chưa có tài liệu"))]));
    $("dd-links").replaceChildren(...(data.links.length ? data.links.map(l => linkRow(l, refresh)) : [h("tr", {}, h("td", { colspan: 4, class: "text-secondary" }, "Chưa có link"))]));
    $("dd-events").replaceChildren(...data.events.map(e => h("div", { class: "list-group-item" },
      h("div", {}, ACTION_LABELS[e.action] || e.action, e.detail?.file_name ? ` — ${e.detail.file_name}` : "", e.detail?.note ? ` — ${e.detail.note}` : ""),
      h("div", { class: "text-secondary small" }, `${fmtDate(e.created_at)} • ${actorLabel(e.actor)}`))));
  } catch (error) { fail(error); }
}
// ── Phiếu gia công trong hồ sơ ───────────────────────────────────────────────
const SIGN_INSTRUCTIONS = "Vui lòng tải các phiếu về, ký số bằng USB token rồi tải bản đã ký (PDF) lên đúng dòng của từng phiếu.";
for (const [value, label] of Object.entries(FORM_LABELS)) $("dd-form-type").append(h("option", { value }, label));

async function loadForms(dossier, refresh) {
  try {
    const { items } = await api.get(`/api/doc-forms?${new URLSearchParams({ dossier_id: dossier.id, limit: 100 })}`);
    $("dd-forms").replaceChildren(...(items.length ? items.map(f => {
      const [text, color] = formState(f);
      return h("tr", {},
        h("td", { class: "fw-medium" }, f.number), h("td", {}, FORM_LABELS[f.form_type]),
        h("td", {}, h("span", { class: `badge bg-${color}-lt` }, text)),
        h("td", { class: "text-end" }, h("div", { class: "btn-list justify-content-end flex-nowrap" },
          h("a", { class: "btn btn-sm", href: `/doc-form.html?id=${encodeURIComponent(f.id)}` }, f.status === "draft" ? "Sửa" : "Xem"),
          f.status === "draft" ? h("button", { class: "btn btn-sm btn-outline-danger", onclick: async () => {
            if (!confirm(`Xoá phiếu nháp ${f.number}?`)) return;
            try { await api.delete(`/api/doc-forms/${encodeURIComponent(f.id)}`); await refresh(); } catch (e) { fail(e); }
          } }, "Xoá") : null)));
    }) : [h("tr", {}, h("td", { class: "text-secondary text-center py-3" }, "Chưa có phiếu. Bấm “Lập đủ 4 phiếu” để tạo nhanh từ đơn gia công."))]));
    state.forms = items;
  } catch (error) { fail(error); }
}
$("dd-form-add").onclick = () => {
  location.href = `/doc-form.html?dossier=${encodeURIComponent(state.current.dossier.id)}&type=${encodeURIComponent($("dd-form-type").value)}`;
};
$("dd-forms-all").onclick = async () => {
  const { dossier, refresh } = state.current;
  $("dd-forms-all").disabled = true;
  try {
    const have = new Set((state.forms || []).map(f => f.form_type));
    let made = 0;
    for (const type of Object.keys(FORM_LABELS)) {            // theo thứ tự: đơn → nhập → xuất → thu (phiếu thu lấy số PXK vừa tạo)
      if (have.has(type)) continue;
      const pre = await api.get(`/api/doc-forms/prefill?${new URLSearchParams({ dossier_id: dossier.id, form_type: type })}`);
      await api.post("/api/doc-forms", { dossier_id: dossier.id, form_type: type, form_date: pre.form_date, data: pre.data });
      made++;
    }
    say(made ? `Đã tạo ${made} phiếu nháp, điền sẵn từ đơn gia công. Mở từng phiếu để kiểm tra rồi “Lưu & tạo PDF”.` : "Hồ sơ đã có đủ 4 loại phiếu", "success");
    await refresh();
  } catch (error) { fail(error); }
  finally { $("dd-forms-all").disabled = false; }
};
$("dd-forms-send").onclick = async () => {
  const { dossier, refresh } = state.current;
  const ready = (state.forms || []).filter(f => f.status === "draft" && f.document_id);
  const alreadySent = (state.forms || []).some(f => f.status !== "draft");
  if (!ready.length && !alreadySent) { say("Chưa có phiếu nào có PDF. Mở phiếu và bấm “Lưu & tạo PDF” trước.", "warning"); return; }
  try {
    for (const f of ready) await api.post(`/api/doc-forms/${encodeURIComponent(f.id)}/send`, {});
    await refresh();
    openLinkForm(dossier, refresh, { title: `Ký phiếu: ${dossier.name}`, instructions: SIGN_INSTRUCTIONS });
  } catch (error) { fail(error); }
};

// ── Trường thông tin tuỳ chỉnh của hồ sơ (tự lưu) ─────────────────────────────
const parseJson = v => (typeof v === "string" ? JSON.parse(v) : v);
const isoToVn = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v).split("-").reverse().join("/") : String(v ?? ""));
function fieldHint(f) {                       // gợi ý hiển thị, không bao giờ chặn nhập
  if (f.type !== "money" || f.value === null || f.value === "") return "";
  const text = String(f.value).trim();
  return typeof f.value === "number" || /^\d+$/.test(text) || /^\d{1,3}([.,\s]\d{3})+$/.test(text) ? `${Number(text.replace(/[.,\s]/g, "")).toLocaleString("vi-VN")} đ` : "";
}
let fieldTimer = null;

function setFieldsStatus(text, kind = "") { const el = $("dd-fields-status"); el.textContent = text; if (kind === "error" && text.startsWith("Hồ sơ này không còn")) el.append(" ", h("a", { href: "/documents.html" }, "Về danh sách")); el.className = `small ${kind === "error" ? "text-danger" : kind === "ok" ? "text-success" : "text-secondary"}`; }

async function saveFields(reload = false) {
  const { dossier } = state.current;
  setFieldsStatus("Đang lưu…");
  try {
    await api.put(`/api/dossiers/${encodeURIComponent(dossier.id)}`, { fields: state.fields });
    setFieldsStatus("Đã lưu ✓", "ok");
    if (reload) await state.current.refresh();
  } catch (error) { setFieldsStatus(friendly(error.message), "error"); }
}
const scheduleSave = () => { setFieldsStatus("Chưa lưu…"); clearTimeout(fieldTimer); fieldTimer = setTimeout(() => saveFields(), 700); };

function renderFields(d) {
  state.fields = (parseJson(d.fields) || []).map(f => ({ ...f }));
  const body = $("dd-fields");
  setFieldsStatus("");
  if (!state.fields.length) { body.replaceChildren(h("div", { class: "col-12 text-secondary" }, "Chưa có trường nào. Thêm trường bên dưới (VD: Số hợp đồng, Biển số xe, Ngày hẹn giao).")); return; }
  body.replaceChildren(...state.fields.map((f, index) => {
    const hint = h("div", { class: "form-hint" }, fieldHint(f));
    const common = { class: "form-control", "aria-label": f.label };
    // Mọi kiểu đều là ô chữ tự do: gõ gì cũng được ("sáng mai", "1,5 triệu", "tuần sau"…). Kiểu chỉ để gợi ý.
    const placeholder = f.type === "date" ? "dd/mm/yyyy hoặc ghi tự do" : f.type === "money" ? "VD: 1500000 hoặc 1,5 triệu" : f.type === "number" ? "Số hoặc chữ" : "";
    const control = f.type === "note" ? h("textarea", { ...common, rows: 2 }, f.value ?? "")
      : h("input", { ...common, type: "text", inputmode: f.type === "number" || f.type === "money" ? "decimal" : "text", placeholder, value: f.type === "date" ? isoToVn(f.value) : (f.value ?? "") });
    control.addEventListener("input", () => {
      const raw = control.value;
      f.value = raw.trim() === "" ? null : ((f.type === "number" || f.type === "money") && /^-?\d+(\.\d+)?$/.test(raw.trim())) ? Number(raw.trim()) : raw;
      hint.textContent = fieldHint(f);
      scheduleSave();
    });
    let inputEl = control;
    if (f.type === "date") {                // nút 📅 chọn lịch (tuỳ chọn), vẫn có thể gõ tay
      const picker = h("input", { type: "date", class: "visually-hidden", tabindex: "-1", "aria-hidden": "true" });
      picker.addEventListener("change", () => { control.value = picker.value ? picker.value.split("-").reverse().join("/") : ""; control.dispatchEvent(new Event("input", { bubbles: true })); });
      inputEl = h("div", { class: "input-group" }, control, h("button", { type: "button", class: "btn", title: "Chọn ngày từ lịch", onclick: () => (picker.showPicker ? picker.showPicker() : picker.click()) }, "📅"), picker);
    }
    const label = h("input", { class: "form-control form-control-sm border-0 px-0 fw-medium", value: f.label, "aria-label": "Tên trường", maxlength: "80" });
    label.addEventListener("change", () => { f.label = label.value.trim() || f.label; label.value = f.label; scheduleSave(); });
    const remove = h("button", { type: "button", class: "btn btn-sm btn-ghost-danger", title: "Xoá trường", onclick: async () => {
      if (f.value !== null && f.value !== "" && !confirm(`Xoá trường “${f.label}” cùng giá trị đã nhập?`)) return;
      state.fields.splice(index, 1); renderFieldsFromState(); await saveFields();
    } }, "✕");
    return h("div", { class: f.type === "note" ? "col-12" : "col-md-6" }, h("div", { class: "d-flex align-items-center justify-content-between" }, label, remove), inputEl, hint);
  }));
}
function renderFieldsFromState() { renderFields({ fields: state.fields }); }

$("dd-field-add").addEventListener("submit", async event => {
  event.preventDefault();
  const label = $("fa-label").value.trim();
  if (!label) return;
  state.fields.push({ label, type: $("fa-type").value, value: null });
  $("fa-label").value = "";
  clearTimeout(fieldTimer);
  await saveFields(true);                 // tải lại để lấy khoá do server sinh cho trường mới
});

// ── Sửa danh sách giấy tờ của riêng hồ sơ này ────────────────────────────────
function slotRow(slot = {}) {
  const row = h("div", { class: "d-flex gap-2 align-items-center mb-2", "data-key": slot.key || "", "data-category": slot.category || "other", "data-count": slot.count || 0 },
    h("input", { class: "form-control form-control-sm s-label", value: slot.label || "", maxlength: "80", placeholder: "Tên giấy tờ", "aria-label": "Tên giấy tờ" }),
    h("label", { class: "form-check mb-0 text-nowrap" }, h("input", { class: "form-check-input s-required", type: "checkbox", ...(slot.required ? { checked: "" } : {}) }), h("span", { class: "form-check-label" }, "Bắt buộc")),
    slot.count ? h("span", { class: "badge bg-blue-lt text-nowrap", title: "Số file đang xếp vào giấy tờ này" }, `${slot.count} file`) : null,
    h("button", { type: "button", class: "btn btn-sm btn-ghost-danger", title: "Bỏ giấy tờ", onclick: () => row.remove() }, "✕"));
  return row;
}
$("dd-slots-edit").onclick = () => {
  $("s-msg").textContent = "";
  $("s-rows").replaceChildren(...(state.slotDefs || []).map(slotRow));
  $("dlg-slots").showModal();
};
$("s-add").onclick = () => { const row = slotRow(); $("s-rows").append(row); row.querySelector(".s-label").focus(); };
$("form-slots").addEventListener("submit", async event => {
  event.preventDefault();
  const rows = [...$("s-rows").children];
  const slots = rows.map(r => ({ key: r.dataset.key || undefined, category: r.dataset.category, label: r.querySelector(".s-label").value.trim(), required: r.querySelector(".s-required").checked })).filter(s => s.label);
  const kept = new Set(slots.map(s => s.key).filter(Boolean));
  const dropped = (state.slotDefs || []).filter(s => !kept.has(s.key) && s.count);
  if (dropped.length && !confirm(`Bỏ ${dropped.map(s => `“${s.label}”`).join(", ")}? Các file đã xếp vào đó vẫn được giữ, chỉ chuyển sang “chưa phân loại”.`)) return;
  try {
    await api.put(`/api/dossiers/${encodeURIComponent(state.current.dossier.id)}`, { slots });
    $("dlg-slots").close(); say("Đã cập nhật danh sách giấy tờ", "success"); await state.current.refresh();
  } catch (error) { $("s-msg").textContent = error.message; }
});

const SLOT_UI = {
  approved: ["✓ Đã duyệt", "green"], pending: ["⏳ Chờ duyệt", "orange"], rejected: ["✗ Bị từ chối", "red"], missing: ["○ Còn thiếu", "secondary"],
};
function renderSlots(slots, dossier, refresh) {
  const required = slots.filter(x => x.required);
  const done = required.filter(x => x.status === "approved").length;
  $("dd-progress").textContent = required.length ? `${done}/${required.length} giấy tờ bắt buộc đã duyệt` : "";
  if (!slots.length) { $("dd-slots").replaceChildren(h("div", { class: "col-12 text-secondary" }, "Hồ sơ này chưa có danh sách giấy tờ. Bấm “Sửa danh sách” để thêm.")); return; }
  $("dd-slots").replaceChildren(...slots.map(slot => {
    const [text, color] = SLOT_UI[slot.status];
    return h("div", { class: "col-md-6 col-xl-4" }, h("div", { class: `card card-sm border-${slot.status === "missing" && slot.required ? "warning" : color === "secondary" ? "light" : color}` }, h("div", { class: "card-body" },
      h("div", { class: "d-flex justify-content-between gap-2" },
        h("div", { class: "fw-medium" }, slot.label, slot.required ? h("span", { class: "text-danger ms-1", title: "Bắt buộc" }, "*") : null),
        h("span", { class: `badge bg-${color}-lt align-self-start text-nowrap` }, text)),
      slot.reject_note ? h("div", { class: "text-danger small mt-1" }, `Lý do: ${slot.reject_note}`) : null,
      h("div", { class: "mt-2" }, h("button", { class: `btn btn-sm ${slot.status === "approved" || slot.status === "pending" ? "" : "btn-primary"}`, onclick: () => openUpload(dossier, refresh, slot.key) },
        slot.count ? "Thêm file" : "Tải lên")))));
  }));
}
function linkRow(link, refresh) {
  const expired = new Date(link.expires_at) <= new Date();
  const state_ = link.revoked_at ? badge("Đã thu hồi", "secondary") : expired ? badge("Hết hạn", "red") : badge("Đang mở", "green");
  return h("tr", {},
    td(h("div", {}, link.title), h("div", { class: "text-secondary small" }, link.token_prefix), state_),
    td(`${link.upload_count}/${link.max_files}`),
    td(fmtDate(link.expires_at)),
    td(link.revoked_at || expired ? "" : h("button", { class: "btn btn-sm btn-outline-danger", onclick: async () => {
      if (!confirm("Thu hồi link này? Khách sẽ không gửi thêm được file.")) return;
      try { await api.delete(`/api/doc-links/${encodeURIComponent(link.id)}`); say("Đã thu hồi link", "success"); await refresh(); } catch (e) { fail(e); }
    } }, "Thu hồi")),
  );
}

// ── Tạo link thu thập ────────────────────────────────────────────────────────
let linkContext = null;
function openLinkForm(dossier, refresh, opts = {}) {
  linkContext = { dossier, refresh };
  $("form-link").reset(); $("l-result").hidden = true; $("l-msg").textContent = ""; $("l-submit").hidden = false;
  $("l-title").value = opts.title || `Bổ sung hồ sơ: ${dossier.name}`;
  $("l-instr").value = opts.instructions || "";
  $("dlg-link").showModal();
}
$("form-link").addEventListener("submit", async event => {
  event.preventDefault();
  $("l-submit").disabled = true;
  try {
    const link = await api.post("/api/doc-links", {
      dossier_id: linkContext.dossier.id, title: $("l-title").value, instructions: $("l-instr").value,
      expires_in_days: Number($("l-days").value), max_files: Number($("l-max").value),
    });
    $("l-url").textContent = link.url; $("l-result").hidden = false; showQr(link.url, link.title, link.expires_at); $("l-submit").hidden = true; $("l-msg").textContent = "";
    await linkContext.refresh();
  } catch (error) { $("l-msg").textContent = error.message; }
  finally { $("l-submit").disabled = false; }
});
let qrState = null;
/** Vẽ mã QR lên canvas (có vùng trắng quanh mã để camera quét dễ). */
async function drawQr(canvas, url, cssSize) {
  if (!window.qrcode) await loadScript("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js");
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const cell = Math.max(2, Math.floor(cssSize / (count + margin * 2)));
  const size = cell * (count + margin * 2);
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#000";
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
  canvas.style.width = `${cssSize}px`; canvas.style.height = `${cssSize}px`;
}
async function showQr(url, title, expiresAt) {
  qrState = { url, title, expiresAt };
  try { await drawQr($("l-qr"), url, 260); $("l-qr-wrap").hidden = false; }
  catch { $("l-qr-wrap").hidden = true; say("Không tạo được mã QR, hãy dùng link", "warning"); }
}
$("l-qr-save").onclick = () => {
  const a = h("a", { href: $("l-qr").toDataURL("image/png"), download: "qr-gui-tai-lieu.png" });
  document.body.append(a); a.click(); a.remove();
};
$("l-qr-print").onclick = () => {
  const win = window.open("", "_blank");
  if (!win) { say("Trình duyệt chặn cửa sổ in, hãy cho phép pop-up", "warning"); return; }
  const d = win.document;
  d.title = "Mã QR gửi tài liệu";
  d.body.style.cssText = "font-family:system-ui,sans-serif;text-align:center;padding:40px";
  const t = d.createElement("h1"); t.textContent = qrState.title;
  const i = d.createElement("img"); i.src = $("l-qr").toDataURL("image/png"); i.style.cssText = "width:320px;height:320px";
  const p = d.createElement("p"); p.style.fontSize = "20px"; p.textContent = "Quét mã bằng camera điện thoại để gửi tài liệu";
  const e = d.createElement("p"); e.style.color = "#555"; e.textContent = `Có hiệu lực đến ${new Date(qrState.expiresAt).toLocaleDateString("vi-VN")}`;
  d.body.append(t, i, p, e);
  i.onload = () => win.print();
};
$("l-copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("l-url").textContent); $("l-copy").textContent = "Đã sao chép ✓"; }
  catch { const range = document.createRange(); range.selectNodeContents($("l-url")); getSelection().removeAllRanges(); getSelection().addRange(range); }
};

// ── Tab / điều hướng ─────────────────────────────────────────────────────────
function showView(name) {
  $("view-documents").hidden = !["documents", "review"].includes(name);
  $("view-dossiers").hidden = name !== "dossiers";
  $("view-dossier").hidden = name !== "dossier";
  $("doc-filters").hidden = name === "review";
}
function setTab(tab) {
  state.tab = tab;
  for (const link of document.querySelectorAll("#tabs .nav-link")) link.classList.toggle("active", link.dataset.tab === tab);
  showView(tab);
  if (tab === "dossiers") loadDossiers(); else { state.docPage = 1; loadDocuments(); }
}
$("tabs").addEventListener("click", event => { const link = event.target.closest("[data-tab]"); if (link) { event.preventDefault(); setTab(link.dataset.tab); } });
$("dossier-back").onclick = () => setTab("dossiers");

// ── Mẫu giấy tờ ──────────────────────────────────────────────────────────────
let templates = {};
const TEMPLATE_TYPES = ["order", "gold_invoice", "gold_order", "legacy_invoice", "contract"];
function showTemplate() {
  const type = $("t-type").value;
  $("t-lines").value = (templates[type]?.slots || []).map(x => `${x.required ? "* " : ""}${x.label}`).join("\n");
  $("t-fields").value = (templates[type]?.fields || []).map(f => (f.type && f.type !== "text" ? `${f.label} | ${f.type}` : f.label)).join("\n");
  $("t-msg").textContent = templates[type]?.customized ? "Đang dùng mẫu riêng của cửa hàng." : "Đang dùng mẫu mặc định.";
  $("t-msg").className = "text-secondary";
}
$("btn-templates").onclick = async () => {
  try {
    templates = (await api.get("/api/doc-templates")).templates;
    $("t-type").replaceChildren(...TEMPLATE_TYPES.map(t => h("option", { value: t }, REF_TYPE_LABELS[t])));
    showTemplate();
    $("dlg-templates").showModal();
  } catch (error) { fail(error); }
};
$("t-type").addEventListener("change", showTemplate);
$("form-templates").addEventListener("submit", async event => {
  event.preventDefault();
  const type = $("t-type").value;
  const old = new Map((templates[type]?.slots || []).map(x => [x.label, x]));
  const slots = $("t-lines").value.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
    const required = line.startsWith("*");
    const label = line.replace(/^\*\s*/, "");
    return { label, required, key: old.get(label)?.key, category: old.get(label)?.category };
  });
  try {
    const oldFields = new Map((templates[type]?.fields || []).map(f => [f.label, f]));
    const fields = $("t-fields").value.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
      const [label, kind] = line.split("|").map(part => part.trim());
      return { label, type: ["text", "note", "number", "money", "date"].includes(kind) ? kind : "text", key: oldFields.get(label)?.key };
    });
    const saved = await api.put("/api/doc-templates", { ref_type: type, slots, fields });
    templates[type] = { slots: saved.slots, fields: saved.fields, customized: true };
    showTemplate(); $("t-msg").textContent = "Đã lưu mẫu."; $("t-msg").className = "text-success";
  } catch (error) { $("t-msg").textContent = error.message; $("t-msg").className = "text-danger"; }
});
$("t-reset").onclick = async () => {
  try {
    const saved = await api.put("/api/doc-templates", { ref_type: $("t-type").value, reset: true });
    templates[$("t-type").value] = { slots: saved.slots, fields: saved.fields, customized: false };
    showTemplate();
  } catch (error) { fail(error); }
};

// ── Khởi động: hỗ trợ mở thẳng hồ sơ / lọc theo khách từ trang khác ───────────
const query = new URLSearchParams(location.search);
if (query.get("customer_id") && query.get("customer_name")) {
  setCustomerInput($("d-customer"), query.get("customer_id"), query.get("customer_name"));
}
if (query.get("dossier")) {
  setTab("dossiers");
  openDossier(query.get("dossier")).then(() => {
    if (query.get("newlink") && state.current) {     // từ tab "Phiếu gia công" bấm Gửi khách ký: mở sẵn hộp thoại tạo link/QR
      openLinkForm(state.current.dossier, state.current.refresh, { title: `Ký phiếu: ${state.current.dossier.name}`, instructions: SIGN_INSTRUCTIONS });
    }
  });
}
else setTab("dossiers");
