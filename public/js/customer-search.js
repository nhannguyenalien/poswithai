// Ô tìm khách dùng chung cho các trang lập hoá đơn, và chống bấm Lưu nhiều lần.
import { api } from "./api.js?v=20261124c";

const tidy = text => String(text ?? "").replace(/\s+/g, " ").trim();

function line(className, text) {
  const node = document.createElement("div");
  node.className = className;
  node.textContent = text;
  return node;
}

/** Một dòng kết quả: tên + thông tin để phân biệt các khách trùng tên. */
function option(customer) {
  const row = document.createElement("div");
  row.className = "ac-item";
  row.setAttribute("role", "option");
  const name = line("fw-medium", tidy(customer.name) || "(Không tên)");
  if (customer.same_name_count > 1) {
    const badge = document.createElement("span");
    badge.className = "badge bg-yellow-lt ms-2";
    badge.textContent = `trùng tên (${customer.same_name_count})`;
    name.append(badge);
  }
  const activity = Number(customer.activity || 0);
  const details = [
    tidy(customer.phone) || "không có SĐT",
    activity ? `${activity} giao dịch` : "chưa giao dịch",
    tidy(customer.address),
    customer.tax_code ? `MST ${tidy(customer.tax_code)}` : "",
    customer.same_name_count > 1 && customer.created_at ? `tạo ${new Date(customer.created_at).toLocaleDateString("vi-VN")}` : "",
  ].filter(Boolean).join(" • ");
  row.append(name, line("small text-muted", details));
  return row;
}

/**
 * @param {{ input: HTMLInputElement, list: HTMLElement, onSelect: (c: object) => void, onType?: () => void }} options
 * onSelect nhận khách đã được gọn khoảng trắng ở tên.
 */
export function attachCustomerSearch({ input, list, onSelect, onType }) {
  let seq = 0, timer = null, first = null;
  const hide = () => list.classList.add("d-none");
  const choose = customer => { seq++; hide(); onSelect({ ...customer, name: tidy(customer.name), phone: tidy(customer.phone), address: customer.address || "" }); };
  const show = (...nodes) => { list.replaceChildren(...nodes); list.classList.remove("d-none"); };

  async function search(term, mine) {
    try {
      const { customers, pagination } = await api.get(`/api/customers?${new URLSearchParams({ search: term, limit: 20 })}`);
      // Bỏ kết quả về trễ của chữ cũ (gõ tiếng Việt gửi nhiều lượt liên tiếp), hoặc khi đã rời ô tìm.
      if (mine !== seq || document.activeElement !== input) return;
      first = customers[0] || null;
      const rows = customers.map(customer => {
        const row = option(customer);
        row.addEventListener("click", () => choose(customer));
        return row;
      });
      const more = pagination?.total - customers.length;
      if (more > 0) rows.push(line("ac-item small text-muted", `Còn ${more} khách nữa, gõ thêm tên hoặc số điện thoại`));
      show(...(rows.length ? rows : [line("ac-item text-muted", "Không tìm thấy")]));
    } catch (error) {
      if (mine === seq) show(line("ac-item text-danger", error.message));
    }
  }

  input.setAttribute("autocomplete", "off");
  input.addEventListener("input", () => {
    onType?.();
    clearTimeout(timer);
    first = null;
    const mine = ++seq;
    const term = input.value.trim();
    if (term.length < 2) return hide();
    timer = setTimeout(() => search(term, mine), 200);
  });
  // Enter = chọn khách đứng đầu danh sách đang hiện.
  input.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || !first || list.classList.contains("d-none")) return;
    event.preventDefault();
    choose(first);
  });
  list.addEventListener("mousedown", event => event.preventDefault());   // giữ con trỏ trong ô tìm khi bấm chọn
  list.style.maxHeight = "320px";
}

/** Chạy action một lần tại một thời điểm, khoá nút trong lúc chờ (tránh tạo trùng khi mạng chậm). */
export function singleFlight(button, action) {
  let running = false;
  return async (...args) => {
    if (running) return;
    running = true;
    const label = button?.textContent;
    if (button) { button.disabled = true; button.textContent = "Đang lưu…"; }
    try { return await action(...args); }
    finally {
      running = false;
      if (button) { button.disabled = false; button.textContent = label; }
    }
  };
}
