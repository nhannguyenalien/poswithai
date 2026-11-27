import { api } from "./api.js?v=20261124c";
import { requireLogin, getAuthHeaders } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261127a";
import { FORM_LABELS, LINE_COLUMNS, SHEET_CSS, renderForm, totals } from "./doc-form-render.js?v=20261124c";

requireLogin();
initSidebar();

const $ = id => document.getElementById(id);
$("sheet-css").textContent = SHEET_CSS;

const params = new URLSearchParams(location.search);
let form = null;            // { id?, dossier_id, form_type, number, form_date, data, status }
let locked = false;
let dirty = false;

function say(text, kind = "info") {
  const box = $("message");
  box.className = `alert alert-${kind} no-print`;
  box.textContent = text;
  box.hidden = !text;
  if (text && kind === "success") setTimeout(() => { if (box.textContent === text) box.hidden = true; }, 6000);
}
const fail = error => say(error?.message || String(error), "danger");

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}

const getPath = (obj, path) => path.split(".").reduce((o, k) => (o ? o[k] : undefined), obj);
function setPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o[k] = o[k] || {}), obj);
  target[last] = value;
}

/** Các ô nhập ngoài bảng hàng, theo loại phiếu: [đường dẫn dữ liệu, nhãn, kiểu]. */
const FIELDS = {
  order: [["party.name", "Công ty / doanh nghiệp / khách đặt hàng"], ["party.address", "Địa chỉ"]],
  goods_in: [["party.name", "Bên giao hàng"], ["party.address", "Địa chỉ"], ["order_ref.number", "Căn cứ đơn đặt hàng số"], ["order_ref.date", "Ngày đơn đặt hàng", "date"], ["content", "Nội dung"], ["warehouse", "Nhập tại kho"]],
  goods_out: [["party.name", "Bên nhận hàng"], ["party.address", "Địa chỉ"], ["reason", "Lý do xuất"], ["warehouse", "Xuất tại kho"]],
  receipt: [["party.name", "Người nộp tiền"], ["party.address", "Địa chỉ"], ["reason", "Lý do nộp"], ["amount", "Số tiền (VNĐ)", "number"], ["attach.series", "Kèm hoá đơn: ký hiệu"], ["attach.no", "Kèm hoá đơn: số"], ["attach.date", "Kèm hoá đơn: ngày", "date"], ["original_docs", "Chứng từ gốc"]],
};
const ISSUER_FIELDS = [["issuer.name", "Tên cửa hàng / doanh nghiệp"], ["issuer.address", "Địa chỉ"], ["issuer.tax_code", "Mã số thuế"]];

function repaint() {
  const preview = $("preview");
  renderForm(preview, form.form_type, form.number, form.form_date, form.data);
  const wrap = preview.parentElement.parentElement.parentElement;
  const scale = Math.min(1, (wrap.clientWidth - 24) / 794);
  $("scaler").style.transform = `scale(${scale})`;
  $("scaler").style.height = `${1123 * scale}px`;
  if (form.form_type === "receipt") return;
  const t = totals(form.data);
  const totalCell = $("lines-total");
  if (totalCell) totalCell.textContent = `${t.qty ? `${t.qty} món • ` : ""}${t.fee.toLocaleString("en-US")} đ • ${t.weight} chỉ`;
}

function input(path, label, kind = "text") {
  const value = getPath(form, path);
  const control = h(kind === "number" ? "input" : "input", { class: "form-control", type: kind === "number" ? "number" : kind === "date" ? "date" : "text", value: value ?? "", disabled: locked });
  control.addEventListener("input", () => {
    setPath(form, path, kind === "number" ? Number(control.value) || 0 : control.value);
    if (path === "number" || path === "form_date") dirty = true;
    dirty = true; repaint();
  });
  return h("div", { class: "mb-2" }, h("label", { class: "form-label mb-1" }, label), control);
}

