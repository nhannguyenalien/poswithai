// Dựng nội dung 4 phiếu gia công (đúng bố cục phiếu giấy của cửa hàng) từ dữ liệu JSON.
// Một nơi duy nhất cho: xem trước, in, và xuất PDF — nên 3 bản luôn giống nhau.
import { moneyWords, goldWeightWords } from "./vi-words.js?v=20261124c";

export const FORM_LABELS = {
  order: "Đơn đặt hàng gia công",
  goods_in: "Phiếu nhập kho",
  goods_out: "Phiếu xuất kho",
  receipt: "Phiếu thu",
};

/** Cột bảng hàng theo từng loại phiếu: [khoá dữ liệu, tiêu đề, kiểu]. */
export const LINE_COLUMNS = {
  order: [["name", "Tên mặt hàng", "text"], ["purity", "Tuổi vàng", "text"], ["unit", "Đvt", "text"], ["qty", "Số món", "number"], ["stone", "Đá", "text"], ["fee", "Giá công", "money"], ["total_fee", "Tổng công", "money"], ["weight", "Tổng trọng lượng vàng", "weight"]],
  goods_out: [["name", "Tên sản phẩm", "text"], ["purity", "Tuổi", "text"], ["unit", "ĐVT", "text"], ["qty", "Số món", "number"], ["stone", "Đá", "text"], ["fee", "Công", "money"], ["total_fee", "Tổng công", "money"], ["weight", "Tổng trọng lượng vàng", "weight"]],
  goods_in: [["name", "Tên sản phẩm", "text"], ["unit", "ĐVT", "text"], ["purity", "Tuổi", "text"], ["weight", "Trọng lượng vàng", "weight"]],
};

const money = n => (Number(n) || 0).toLocaleString("en-US");
const weight = n => (Number(n) || 0).toFixed(2);
const sum = (lines, key) => lines.reduce((total, l) => total + (Number(l[key]) || 0), 0);

export function totals(data) {
  const lines = data.lines || [];
  return { qty: sum(lines, "qty"), fee: sum(lines, "total_fee"), weight: Math.round(sum(lines, "weight") * 1000) / 1000 };
}

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) for (const [key, value] of Object.entries(props)) { if (key === "class") node.className = value; else node.setAttribute(key, value); }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}
const field = (label, value) => el("p", { class: "f-line" }, `${label} `, el("span", { class: "f-val" }, value || ""));

function dateLine(iso, prefix = "") {
  const [y, m, d] = String(iso || "").slice(0, 10).split("-");
  return y ? `${prefix}Ngày ${d} tháng ${m} năm ${y}` : `${prefix}Ngày      tháng      năm`;
}

function table(type, data) {
  const cols = LINE_COLUMNS[type];
  const lines = data.lines || [];
  const t = totals(data);
  const cell = (line, [key, , kind]) => kind === "money" ? money(line[key]) : kind === "weight" ? weight(line[key]) : kind === "number" ? String(Number(line[key]) || "") : String(line[key] ?? "");
  const head = el("tr", null, el("th", null, "Stt"), ...cols.map(c => el("th", null, c[1])));
  const rows = lines.map((line, i) => el("tr", null, el("td", { class: "c" }, i + 1), ...cols.map(c => el("td", { class: ["money", "weight", "number"].includes(c[2]) ? "r" : "" }, cell(line, c)))));
  const foot = el("tr", { class: "tot" }, el("td", { colspan: 1 }), ...cols.map(([key, , kind]) =>
    el("td", { class: "r" }, key === "name" ? "Tổng:" : key === "qty" ? String(t.qty || "") : key === "total_fee" ? money(t.fee) : key === "weight" ? weight(t.weight) : "")));
  return el("table", { class: "f-table" }, el("thead", null, head), el("tbody", null, ...rows), el("tfoot", null, foot));
}

function signers(names) {
  return el("div", { class: "f-sign", style: `grid-template-columns:repeat(${names.length},1fr)` },
    ...names.map(([title, hint]) => el("div", null, el("b", null, title), el("div", { class: "hint" }, hint))));
}
const nation = () => el("div", { class: "f-nation" }, el("b", null, "CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM"), el("div", null, el("b", null, "Độc Lập – Tự do – Hạnh phúc")));
const weightSummary = data => { const w = totals(data).weight; return [el("p", { class: "f-line" }, `Tổng trọng lượng vàng : ${w} chỉ`), el("p", { class: "f-line" }, `(Viết bằng chữ): ${goldWeightWords(w)}`)]; };

