import { STATUS_LABELS, formatSize } from "./documents-format.js?v=20261123c";
import { compressImage, isCompressible } from "./image-compress.js?v=20261123d";

const $ = id => document.getElementById(id);
// Token nằm ở fragment (#...) nên không bao giờ được gửi lên server, log hay header Referer.
const token = decodeURIComponent(location.hash.slice(1));
let info = null;
let sending = 0;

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
    $("p-hint").textContent = `PDF, Word, Excel, ảnh • tối đa ${data.max_file_mb} MB/file`;
    $("who").hidden = !!data.staff_mode;                    // link của nhân viên: không cần hỏi tên người gửi
    if (data.staff_mode) $("p-instructions").textContent = "Chọn ảnh hoặc file trên điện thoại. File sẽ hiện ngay trên máy tính của bạn.";
    $("p-files").accept = [...data.allowed_extensions, "heic", "heif"].map(e => `.${e}`).join(",");   // ảnh iPhone (HEIC) được nén thành JPG trước khi gửi
    $("camera-wrap").hidden = !matchMedia("(pointer: coarse)").matches;   // chỉ hiện nút chụp ảnh trên điện thoại/máy tính bảng
    try {
      $("p-name").value = localStorage.getItem("portal_name") || ""; $("p-contact").value = localStorage.getItem("portal_contact") || "";
      if ($("p-name").value) $("who").open = true;
    } catch { /* trình duyệt chặn storage */ }
    render();
    show("ready");
  } catch {
    fail("Không kết nối được", "Vui lòng kiểm tra mạng và tải lại trang.");
  }
}

const SLOT_UI = { approved: ["✓", "text-success"], pending: ["⏳", "text-orange"], rejected: ["✗", "text-danger"], missing: ["○", "text-secondary"] };
function render() {
  const slots = info.slots || [];
  $("need-card").hidden = !slots.length || !!info.staff_mode;
  const required = slots.filter(s => s.required);
  $("need-progress").textContent = required.length ? `• đã nhận ${required.filter(s => s.status === "approved").length}/${required.length} bắt buộc` : "";
  $("need").replaceChildren(...slots.map(slot => {
    const [icon, color] = SLOT_UI[slot.status];
    const li = el("li", "d-flex gap-2");
    li.append(el("span", color, icon));
    const body = el("div");
    body.append(el("span", "", slot.label));
    if (slot.required) body.append(el("span", "text-danger ms-1", "*"));
    if (slot.status === "rejected") body.append(el("div", "text-danger small", `Cần gửi lại${slot.reject_note ? `: ${slot.reject_note}` : ""}`));
    li.append(body);
    return li;
  }));
  const items = info.submissions;
  $("sent").hidden = !items.length;
  const colors = { approved: "green", pending: "orange", rejected: "red" };
  $("sent-list").replaceChildren(...items.map(item => {
    const row = el("div", "list-group-item");
    const top = el("div", "d-flex justify-content-between gap-2");
    top.append(el("span", "text-break", item.file_name), el("span", `badge bg-${colors[item.status] || "secondary"}-lt text-nowrap align-self-start`, STATUS_LABELS[item.status] || item.status));
    row.append(top);
    if (item.status === "rejected" && item.review_note) row.append(el("div", "text-danger small mt-1", `Cần gửi lại: ${item.review_note}`));
    return row;
  }));
}

function checkFile(file) {
  const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
  if (!info.allowed_extensions.includes(ext)) return "loại file không được hỗ trợ";
  if (!file.size) return "file rỗng";
  if (file.size > info.max_file_mb * 1024 * 1024) return `lớn hơn ${info.max_file_mb} MB`;
  return null;
}

// Chọn xong là gửi luôn, từng file một để biết file nào lỗi.
async function sendFiles(list) {
  const files = [...list];
  if (!files.length) return;
  const name = $("p-name").value.trim();
  try { localStorage.setItem("portal_name", name); localStorage.setItem("portal_contact", $("p-contact").value); } catch { /* bỏ qua */ }
  $("progress").hidden = false;
  const rows = files.map(file => {
    const row = el("li", "list-group-item d-flex justify-content-between gap-2");
    const label = el("span", "text-break", `${file.name} (${formatSize(file.size)})`);
    const state = el("span", "text-nowrap text-secondary", "Đang chờ…");
    row.append(label, state);
    $("progress").prepend(row);
    return { file, state, label };
  });
  sending++;
  for (const row of rows) {
    const { state } = row;
    let file = row.file;
    if (isCompressible(file)) {
      state.textContent = "Đang nén ảnh…";
      const result = await compressImage(file);
      if (result.error) { state.textContent = "✗ không đọc được ảnh này"; state.className = "text-danger"; continue; }
      if (result.changed) { row.label.textContent = `${result.file.name} (${formatSize(file.size)} → ${formatSize(result.file.size)})`; }
      file = result.file;
    }
    const problem = checkFile(file);
    if (problem) { state.textContent = `✗ ${problem}`; state.className = "text-danger"; continue; }
    state.textContent = "Đang gửi…";
    const form = new FormData();
    form.append("file", file);
    form.set("uploader_name", name);
    form.set("uploader_contact", $("p-contact").value);
    try {
      const { res, data } = await call("POST", form);
      if (res.status === 410) { fail("Link không còn hiệu lực", data.message); return; }
      if (res.ok && data.accepted?.length) { state.textContent = "✓ Đã gửi"; state.className = "text-success"; }
      else {
        const why = data.rejected?.[0]?.message || data.details?.[0]?.message || data.message || `Lỗi ${res.status}`;
        state.textContent = `✗ ${why}`; state.className = "text-danger";
      }
    } catch {
      state.textContent = "✗ Mất kết nối, thử lại"; state.className = "text-danger";
    }
  }
  sending--;
  const refreshed = await call("GET");
  if (refreshed.res.ok) { info = refreshed.data; render(); }
}

for (const id of ["p-files", "p-camera"]) {
  $(id).addEventListener("change", event => { const files = [...event.target.files]; event.target.value = ""; sendFiles(files); });
}
const drop = $("drop");
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove("over"); });
drop.addEventListener("drop", event => sendFiles(event.dataTransfer.files));
window.addEventListener("beforeunload", event => { if (sending) { event.preventDefault(); event.returnValue = ""; } });

load();