function linesEditor() {
  const cols = LINE_COLUMNS[form.form_type];
  const body = h("tbody");
  const draw = () => {
    body.replaceChildren(...form.data.lines.map((line, index) => {
      const row = h("tr", null, h("td", { class: "text-secondary" }, index + 1));
      for (const [key, , kind] of cols) {
        const control = h("input", { class: `form-control form-control-sm${key === "name" ? " wide" : ""}`, type: kind === "text" ? "text" : "number", step: kind === "weight" ? "0.001" : "any", value: line[key] ?? "", disabled: locked });
        control.addEventListener("input", () => {
          line[key] = kind === "text" ? control.value : Number(control.value) || 0;
          if ((key === "fee" || key === "qty") && cols.some(c => c[0] === "total_fee")) { line.total_fee = (Number(line.fee) || 0) * (Number(line.qty) || 1); draw(); }
          dirty = true; repaint();
        });
        row.append(h("td", null, control));
      }
      row.append(h("td", null, locked ? null : h("button", { type: "button", class: "btn btn-sm btn-ghost-danger", title: "Xoá dòng", onclick: () => { form.data.lines.splice(index, 1); dirty = true; draw(); repaint(); } }, "✕")));
      return row;
    }));
  };
  draw();
  const add = h("button", { type: "button", class: "btn btn-sm mt-2", disabled: locked, onclick: () => {
    form.data.lines.push({ name: "", purity: form.data.lines.at(-1)?.purity || "", unit: "Chỉ", qty: 1, stone: "", fee: 0, total_fee: 0, weight: 0 }); dirty = true; draw(); repaint();
  } }, "+ Thêm dòng");
  return h("div", { class: "mb-2" }, h("label", { class: "form-label mb-1" }, "Hàng hoá"),
    h("div", { class: "table-responsive" }, h("table", { class: "table table-sm lines-table" }, h("thead", null, h("tr", null, h("th", null, "#"), ...cols.map(c => h("th", null, c[1])), h("th"))), body)),
    add, h("div", { class: "text-secondary small mt-1", id: "lines-total" }));
}

function buildEditor() {
  const editor = $("editor");
  editor.replaceChildren();
  if (locked) editor.append(h("div", { class: "alert alert-warning" }, "Phiếu đã gửi khách ký nên không sửa được. Cần thay đổi thì lập phiếu mới."));
  editor.append(h("div", { class: "row g-2" }, h("div", { class: "col-7" }, input("number", "Số phiếu")), h("div", { class: "col-5" }, input("form_date", "Ngày lập", "date"))));
  for (const [path, label, kind] of FIELDS[form.form_type]) editor.append(input(`data.${path}`, label, kind));
  if (LINE_COLUMNS[form.form_type]) editor.append(linesEditor());
  const details = h("details", { class: "mt-2" }, h("summary", { class: "text-secondary" }, "Thông tin cửa hàng (lấy từ Cài đặt)"), h("div", { class: "mt-2" }, ISSUER_FIELDS.map(([path, label]) => input(`data.${path}`, label))));
  editor.append(details);
}

async function save() {
  const body = { dossier_id: form.dossier_id, form_type: form.form_type, number: form.number, form_date: form.form_date, data: form.data };
  if (form.id) { await api.put(`/api/doc-forms/${encodeURIComponent(form.id)}`, body); }
  else {
    const created = await api.post("/api/doc-forms", body);
    form.id = created.id; form.number = created.number;
    history.replaceState(null, "", `/doc-form.html?id=${encodeURIComponent(form.id)}`);
  }
  dirty = false;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = h("script", { src });
    s.onload = resolve; s.onerror = () => reject(new Error(`Không tải được ${src}`));
    document.head.append(s);
  });
}

/**
 * Đưa ảnh về thang xám 16 mức: phiếu chỉ có chữ đen trên nền trắng nên không mất gì,
 * nhưng PNG nén nhỏ hơn rất nhiều (PDF ~100 KB thay vì ~220 KB, chữ không bị nhoè như JPEG).
 */