/** Dựng 1 phiếu vào phần tử `root` (xoá nội dung cũ). */
export function renderForm(root, type, number, date, data) {
  const issuer = data.issuer || {}, party = data.party || {};
  root.replaceChildren();
  const sheet = el("div", { class: `f-sheet f-${type}` });
  if (type === "order") {
    sheet.append(nation(), el("h2", null, "ĐƠN ĐẶT HÀNG GIA CÔNG"), el("div", { class: "f-no" }, `Số: ${number}`),
      field("Kính gửi:", issuer.name), field("Công ty/doanh nghiệp:", party.name), field("Địa chỉ:", party.address),
      el("p", { class: "f-line" }, "Có nhu cầu đặt hàng tại quý công ty theo chi tiết sản phẩm như sau:"),
      table("order", data), ...weightSummary(data), el("p", { class: "f-date" }, dateLine(date)),
      el("div", { class: "f-sign one" }, el("div", null, el("b", null, "Bên đặt hàng"))));
  } else if (type === "goods_in" || type === "goods_out") {
    const isIn = type === "goods_in";
    sheet.append(el("div", { class: "f-top" }, el("div", { class: "f-issuer" }, el("b", null, issuer.name || "")), nation()),
      el("h2", null, isIn ? "PHIẾU NHẬP KHO" : "PHIẾU XUẤT KHO"), el("div", { class: "f-no" }, `Số: ${number}`));
    if (isIn) {
      const ref = data.order_ref || {};
      sheet.append(el("p", { class: "f-line" }, `Căn cứ đơn đặt hàng Số: ${ref.number || ""}, ${dateLine(ref.date).replace("Ngày", "Ngày")} giữa ${party.name || ""} và ${issuer.name || ""}`),
        field("Bên giao hàng:", party.name), field("Địa chỉ:", party.address), field("Nội dung:", data.content), field("Nhập tại kho:", data.warehouse));
    } else {
      sheet.append(field("Bên nhận hàng :", party.name), field("Địa chỉ:", party.address), field("Lý do xuất:", data.reason), field("Xuất tại kho:", data.warehouse));
    }
    sheet.append(table(type, data), ...weightSummary(data), el("p", { class: "f-date" }, dateLine(date)),
      signers(isIn
        ? [["Người lập phiếu", "(Ký, họ tên)"], ["Người giao hàng", "(Ký, họ tên, đóng dấu)"], ["Thủ kho", "(Ký, họ tên)"], ["Giám đốc", "(Ký, họ tên, đóng dấu)"]]
        : [["Người lập phiếu", "(Ký, họ tên)"], ["Người nhận hàng", "(Ký, họ tên, đóng dấu)"], ["Thủ kho", "(Ký, họ tên)"], ["Giám đốc", "(Ký, họ tên, đóng dấu)"]]));
  } else {
    const a = data.attach || {};
    sheet.append(el("div", { class: "f-issuer left" }, el("b", null, issuer.name || ""), el("div", null, el("b", null, `Mã số thuế: ${issuer.tax_code || ""}`)), el("div", null, el("b", null, `Địa chỉ: ${issuer.address || ""}`))),
      el("h2", null, "PHIẾU THU"), el("div", { class: "f-no" }, dateLine(date)),
      field("Họ và tên người nộp tiền :", party.name), field("Địa chỉ:", party.address), field("Lý do nộp:", data.reason),
      el("p", { class: "f-line" }, "Số tiền: ", el("span", { class: "f-val" }, money(data.amount)), "  VNĐ"),
      el("p", { class: "f-line" }, `Viết bằng chữ: ${moneyWords(data.amount)}`),
      el("p", { class: "f-line" }, `Kèm theo: hóa đơn ký hiệu ${a.series || "……………………"}, số ${a.no || "………………"} ${dateLine(a.date || date).toLowerCase()}`),
      el("p", { class: "f-line" }, `Chứng từ gốc ${data.original_docs || ""}`),
      signers([["Giám đốc", "(Ký tên, đóng dấu)"], ["Kế toán", "(Ký, họ tên)"], ["Người nộp tiền", "(Ký, họ tên)"], ["Người lập phiếu", "(Ký, họ tên)"], ["Thủ quỹ", "(Ký, họ tên)"]]),
      el("p", { class: "f-line f-received" }, `Đã nhận đủ số tiền: ${moneyWords(data.amount).replace(/^./, c => c)}`));
  }
  root.append(sheet);
  return sheet;
}

/** CSS cho tờ phiếu (A4, chữ Times như phiếu giấy). Dùng chung cho trang lập phiếu, in và PDF. */
export const SHEET_CSS = `
.f-sheet{width:794px;min-height:1123px;box-sizing:border-box;padding:56px 60px;background:#fff;color:#000;font-family:"Times New Roman",Times,serif;font-size:16px;line-height:1.5}
.f-sheet h2{text-align:center;font-size:24px;margin:18px 0 2px;font-weight:700}
.f-sheet .f-no{text-align:center;font-weight:700;margin-bottom:16px}
.f-sheet .f-nation{text-align:center}
.f-sheet .f-top{display:flex;justify-content:space-between;gap:16px}
.f-sheet .f-top .f-issuer{width:42%;text-align:center}
.f-sheet .f-top .f-nation{width:55%}
.f-sheet .f-line{margin:6px 0}
.f-sheet .f-val{font-weight:400}
.f-sheet .f-table{width:100%;border-collapse:collapse;margin:14px 0 8px;font-size:14px}
.f-sheet .f-table th,.f-sheet .f-table td{border:1px solid #000;padding:4px 6px}
.f-sheet .f-table th{text-align:center}
.f-sheet .f-table td.r{text-align:right}.f-sheet .f-table td.c{text-align:center}
.f-sheet .f-table tr.tot td{font-weight:700}
.f-sheet .f-date{text-align:right;margin:18px 0 6px;font-style:italic}
.f-sheet .f-sign{display:grid;margin-top:12px;text-align:center}
.f-sheet .f-sign.one{display:block;text-align:right;padding-right:70px}
.f-sheet .f-sign .hint{font-style:italic;font-size:14px}
.f-sheet .f-issuer.left{text-align:left}
.f-sheet .f-received{margin-top:70px}
@media print{body *{visibility:hidden}.f-sheet,.f-sheet *{visibility:visible}.f-sheet{position:absolute;left:0;top:0;padding:40px 50px}}
`;
