// Hộp "Nguồn gốc": xem hoá đơn nhập của một sản phẩm, và thêm chứng từ cho một hay nhiều sản phẩm.
import { api } from "./api.js?v=20261124c";
import { getAuthHeaders } from "./auth.js";
import { compressImage } from "./image-compress.js?v=20261123d";

let modal = null;
let fileUrl = null;
let generation = 0;     // bỏ kết quả của lần mở trước nếu người dùng đã chuyển sang sản phẩm khác

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

const shown = field => {
  if (field.type === "money" && Number.isFinite(Number(field.value))) return Number(field.value).toLocaleString("vi-VN") + " đ";
  const date = field.type === "date" && String(field.value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return date ? `${date[3]}/${date[2]}/${date[1]}` : String(field.value);
};

function releaseFile() {
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
}

function build() {
  const root = el("div", { class: "modal modal-blur fade", id: "modal-sources", tabindex: "-1" });
  root.innerHTML = `<div class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable"><div class="modal-content">
    <div class="modal-header"><h5 class="modal-title">📎 <span id="sources-name"></span></h5>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button></div>
    <div class="modal-body" id="sources-body"></div>
  </div></div>`;
  document.body.append(root);
  root.addEventListener("hidden.bs.modal", () => { generation++; releaseFile(); root.querySelector("#sources-body").replaceChildren(); });
  return root;
}

// File nằm trong kho riêng: phải tải kèm đăng nhập rồi mới xem được.
async function showFile(doc, viewer) {
  const current = ++generation;
  releaseFile();
  viewer.replaceChildren(el("p", { class: "p-3 text-secondary" }, "Đang tải file…"));
  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/file?inline=1`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Lỗi ${res.status}`);
    const blob = await res.blob();
    if (current !== generation) return;
    fileUrl = URL.createObjectURL(blob);
    const actions = el("div", { class: "btn-list mb-2" },
      el("a", { class: "btn btn-sm btn-primary", href: fileUrl, target: "_blank", rel: "noopener" }, "Mở tab mới"),
      el("a", { class: "btn btn-sm", href: fileUrl, download: doc.file_name }, "Tải về"));
    let preview = el("p", { class: "text-secondary" }, "Loại file này không xem trước được, hãy bấm “Tải về”.");
    if (doc.mime_type === "application/pdf") preview = el("iframe", { src: fileUrl, title: doc.file_name, style: "width:100%;height:65vh;border:1px solid #e2e8f0" });
    else if (doc.mime_type.startsWith("image/")) preview = el("img", { src: fileUrl, alt: doc.file_name, style: "max-width:100%" });
    viewer.replaceChildren(actions, preview);
  } catch (error) {
    if (current === generation) viewer.replaceChildren(el("p", { class: "p-3 text-danger" }, "Không mở được file: " + error.message));
  }
}

const CATEGORIES = [["invoice", "Hoá đơn"], ["contract", "Hợp đồng"], ["receipt", "Phiếu thu / chi"], ["other", "Giấy tờ khác (kiểm định, xuất xứ…)"]];
const MAX_CODES_SHOWN = 30;

function input(label, props, hint) {
  const control = el(props.type === "select" ? "select" : "input", {
    ...props, ...(props.type === "select" ? {} : { type: props.type || "text" }),
    class: props.type === "select" ? "form-select" : "form-control",
  });
  if (props.type === "select") control.removeAttribute("type");
  const wrap = el("label", { class: "col-md-6 d-block" }, el("span", { class: "form-label" }, label), control,
    hint ? el("span", { class: "form-hint" }, hint) : null);
  return { wrap, control };
}