function toGray16(canvas) {
  const out = document.createElement("canvas");
  out.width = canvas.width; out.height = canvas.height;
  const ctx = out.getContext("2d");
  ctx.drawImage(canvas, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height), d = img.data, step = 255 / 15;
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.round(Math.round((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / step) * step);
    d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Chụp tờ phiếu thành PDF A4 (chữ tiếng Việt hiển thị đúng như trên màn hình), ~150 dpi. */
async function makePdf() {
  if (!window.html2canvas) await loadScript("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js");
  if (!window.jspdf) await loadScript("https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js");
  const stage = h("div", { style: "position:fixed;left:-10000px;top:0" });
  const sheet = document.createElement("div");
  stage.append(sheet);
  document.body.append(stage);
  try {
    renderForm(sheet, form.form_type, form.number, form.form_date, form.data);
    const canvas = toGray16(await window.html2canvas(sheet.firstChild, { scale: 1.6, backgroundColor: "#fff", useCORS: true }));
    const pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    const pageW = 210, pageH = 297;
    const imgH = (canvas.height * pageW) / canvas.width;
    const png = canvas.toDataURL("image/png");
    let offset = 0;
    pdf.addImage(png, "PNG", 0, 0, pageW, imgH, undefined, "SLOW");
    while (imgH - (offset += pageH) > 5) { pdf.addPage(); pdf.addImage(png, "PNG", 0, -offset, pageW, imgH, undefined, "SLOW"); }
    return pdf.output("blob");
  } finally { stage.remove(); }
}

async function uploadPdf(blob) {
  const body = new FormData();
  body.append("file", new File([blob], "phieu.pdf", { type: "application/pdf" }));
  return api.upload(`/api/doc-forms/${encodeURIComponent(form.id)}/pdf`, body);
}

$("btn-save").onclick = async () => {
  try { await save(); say("Đã lưu nháp", "success"); } catch (error) { fail(error); }
};
$("btn-pdf").onclick = async () => {
  $("btn-pdf").disabled = true; say("Đang tạo PDF…");
  try {
    if (!locked) await save();
    const blob = await makePdf();
    const res = await uploadPdf(blob);
    say(`Đã lưu PDF vào hồ sơ (${Math.round(res.size_bytes / 1024)} KB). Quay lại hồ sơ để gửi khách ký.`, "success");
    $("btn-back").textContent = "← Về hồ sơ";
    $("btn-back").href = `/documents.html?dossier=${encodeURIComponent(form.dossier_id)}`;
  } catch (error) { fail(error); }
  finally { $("btn-pdf").disabled = false; }
};
$("btn-print").onclick = () => window.print();
window.addEventListener("beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
window.addEventListener("resize", () => form && repaint());

async function init() {
  try {
    if (params.get("id")) {
      const { form: loaded } = await api.get(`/api/doc-forms/${encodeURIComponent(params.get("id"))}`);
      form = loaded; locked = loaded.status !== "draft";
    } else {
      const dossierId = params.get("dossier"), type = params.get("type");
      if (!dossierId || !FORM_LABELS[type]) { say("Thiếu hồ sơ hoặc loại phiếu", "danger"); return; }
      const pre = await api.get(`/api/doc-forms/prefill?${new URLSearchParams({ dossier_id: dossierId, form_type: type })}`);
      form = { dossier_id: dossierId, form_type: type, number: pre.number, form_date: pre.form_date, data: pre.data };
    }
    form.data = { issuer: {}, party: {}, lines: [], attach: {}, order_ref: {}, ...form.data };
    form.data.order_ref = form.data.order_ref || {};
    $("title").textContent = `${FORM_LABELS[form.form_type]}${form.id ? ` ${form.number}` : " (mới)"}`;
    $("btn-back").href = `/documents.html?dossier=${encodeURIComponent(form.dossier_id)}`;
    $("btn-back").textContent = "← Về hồ sơ";
    $("crumb").textContent = locked ? "Đã gửi khách ký" : "Nháp";
    if (locked) { $("btn-save").hidden = true; $("btn-pdf").hidden = true; }
    buildEditor();
    repaint();
  } catch (error) { fail(error); }
}
init();
