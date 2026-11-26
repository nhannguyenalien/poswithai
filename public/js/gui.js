// Trang công khai: khách điền thông tin, chọn file và gửi cho cửa hàng (không cần đăng nhập).
import { CATEGORY_LABELS, formatSize } from "./documents-format.js?v=20261126a";
import { compressImage, isCompressible } from "./image-compress.js?v=20261123d";

const $ = id => document.getElementById(id);
const slug = decodeURIComponent(location.hash.slice(1));
const CUSTOMER_CATEGORIES = ["invoice", "contract", "id_document", "form", "receipt", "other"];
const LABELS = { ...CATEGORY_LABELS, form: "Phiếu đã ký" };
let info = null;
let picked = [];          // { file, original }
let busy = 0;

function show(name) { for (const id of ["state-loading", "state-error", "state-ready"]) $(id).hidden = id !== `state-${name}`; }
function el(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
const api = `/api/public-upload/${encodeURIComponent(slug)}`;

async function load() {
  try {
    const res = await fetch(api);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { $("err-msg").textContent = res.status >= 500 ? "Hệ thống đang bận, vui lòng thử lại sau ít phút." : (data.message || "Link không hợp lệ."); show("error"); return; }
    info = data;
    $("shop").textContent = data.business_name || "";
    $("title").textContent = data.title;
    $("instructions").textContent = data.instructions || "";
    $("hint").textContent = `PDF, Word, Excel, ảnh • tối đa ${data.max_files} file`;
    $("files").accept = [...data.allowed_extensions, "heic", "heif"].map(e => `.${e}`).join(",");
    for (const key of CUSTOMER_CATEGORIES) if (data.categories.includes(key)) $("category").append(new Option(LABELS[key], key));
    $("camera-wrap").hidden = !matchMedia("(pointer: coarse)").matches;
    try { $("name").value = localStorage.getItem("gui_name") || ""; $("phone").value = localStorage.getItem("gui_phone") || ""; } catch { /* trình duyệt chặn storage */ }
    show("ready");
  } catch { $("err-msg").textContent = "Không kết nối được. Vui lòng kiểm tra mạng và tải lại trang."; show("error"); }
}

function renderPicked() {
  $("picked").hidden = !picked.length;
  $("picked").replaceChildren(...picked.map((item, index) => {
    const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2");
    const size = item.file.size < item.original ? `${formatSize(item.original)} → ${formatSize(item.file.size)}` : formatSize(item.file.size);
    li.append(el("span", "text-break", `${item.file.name} (${size})`));
    const remove = el("button", "btn btn-sm btn-ghost-danger", "Bỏ");
    remove.type = "button"; remove.onclick = () => { picked.splice(index, 1); renderPicked(); };
    li.append(remove);
    return li;
  }));
}

// Ảnh được nén ngay khi chọn (3–5 MB → ~300 KB) để gửi nhanh trên 4G.
async function addFiles(list) {
  const problems = [];
  busy++; $("submit").disabled = true; $("msg").textContent = "";
  for (let file of [...list]) {
    const original = file.size;
    if (picked.length >= info.max_files) { problems.push(`Mỗi lần gửi tối đa ${info.max_files} file`); break; }
    if (isCompressible(file)) {
      $("msg").textContent = `Đang xử lý ${file.name}…`;
      const result = await compressImage(file);
      if (result.error) { problems.push(`${file.name}: không đọc được ảnh này`); continue; }
      file = result.file;
    }
    const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    if (!info.allowed_extensions.includes(ext)) problems.push(`${file.name}: loại file không được hỗ trợ`);
    else if (!file.size) problems.push(`${file.name}: file rỗng`);
    else if (file.size > info.max_file_mb * 1024 * 1024) problems.push(`${file.name}: lớn hơn ${info.max_file_mb} MB`);
    else picked.push({ file, original });
  }
  busy--; $("submit").disabled = busy > 0;
  $("msg").textContent = [...new Set(problems)].join("\n");
  renderPicked();
}

for (const id of ["files", "camera"]) $(id).addEventListener("change", e => { const files = [...e.target.files]; e.target.value = ""; addFiles(files); });
const drop = $("drop");
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, e => { e.preventDefault(); drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, e => { e.preventDefault(); drop.classList.remove("over"); });
drop.addEventListener("drop", e => addFiles(e.dataTransfer.files));

function problem(message, field) { $("msg").textContent = message; if (field) $(field).focus(); }

$("form").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  const name = $("name").value.trim(), phone = $("phone").value.trim();
  if (name.length < 2) return problem("Vui lòng nhập họ tên", "name");
  if (phone.replace(/\D/g, "").length < 9) return problem("Vui lòng nhập số điện thoại hợp lệ", "phone");
  if (!picked.length) return problem("Vui lòng chọn ít nhất 1 file");
  if (picked.reduce((sum, p) => sum + p.file.size, 0) > info.max_total_mb * 1024 * 1024) return problem(`Tổng dung lượng tối đa ${info.max_total_mb} MB. Hãy gửi thành nhiều lần.`);
  const body = new FormData();
  body.set("name", name); body.set("phone", phone); body.set("category", $("category").value); body.set("note", $("note").value);
  body.set("website", $("website").value);
  for (const item of picked) body.append("file", item.file);
  try { localStorage.setItem("gui_name", name); localStorage.setItem("gui_phone", phone); } catch { /* bỏ qua */ }
  $("submit").disabled = true; $("submit").textContent = "Đang gửi…"; $("msg").textContent = "";
  try {
    const res = await fetch(api, { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.details?.[0]?.message || data.message || `Lỗi ${res.status}`);
    const failed = (data.rejected || []).map(r => `${r.file_name}: ${r.message}`);
    $("done-code").textContent = data.code;
    $("done-detail").textContent = `Đã nhận ${data.accepted.length} file. Cửa hàng sẽ liên hệ nếu cần bổ sung.${failed.length ? `\nChưa nhận được: ${failed.join("; ")}` : ""}`;
    picked = []; renderPicked(); $("note").value = "";
    $("form").hidden = true; $("done").hidden = false;
    window.scrollTo({ top: 0 });
  } catch (error) {
    problem(error.message === "Failed to fetch" ? "Mất kết nối, vui lòng thử lại (file vẫn còn đây)" : error.message);
  } finally { $("submit").disabled = false; $("submit").textContent = "Gửi cho cửa hàng"; }
});
$("again").onclick = () => { $("done").hidden = true; $("form").hidden = false; };
window.addEventListener("beforeunload", e => { if (picked.length) { e.preventDefault(); e.returnValue = ""; } });

load();