/** Form tải chứng từ. products = [{ id, sku, brand }]; dossierId = hồ sơ chọn sẵn. */
function attachForm(products, { dossierId = "", onSaved, onCancel }) {
  const codes = products.map(p => p.sku);
  const brands = [...new Set(products.map(p => p.brand || ""))];
  const file = input("File chứng từ (PDF, ảnh, Word, Excel)", { type: "file", multiple: "", accept: ".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx" });
  const target = input("Lưu vào", { type: "select" });
  target.control.append(new Option("➕ Hồ sơ mới", ""));
  const category = input("Loại chứng từ", { type: "select" });
  category.control.append(...CATEGORIES.map(([value, label]) => new Option(label, value)));
  const supplier = input("Nhà sản xuất / nhà cung cấp", { maxlength: "200" });
  if (brands.length === 1) supplier.control.value = brands[0];
  const number = input("Số hoá đơn", { maxlength: "100", placeholder: "Không bắt buộc" });
  const date = input("Ngày hoá đơn", { type: "date" });
  const name = input("Tên hồ sơ", { maxlength: "200", placeholder: "Để trống sẽ tự đặt tên" });
  const newOnly = [supplier, number, date, name];
  const hint = el("div", { class: "form-hint mb-2" });
  const message = el("div", { class: "mt-2", role: "status" });
  const submit = el("button", { type: "submit", class: "btn btn-primary" }, "Lưu chứng từ");

  const sync = () => {
    const isNew = !target.control.value;
    for (const field of newOnly) field.wrap.classList.toggle("d-none", !isNew);
    hint.textContent = isNew ? "" : "Có thể không chọn file: chỉ gắn thêm các mã này vào hồ sơ đã chọn.";
  };
  target.control.addEventListener("change", sync);
  // Danh sách hồ sơ có sẵn: lỗi thì vẫn tạo hồ sơ mới được.
  api.get("/api/dossiers?limit=100&status=open").then(({ items }) => {
    target.control.append(...items.map(d => new Option(`${d.code} — ${d.name}`, d.id)));
    if (dossierId && items.some(d => d.id === dossierId)) target.control.value = dossierId;
    else if (dossierId) target.control.append(new Option("Hồ sơ đang xem", dossierId, true, true));
    sync();
  }).catch(error => { hint.textContent = "Không tải được danh sách hồ sơ: " + error.message; });

  const list = codes.slice(0, MAX_CODES_SHOWN).join(", ") + (codes.length > MAX_CODES_SHOWN ? ` … và ${codes.length - MAX_CODES_SHOWN} mã khác` : "");
  const form = el("form", {},
    el("div", { class: "alert alert-info py-2" }, el("div", {}, el("strong", {}, `Gắn cho ${codes.length} sản phẩm: `), list)),
    el("div", { class: "row g-3 mb-2" }, file.wrap, target.wrap, ...newOnly.map(f => f.wrap), category.wrap),
    hint,
    el("div", { class: "btn-list" }, submit, onCancel ? el("button", { type: "button", class: "btn", onclick: onCancel }, "Quay lại") : null),
    message);
  sync();

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const say = (text, kind = "secondary") => { message.className = `mt-2 text-${kind}`; message.textContent = text; };
    const chosen = [...file.control.files];
    if (!target.control.value && !chosen.length) return say("Chọn ít nhất 1 file chứng từ.", "danger");
    submit.disabled = true;
    try {
      const body = new FormData();
      body.set("product_ids", JSON.stringify(products.map(p => p.id)));
      body.set("category", category.control.value);
      if (target.control.value) body.set("dossier_id", target.control.value);
      else for (const [key, field] of [["supplier", supplier], ["number", number], ["date", date], ["name", name]]) body.set(key, field.control.value);
      for (const original of chosen) {
        say(`Đang xử lý ${original.name}…`);
        const result = await compressImage(original);   // ảnh chụp 2–5 MB → ~300 KB
        if (result.error) throw new Error(`Không đọc được ảnh “${original.name}”`);
        body.append("file", result.file);
      }
      say("Đang lưu…");
      onSaved(await api.upload("/api/product-sources", body));
    } catch (error) {
      say(error.message, "danger");
      submit.disabled = false;
    }
  });
  return form;
}

