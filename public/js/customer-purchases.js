import { api } from "./api.js";
import { getToken, requireLogin } from "./auth.js";
import { isValidInvoiceDate } from "./invoice-date.js";
import { initSidebar } from "./sidebar.js?v=20261217a";

const byId = id => document.getElementById(id);
const filters = byId("filters");
const mode = byId("mode");
const day = byId("day");
const month = byId("month");
const purchases = byId("purchases");
const status = byId("status");
const pageInfo = byId("page-info");
const previous = byId("previous");
const next = byId("next");
const timeZone = "Asia/Ho_Chi_Minh";
const amount = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const number = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 3 });
const date = new Intl.DateTimeFormat("vi-VN", { timeZone, dateStyle: "short" });
const pageSize = 25;
let activeRange;
let currentOffset = 0;
let requestId = 0;

function selectedRange() {
  if (mode.value === "day") {
    return isValidInvoiceDate(day.value) ? { from: day.value, to: day.value } : null;
  }
  const from = month.value + "-01";
  if (!isValidInvoiceDate(from)) return null;
  const lastDay = new Date(from + "T00:00:00Z");
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  return { from, to: lastDay.toISOString().slice(0, 10) };
}

function purityLabel(purity) {
  return purity == null ? "Chưa xác định" : number.format(purity) + "%";
}

function updateSummary(summary) {
  byId("receipt-count").textContent = summary ? number.format(summary.receipt_count) : "—";
  byId("item-count").textContent = summary ? number.format(summary.item_count) : "—";
  byId("weight-total").textContent = summary ? number.format(summary.weight) + " chỉ" : "—";
  byId("amount-total").textContent = summary ? amount.format(summary.total_amount) : "—";

  const purityRows = byId("gold-purity-rows");
  purityRows.replaceChildren();
  for (const group of summary?.weight_by_gold_purity ?? []) {
    const row = purityRows.insertRow();
    addCell(row, purityLabel(group.gold_purity));
    addCell(row, number.format(group.weight) + " chỉ", true);
  }
  byId("gold-purity-total").textContent = byId("weight-total").textContent;
}

function addCell(row, value, numeric = false) {
  const cell = row.insertCell();
  cell.textContent = value;
  if (numeric) cell.className = "text-end text-nowrap";
  return cell;
}

function renderReceipt(receipt) {
  const items = receipt.items.length ? receipt.items : [null];
  items.forEach((item, index) => {
    const row = purchases.insertRow();
    if (index === 0) {
      const receivedAt = new Date(receipt.created_at);
      const dateCell = addCell(row, Number.isNaN(receivedAt.getTime()) ? "—" : date.format(receivedAt));
      const orderCell = addCell(row, "");
      const customerCell = addCell(row, receipt.customer_name || "Khách lẻ");
      const link = document.createElement("a");
      link.href = "/orders-list.html?" + new URLSearchParams({ open: receipt.id });
      link.textContent = receipt.order_number || "Xem đơn";
      orderCell.append(link);
      for (const cell of [dateCell, orderCell, customerCell]) cell.rowSpan = items.length;
    }
    addCell(row, item?.name ?? "Không có chi tiết hàng");
    addCell(row, item ? purityLabel(item.gold_purity) : "—");
    addCell(row, item ? number.format(item.weight) : "—", true);
    addCell(row, item ? amount.format(item.unit_price) : "—", true);
    addCell(row, amount.format(item?.amount ?? receipt.total_amount), true);
  });
}

async function loadPage(offset = 0) {
  const id = ++requestId;
  previous.disabled = true;
  next.disabled = true;
  purchases.replaceChildren();
  updateSummary(null);
  pageInfo.textContent = "";
  status.textContent = "Đang tải thống kê…";
  try {
    const params = new URLSearchParams({ ...activeRange, limit: pageSize, offset });
    const data = await api.get("/api/reports/customer-purchases?" + params);
    if (id !== requestId || !data) return;
    const { receipts, summary, pagination } = data;
    if (offset > 0 && !receipts.length) {
      await loadPage();
      return;
    }
    currentOffset = offset;
    updateSummary(summary);
    receipts.forEach(renderReceipt);
    status.textContent = receipts.length ? "" : "Không có hàng đã thu trong khoảng thời gian này.";
    pageInfo.textContent = receipts.length
      ? `${offset + 1}–${offset + receipts.length} / ${pagination.total} đơn`
      : "";
    previous.disabled = offset === 0;
    next.disabled = !pagination.has_more;
  } catch (error) {
    if (id === requestId) status.textContent = error.message || "Không tải được thống kê.";
  }
}

function applyFilters() {
  const range = selectedRange();
  if (!range) {
    (mode.value === "day" ? day : month).focus();
    return;
  }
  activeRange = range;
  void loadPage();
}

requireLogin();
if (getToken()) {
  initSidebar();
  day.value = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
  month.value = day.value.slice(0, 7);
  mode.addEventListener("change", () => {
    const byMonth = mode.value === "month";
    byId("day-field").hidden = day.disabled = byMonth;
    byId("month-field").hidden = month.disabled = !byMonth;
  });
  filters.addEventListener("submit", event => {
    event.preventDefault();
    applyFilters();
  });
  previous.addEventListener("click", () => void loadPage(Math.max(0, currentOffset - pageSize)));
  next.addEventListener("click", () => void loadPage(currentOffset + pageSize));
  applyFilters();
}
