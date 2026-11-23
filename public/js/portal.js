import { CATEGORY_LABELS, STATUS_LABELS, formatSize } from "./documents-format.js";

const $ = id => document.getElementById(id);
// Token nằm ở fragment (#...) nên không bao giờ được gửi lên server, log hay header Referer.
const token = decodeURIComponent(location.hash.slice(1));
let info = null;
let picked = [];

function show(name) {
  for (const id of ["state-loading", "state-error", "state-ready"]) $(id).hidden = id !== `state-${name}`;
}
function fail(title, message) {
  $("err-title").textContent = title;
  $("err-msg").textContent = message;
  show("error");
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function call(method, body) {
  const res = await fetch(`/api/portal/${encodeURIComponent(token)}`, { method, body });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function load() {
  try {
    const { res, data } = await call("GET");
    if (res.status >= 500) return fail("Hệ thống đang bận", "Vui lòng thử lại sau ít phút.");
    if (!res.ok) return fail(res.status === 404 ? "Link không hợp lệ" : "Link không còn hiệu lực", data.message || "Vui lòng liên hệ doanh nghiệp để nhận link mới.");
    info = data;
    $("p-business").textContent = data.business_name || "";
    $("p-title").textContent = data.title;
    $("p-instructions").textContent = data.instructions || "";
    for (const [value, label] of Object.entries(CATEGORY_LABELS)) {
      if (data.categories.includes(value)) $("p-category").append(new Option(label, value));
    }
    $("p-category").value = "other";
    $("p-hint").textContent = `${data.allowed_extensions.join(", ").toUpperCase()} • tối đa ${data.max_file_mb} MB/file • còn gửi được ${data.remaining} file`;
    $("p-files").accept = data.allowed_extensions.map(e => `.${e}`).join(",");
    try { $("p-name").value = localStorage.getItem("portal_name") || ""; $("p-contact").value = localStorage.getItem("portal_contact") || ""; } catch { /* trình duyệt chặn storage */ }
    renderSent(data.submissions);
    renderSlots(data.slots || []);
    renderPicked();
    show("ready");
  } catch {
    fail("Không kết nối được", "Vui lòng kiểm tra mạng và tải lại trang.");
  }
}

const SLOT_UI = { approved: ["✓ Đã nhận", "green"], pending: ["⏳ Đang chờ duyệt", "orange"], rejected: ["✗ Cần gửi lại", "red"], missing: ["○ Chưa gửi", "secondary"] };
function renderSlots(slots) {
  $("slots-card").hidden = !slots.length;
  $("form-title").hidden = !slots.length;
  const required = slots.filter(s => s.required);
  $("slots-progress").textContent = required.length ? `${required.filter(s => s.status === "approved").length}/${required.length} bắt buộc đã nhận` : "";
  $("slots").replaceChildren(...slots.map(slot => {
    const [text, color] = SLOT_UI[slot.status];
    const row = el("div", "list-group-item");
    const top = el("div", "d-flex justify-content-between align-items-start gap-2");
    const label = el("div", "fw-medium", slot.label);
    if (slot.required) label.append(el("span", "text-danger ms-1", "*"));
    top.append(label, el("span", `badge bg-${color}-lt text-nowrap`, text));
    row.append(top);
    if (slot.reject_note) row.append(el("div", "text-danger small mt-1", `Lý do: ${slot.reject_note}`));
    if (slot.status !== "approved") {
      const input = el("input"); input.type = "file"; input.multiple = true; input.hidden = true;
      input.accept = info.allowed_extensions.map(e => `.${e}`).join(",");
      input.addEventListener("change", () => { const files = [...input.files]; input.value = ""; sendSlot(slot, files, btn); });
      const btn = el("button", `btn btn-sm mt-2 ${slot.status === "missing" || slot.status === "rejected" ? "btn-primary" : ""}`, slot.status === "pending" ? "Gửi thêm file" : "Chọn file để gửi");
      btn.type = "button"; btn.onclick = () => input.click();
      row.append(input, btn);
    }
    return row;
  }));
}

// Gửi file cho đúng 1 ô giấy tờ: chọn xong là gửi luôn, không cần bấm thêm nút.
async function sendSlot(slot, files, button) {
  if ($("p-name").value.trim().length < 2) { $("p-name").focus(); $("p-name").reportValidity(); return; }
  const problems = validateFiles(files);
  if (problems.length) { alert(problems.join("\n")); return; }
  if (!files.length) return;
  button.disabled = true; const original = button.textContent; button.textContent = "Đang gửi…";
  try { await submitFiles(files, slot.key); } finally { button.disabled = false; button.textContent = original; }
}

function renderSent(items) {
  $("sent").hidden = !items.length;
  const colors = { approved: "green", pending: "orange", rejected: "red" };
  $("sent-list").replaceChildren(...items.map(item => {
    const row = el("div", "list-group-item");
    const top = el("div", "d-flex justify-content-between gap-2");
    top.append(el("span", "text-break", item.file_name), el("span", `badge bg-${colors[item.status] || "secondary"}-lt`, STATUS_LABELS[item.status] || item.status));
    row.append(top);
    if (item.status === "rejected" && item.review_note) row.append(el("div", "text-danger small mt-1", `Cần gửi lại: ${item.review_note}`));
    return row;
  }));
}

function renderPicked() {
  $("picked").replaceChildren(...picked.map((file, index) => {
    const li = el("li", "d-flex justify-content-between align-items-center py-1");
    li.append(el("span", "text-break", `${file.name} (${formatSize(file.size)})`));
    const remove = el("button", "btn btn-sm btn-ghost-danger", "Bỏ");
    remove.type = "button";
    remove.onclick = () => { picked.splice(index, 1); renderPicked(); };
    li.append(remove);
    return li;
  }));
  $("p-submit").disabled = !picked.length;
}

function validateFiles(list) {
  const maxBytes = info.max_file_mb * 1024 * 1024;
  const messages = [];
  for (const file of list) {
    const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    if (!info.allowed_extensions.includes(ext)) messages.push(`${file.name}: loại file không được hỗ trợ`);
    else if (file.size > maxBytes) messages.push(`${file.name}: vượt quá ${info.max_file_mb} MB`);
    else if (!file.size) messages.push(`${file.name}: file rỗng`);
  }
  if (list.length > info.max_files_per_request) messages.push(`Mỗi lần gửi tối đa ${info.max_files_per_request} file`);
  return messages;
}

function addFiles(list) {
  const limit = info.max_files_per_request;
  const maxBytes = info.max_file_mb * 1024 * 1024;
  const messages = [];
  for (const file of list) {
    const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    if (!info.allowed_extensions.includes(ext)) messages.push(`${file.name}: loại file không được hỗ trợ`);
    else if (file.size > maxBytes) messages.push(`${file.name}: vượt quá ${info.max_file_mb} MB`);
    else if (!file.size) messages.push(`${file.name}: file rỗng`);
    else if (picked.length >= limit) messages.push(`Mỗi lần gửi tối đa ${limit} file`);
    else picked.push(file);
  }
  $("p-msg").className = "mt-2 mb-0 text-danger";
  $("p-msg").textContent = [...new Set(messages)].join("\n");
  renderPicked();
}

$("p-files").addEventListener("change", event => { addFiles([...event.target.files]); event.target.value = ""; });
const drop = $("drop");
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove("over"); });
drop.addEventListener("drop", event => addFiles([...event.dataTransfer.files]));