function savedNotice(result) {
  const failed = result.failed.length ? ` Lỗi ${result.failed.length} file: ${result.failed.map(f => `${f.file_name} (${f.message})`).join("; ")}` : "";
  return el("div", { class: `alert alert-${failed ? "warning" : "success"} d-flex flex-wrap gap-2 align-items-center` },
    el("span", {}, `Đã gắn ${result.codes.length} sản phẩm vào hồ sơ ${result.dossier.code}` + (result.uploaded.length ? `, tải lên ${result.uploaded.length} file.` : ".") + failed),
    el("a", { class: "btn btn-sm ms-auto", href: `/documents.html?dossier=${encodeURIComponent(result.dossier.id)}` }, "Mở hồ sơ"));
}

function render(data, body, productId, notice) {
  const product = { id: productId, sku: data.codes[0], brand: data.brand };
  const add = dossierId => {
    generation++;
    releaseFile();
    body.replaceChildren(attachForm([product], {
      dossierId,
      onCancel: () => load(productId),
      onSaved: result => load(productId, savedNotice(result)),
    }));
  };
  const addButton = el("button", { type: "button", class: "btn btn-primary mb-3", onclick: () => add("") }, "➕ Thêm chứng từ");
  if (!data.sources.length) {
    body.replaceChildren(...[notice,
      el("p", { class: "mb-3" }, `Chưa có hoá đơn nào gắn với mã ${data.codes.join(", ")}.`),
      addButton].filter(Boolean));
    return;
  }
  const viewer = el("div", { class: "mt-3" });
  const files = data.sources.flatMap(s => s.documents);
  body.replaceChildren(...[notice, addButton].filter(Boolean), ...data.sources.map(source => el("div", { class: "mb-3" },
    el("div", { class: "d-flex flex-wrap gap-2 align-items-center mb-2" },
      el("strong", {}, source.name),
      el("button", { type: "button", class: "btn btn-sm ms-auto", onclick: () => add(source.id) }, "➕ Thêm file"),
      el("a", { class: "btn btn-sm", href: `/documents.html?dossier=${encodeURIComponent(source.id)}` }, `Mở hồ sơ ${source.code}`)),
    el("dl", { class: "row small mb-2" }, ...source.fields.flatMap(f => [
      el("dt", { class: "col-sm-3 text-secondary fw-normal" }, f.label),
      el("dd", { class: "col-sm-9 mb-1" }, shown(f))])),
    source.documents.length
      ? el("div", { class: "btn-list" }, ...source.documents.map(doc =>
        el("button", { type: "button", class: "btn btn-sm btn-outline-primary", onclick: () => showFile(doc, viewer) }, `📄 ${doc.title || doc.file_name}`)))
      : el("div", { class: "text-secondary small" }, "Hồ sơ này chưa có file đã duyệt."))), viewer);
  if (files.length === 1) showFile(files[0], viewer);   // chỉ một file thì mở luôn
}

function open(title) {
  modal ||= build();
  generation++;
  releaseFile();
  modal.querySelector("#sources-name").textContent = title;
  window.bootstrap.Modal.getOrCreateInstance(modal).show();
  return modal.querySelector("#sources-body");
}

async function load(productId, notice) {
  const body = modal.querySelector("#sources-body");
  const current = ++generation;
  releaseFile();
  body.replaceChildren(el("p", { class: "text-secondary" }, "Đang tìm hoá đơn…"));
  try {
    const data = await api.get(`/api/products/${encodeURIComponent(productId)}/sources`);
    if (current !== generation) return;
    modal.querySelector("#sources-name").textContent = `Nguồn gốc — ${data.name}`;
    render(data, body, productId, notice);
  } catch (error) {
    if (current === generation) body.replaceChildren(...[notice, el("p", { class: "text-danger" }, error.message)].filter(Boolean));
  }
}

export function openSources(productId) {
  open("Nguồn gốc");
  return load(productId);
}

/** Thêm chứng từ cho nhiều sản phẩm đã chọn. */
export function openAttach(products, { onSaved } = {}) {
  const body = open(`Thêm chứng từ — ${products.length} sản phẩm`);
  body.replaceChildren(attachForm(products, {
    onSaved: result => { generation++; body.replaceChildren(savedNotice(result)); onSaved?.(result); },
  }));
}
