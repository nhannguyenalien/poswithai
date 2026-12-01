// Trang In tem: lọc nhanh, chọn nhiều mặt hàng, in một lần.
import { api } from "./api.js?v=20261124c";
import { requireLogin } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261201d";
import { activityAt, defaultQty, filterItems, findByCode, parseCodes, recentQty } from "./label-picker-filter.js?v=20261201d";
import { MAX_COPIES, MAX_LABELS, labelJobUrl } from "./label-job.js?v=20261201d";

requireLogin();
initSidebar();

const MAX_ROWS = 300;       // vẽ nhiều hơn thì gõ lọc bị giật; "chọn tất cả" vẫn tính đủ
const MAX_ITEMS = 500;      // số mã tối đa một lần in
const TYPES = { gold: "Vàng", silver: "Bạc", fashion: "Thời trang", phone: "Điện thoại" };
const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat("vi-VN").format(n || 0);

let items = [];
let shown = [];
let days = 0;
const picked = new Map();   // variant_id → số tem; giữ nguyên khi đổi bộ lọc

function cell(content, className) {
  const td = document.createElement("td");
  if (className) td.className = className;
  td.append(...[content].flat());
  return td;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Khi không lọc theo ngày, cột "Vừa nhập" vẫn cho biết hàng nhập hôm nay.
const windowDays = () => days || 1;
const qtyFor = item => defaultQty(item, $("qty-mode").value, days);

function setQty(item, qty) {
  const value = Math.min(MAX_COPIES, Math.max(0, Math.floor(Number(qty)) || 0));
  if (value) picked.set(item.variant_id, value);
  else picked.delete(item.variant_id);
}

function row(item) {
  const tr = document.createElement("tr");
  const check = element("input", "form-check-input");
  check.type = "checkbox";
  check.setAttribute("aria-label", `Chọn ${item.sku}`);
  const input = element("input", "form-control form-control-sm");
  input.type = "number"; input.min = "0"; input.max = String(MAX_COPIES); input.inputMode = "numeric";
  input.setAttribute("aria-label", `Số tem ${item.sku}`);
  const minus = element("button", "btn btn-sm btn-icon", "−");
  const plus = element("button", "btn btn-sm btn-icon", "+");
  minus.type = plus.type = "button";

  const show = () => {
    const qty = picked.get(item.variant_id) || 0;
    check.checked = qty > 0;
    input.value = qty || "";
    tr.classList.toggle("picked", qty > 0);
  };
  const change = qty => { setQty(item, qty); show(); summarize(); };
  minus.onclick = () => change((picked.get(item.variant_id) || 0) - 1);
  plus.onclick = () => change((picked.get(item.variant_id) || 0) + 1);
  input.oninput = () => { setQty(item, input.value); check.checked = picked.has(item.variant_id); tr.classList.toggle("picked", check.checked); summarize(); };
  tr.onclick = event => {
    if (event.target.closest(".qty-box")) return;
    change(picked.has(item.variant_id) ? 0 : qtyFor(item));
  };

  const box = element("div", "qty-box");
  box.append(minus, input, plus);
  const group = element("div", "small text-secondary", item.brand_name || "");
  const imported = recentQty(item, windowDays());
  tr.append(
    cell(check),
    cell(item.sku, "fw-medium text-nowrap"),
    cell(item.product_name),
    cell([element("div", "", item.category_name || "—"), group]),
    cell(money(item.price), "text-end text-nowrap"),
    cell(String(item.stock), "text-center"),
    cell(imported ? element("span", "badge bg-green-lt", `+${imported}`) : "", "text-center"),
    cell(box, "text-center text-nowrap"),
  );
  show();
  return tr;
}

function filters() {
  return { search: $("search").value, days, type: $("f-type").value, category: $("f-category").value, brand: $("f-brand").value, inStock: $("f-stock").checked };
}

function render() {
  shown = $("f-picked").checked
    ? items.filter(i => picked.has(i.variant_id)).sort((a, b) => activityAt(b) - activityAt(a))
    : filterItems(items, filters());
  $("count").textContent = $("f-picked").checked ? `${shown.length} mã đã chọn` : `${shown.length} mã phù hợp`;
  if (shown.length) $("rows").replaceChildren(...shown.slice(0, MAX_ROWS).map(row));
  else {
    const td = cell(items.length ? "Không có mặt hàng nào khớp bộ lọc" : "Chưa có mặt hàng", "text-center text-secondary py-4");
    td.colSpan = 8;
    const tr = document.createElement("tr");
    tr.append(td);
    $("rows").replaceChildren(tr);
  }
  $("more").hidden = shown.length <= MAX_ROWS;
  $("more").textContent = `Đang hiện ${MAX_ROWS} mã đầu, còn ${shown.length - MAX_ROWS} mã. Gõ thêm hoặc lọc để thu hẹp.`;
  summarize();
}

function summarize() {
  const labels = [...picked.values()].reduce((a, b) => a + b, 0);
  const tooMany = picked.size > MAX_ITEMS || labels > MAX_LABELS;
  $("summary").textContent = !picked.size ? "Chưa chọn mã nào"
    : `Đã chọn ${picked.size} mã · ${labels} tem${tooMany ? ` — tối đa ${MAX_ITEMS} mã, ${MAX_LABELS} tem mỗi lần` : ""}`;
  $("btn-print").textContent = labels ? `🖨️ In ${labels} tem` : "🖨️ In tem";
  $("btn-print").disabled = !labels || tooMany;
  $("btn-test").disabled = $("btn-none").disabled = !picked.size;
  const selected = shown.filter(i => picked.has(i.variant_id)).length;
  $("pick-all").checked = shown.length > 0 && selected === shown.length;
  $("pick-all").indeterminate = selected > 0 && selected < shown.length;
}

// Enter: mỗi mã gõ / quét được cộng vào danh sách in. Quét lại cùng mã thì thêm 1 tem.
function addTyped() {
  const text = $("search").value.trim();
  if (!text) return;
  const codes = parseCodes(text);
  let found = codes.map(c => ({ ...c, item: findByCode(items, c.code) }));
  if (!found.every(f => f.item)) {
    if (shown.length !== 1) {
      $("hint").textContent = shown.length ? "Còn nhiều mã khớp: bấm vào dòng cần chọn, hoặc gõ đủ mã." : `Không tìm thấy “${text}”.`;
      return;
    }
    found = [{ item: shown[0], qty: null }];
  }
  for (const { item, qty } of found) {
    const current = picked.get(item.variant_id);
    setQty(item, qty ?? (current ? current + 1 : qtyFor(item)));
  }
  $("hint").textContent = "Đã chọn " + found.map(f => `${f.item.sku} (${picked.get(f.item.variant_id) || 0} tem)`).join(", ");
  $("search").value = "";
  render();
}

function print(list) {
  if (!window.open(labelJobUrl(list), "_blank")) $("hint").textContent = "Trình duyệt đang chặn cửa sổ in. Cho phép cửa sổ bật lên rồi bấm lại.";
}

function fillSelect(select, first, values, label = v => v) {
  const current = select.value;
  select.replaceChildren(new Option(first, ""), ...values.map(v => new Option(label(v), v)));
  select.value = values.includes(current) ? current : "";
}

async function load() {
  try {
    ({ items } = await api.get("/api/labels/items"));
  } catch (error) {
    $("count").textContent = "Không tải được danh sách: " + error.message;
    return;
  }
  const unique = key => [...new Set(items.map(i => i[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  fillSelect($("f-type"), "Mọi ngành", unique("product_type"), v => TYPES[v] || "Khác");
  fillSelect($("f-category"), "Mọi danh mục", unique("category_name"));
  fillSelect($("f-brand"), "Mọi nhà SX", unique("brand_name"));
  const ids = new Set(items.map(i => i.variant_id));
  for (const id of picked.keys()) if (!ids.has(id)) picked.delete(id);
  render();
}

$("search").addEventListener("input", () => { $("hint").textContent = ""; $("f-picked").checked = false; render(); });
$("search").addEventListener("keydown", event => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); addTyped(); } });
for (const id of ["f-type", "f-category", "f-brand", "f-stock", "f-picked"]) $(id).addEventListener("change", render);
$("days").addEventListener("click", event => {
  const button = event.target.closest("[data-days]");
  if (!button) return;
  days = Number(button.dataset.days);
  for (const b of $("days").children) b.classList.toggle("active", b === button);
  $("f-picked").checked = false;
  render();
});
$("btn-clear-filter").onclick = () => {
  $("search").value = ""; $("f-type").value = ""; $("f-category").value = ""; $("f-brand").value = "";
  $("f-stock").checked = false; $("f-picked").checked = false;
  $("days").querySelector('[data-days="0"]').click();
};
$("qty-mode").addEventListener("change", () => {
  for (const item of items) if (picked.has(item.variant_id)) setQty(item, qtyFor(item));
  render();
});
$("pick-all").addEventListener("change", () => {
  for (const item of shown) {
    if (!$("pick-all").checked) picked.delete(item.variant_id);
    else if (!picked.has(item.variant_id)) setQty(item, qtyFor(item));
  }
  render();
});
$("btn-none").onclick = () => { picked.clear(); $("f-picked").checked = false; render(); };
// In theo thứ tự đang hiển thị (mới nhất trước).
const job = () => [...items].sort((a, b) => activityAt(b) - activityAt(a))
  .filter(i => picked.has(i.variant_id)).map(i => ({ id: i.variant_id, qty: picked.get(i.variant_id) }));
$("btn-print").onclick = () => print(job());
$("btn-test").onclick = () => print([{ ...job()[0], qty: 1 }]);
$("btn-reload").onclick = load;

load().then(() => $("search").focus());