async function submitFiles(files, slotKey) {
  const form = new FormData();
  for (const file of files) form.append("file", file);
  form.set("uploader_name", $("p-name").value);
  form.set("uploader_contact", $("p-contact").value);
  if (slotKey) form.set("slot_key", slotKey); else form.set("category", $("p-category").value);
  try { localStorage.setItem("portal_name", $("p-name").value); localStorage.setItem("portal_contact", $("p-contact").value); } catch { /* bỏ qua */ }
  $("p-msg").className = "mt-2 mb-0 text-secondary";
  $("p-msg").textContent = "Đang gửi…";
  try {
    const { res, data } = await call("POST", form);
    if (res.status === 410) return fail("Link không còn hiệu lực", data.message);
    if (!res.ok && !data.rejected) throw new Error(data.details?.[0]?.message || data.message || `Lỗi ${res.status}`);
    const errors = (data.rejected || []).map(r => `${r.file_name}: ${r.message}`);
    const okCount = data.accepted?.length || 0;
    if (!slotKey) {
      const failedNames = new Set((data.rejected || []).map(r => r.file_name));
      picked = picked.filter(file => failedNames.has(file.name));
    }
    $("p-msg").className = errors.length ? "mt-2 mb-0 text-danger" : "mt-2 mb-0 text-success";
    $("p-msg").textContent = [okCount ? `Đã gửi ${okCount} file. Doanh nghiệp sẽ xem xét và phản hồi nếu cần bổ sung.` : "", ...errors].filter(Boolean).join("\n");
    renderPicked();
    const refreshed = await call("GET");
    if (refreshed.res.ok) { info = refreshed.data; renderSent(info.submissions); renderSlots(info.slots || []); }
  } catch (error) {
    $("p-msg").className = "mt-2 mb-0 text-danger";
    $("p-msg").textContent = error.message;
    renderPicked();
  }
}

$("form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!picked.length) return;
  if ($("p-name").value.trim().length < 2) { $("p-name").focus(); $("p-name").reportValidity(); return; }
  $("p-submit").disabled = true;
  await submitFiles(picked, null);
});

load();
