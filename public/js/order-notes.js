import { getToken, requireLogin } from "/js/auth.js";
import { initSidebar } from "/js/sidebar.js?v=order-notes";
import { api } from "/js/api.js";

const filters = document.getElementById("filters");
const list = document.getElementById("note-list");
const status = document.getElementById("note-status");
const pagination = document.getElementById("pagination");
const prev = document.getElementById("prev");
const next = document.getElementById("next");
const formatter = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });
let activeFilters = new URLSearchParams(new FormData(filters));
let page = 1;
let latestLoad = 0;

function renderNote(order) {
  const row = document.getElementById("note-row").content.firstElementChild.cloneNode(true);
  const find = selector => row.querySelector(selector);
  const link = find("[data-number]");
  const note = find("[data-note]");
  const edit = find("[data-edit]");
  const form = find("[data-form]");
  const field = find("textarea");
  const error = find("[data-error]");
  const save = find('[type="submit"]');
  const cancel = find("[data-cancel]");
  link.href = "/orders-list.html?open=" + encodeURIComponent(order.id);
  link.textContent = order.order_number;
  find("[data-meta]").textContent = [
    order.customer_name || "Khách lẻ",
    order.order_type === "wholesale" ? "Bán sỉ" : "Bán lẻ",
    formatter.format(new Date(order.created_at)),
  ].join(" · ");

  function closeEditor() {
    note.textContent = order.notes || "Chưa có ghi chú";
    note.classList.toggle("text-muted", !order.notes);
    edit.textContent = order.notes ? "Sửa ghi chú" : "Thêm ghi chú";
    form.hidden = true;
    note.hidden = edit.hidden = false;
  }

  closeEditor();
  edit.addEventListener("click", () => {
    field.value = order.notes || "";
    error.textContent = "";
    note.hidden = edit.hidden = true;
    form.hidden = false;
    field.focus();
  });
  cancel.addEventListener("click", () => {
    closeEditor();
    edit.focus();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (field.value.trim().length > 4000) {
      error.textContent = "Ghi chú tối đa 4.000 ký tự.";
      return;
    }
    save.disabled = cancel.disabled = field.disabled = true;
    error.textContent = "";
    try {
      const result = await api.put("/api/orders/notes", {
        id: order.id, notes: field.value.trim(), previous_notes: order.notes,
      });
      order.notes = result.notes;
      closeEditor();
      edit.focus();
      status.textContent = `Đã lưu ghi chú hóa đơn ${order.order_number}.`;
    } catch (err) {
      error.textContent = err.message;
    } finally {
      save.disabled = cancel.disabled = field.disabled = false;
    }
  });
  return row;
}

async function load(targetPage) {
  const requestId = ++latestLoad;
  const params = new URLSearchParams(activeFilters);
  params.set("page", targetPage);
  pagination.hidden = true;
  list.replaceChildren();
  status.textContent = "Đang tải…";
  try {
    const { items, has_more } = await api.get("/api/orders/notes?" + params);
    if (requestId !== latestLoad) return;
    page = targetPage;
    list.replaceChildren(...items.map(renderNote));
    status.textContent = items.length ? "" : "Không tìm thấy hóa đơn phù hợp.";
    document.getElementById("page-number").textContent = `Trang ${page}`;
    prev.disabled = page === 1;
    next.disabled = !has_more;
    pagination.hidden = page === 1 && !has_more;
  } catch (err) {
    if (requestId === latestLoad) status.textContent = err.message;
  }
}

requireLogin();
if (getToken()) {
  initSidebar();
  filters.addEventListener("submit", event => {
    event.preventDefault();
    activeFilters = new URLSearchParams(new FormData(filters));
    load(1);
  });
  prev.addEventListener("click", () => load(page - 1));
  next.addEventListener("click", () => load(page + 1));
  load(1);
}
