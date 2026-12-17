// Hoá đơn nháp "chỉ lưu công nợ": thay vì tạo đơn nháp (orders + order_items + payments),
// ghi 1 dòng vào sổ nợ khách (customer_debt_adjustments) nếu bản nháp còn nợ hoặc có ghi chú.
// Công nợ của khách là tổng (đơn + điều chỉnh), nên dòng điều chỉnh này cộng đúng bằng
// khoản nợ mà đơn nháp cũ sẽ đóng góp (total − đã thu, và nợ vàng 99).
// Dù không lưu gì, vẫn trả về "print_snapshot" có đúng dạng của GET /api/orders/:id để trang
// in A4 in được 1 bản từ dữ liệu vừa nhập.

// Cột customer_debt_adjustments.money_amount là INTEGER (32 bit).
export const MAX_DEBT_NOTE_MONEY = 2147483647;
const MAX_NOTE_LENGTH = 500;
const GOLD_DUST = 0.0005;

function formatDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "";
}

const vnd = amount => `${Math.abs(Math.round(Number(amount) || 0)).toLocaleString("vi-VN")} đ`;
const gold99 = amount => `${String(Number(Math.abs(Number(amount) || 0).toFixed(3))).replace(".", ",")} chỉ vàng 99`;
const shopOwes = (value, text) => (value < 0 ? `${text} (tiệm nợ khách)` : text);

// Ghi chú cơ bản: ngày — đã lấy — đã trả — còn nợ, để sau này biết khoản nợ đến từ đâu
// (bản nháp không còn được lưu lại).
export function buildDraftDebtNote({
  date, subtotal = 0, discount = 0, goldSold99 = 0, goldBought99 = 0, goldMoneyValue = 0,
  goldToMoney99 = 0, tradeInTotal = 0, paid = 0, moneyDebt = 0, goldDebt99 = 0, notes = null,
} = {}) {
  const taken = [];
  const goodsMoney = subtotal - discount;
  if (goodsMoney !== 0) taken.push(`${goodsMoney < 0 ? "-" : ""}${vnd(goodsMoney)}`);
  if (goldSold99 > 0) taken.push(gold99(goldSold99));

  const paidParts = [];
  if (paid !== 0) paidParts.push(vnd(paid));
  if (goldBought99 > 0) paidParts.push(`${gold99(goldBought99)} (khách trả vàng)`);
  if (tradeInTotal > 0) paidParts.push(`hàng cũ ${vnd(tradeInTotal)}`);

  const owed = [];
  if (moneyDebt !== 0) owed.push(shopOwes(moneyDebt, vnd(moneyDebt)));
  if (Math.abs(goldDebt99) > GOLD_DUST) owed.push(shopOwes(goldDebt99, gold99(goldDebt99)));

  const segments = [
    formatDate(date) || "Hóa đơn nháp",
    `Đã lấy: ${taken.length ? taken.join(" + ") : "0 đ"}`,
  ];
  if (goldToMoney99 !== 0) segments.push(`Quy vàng ra tiền: ${gold99(goldToMoney99)} = ${vnd(goldMoneyValue)}`);
  segments.push(`Đã trả: ${paidParts.length ? paidParts.join(" + ") : "0 đ"}`);
  segments.push(`Còn nợ: ${owed.length ? owed.join(" + ") : "0 đ"}`);
  const extra = typeof notes === "string" ? notes.trim() : "";
  if (extra) segments.push(`Ghi chú: ${extra}`);
  const note = segments.join(" · ");
  return note.length > MAX_NOTE_LENGTH ? `${note.slice(0, MAX_NOTE_LENGTH - 1)}…` : note;
}

// Quyết định cách lưu bản nháp. `settled` là kết quả isOrderSettled của toa.
export function planDraftDebt({ total, paid = 0, goldDebt99 = 0, settled }) {
  if (settled) return { action: "skip", moneyDebt: 0, goldDebt99: 0 };
  const moneyDebt = total - paid;
  if (!Number.isSafeInteger(moneyDebt) || Math.abs(moneyDebt) > MAX_DEBT_NOTE_MONEY) {
    return { action: "reject", moneyDebt, goldDebt99, code: "DEBT_TOO_LARGE" };
  }
  return { action: "save", moneyDebt, goldDebt99 };
}

// Dữ liệu để trang in A4 in 1 bản từ bản nháp chưa lưu: cùng dạng với GET /api/orders/:id
// ({ order, items, payments, paid_amount, remaining }). Không ghi gì vào CSDL.
export function buildDraftPrintSnapshot({
  id, orderNumber, customer = {}, items = [], variants = new Map(), createdAt, orderType = "wholesale",
  subtotal = 0, discount = 0, total = 0, tradeInTotal = 0, tradeInDetails = null,
  goldPrice99 = 0, goldSold99 = 0, goldBought99 = 0, goldToMoney99 = 0, goldDebt99 = 0,
  makingFeeTotal = 0, notes = null, oldMoneyDebt = 0, oldGoldDebt99 = 0, payment = null,
}) {
  const orderItems = items.map(item => {
    const variant = variants.get(item.product_variant_id) || {};
    const lineTotal = item.unit_price * item.quantity - (item.discount || 0);
    return {
      id: crypto.randomUUID(), order_id: id,
      product_variant_id: item.product_variant_id || null, item_name: item.item_name || null,
      quantity: item.quantity, unit_price: item.unit_price, discount: item.discount || 0, total: lineTotal,
      metal_details: item.metal_details ? JSON.stringify(item.metal_details) : null,
      sku: variant.sku ?? null,
      product_name: variant.name || item.item_name || "Hàng tuỳ ý",
    };
  });
  const payments = payment && payment.amount !== 0 ? [{
    id: crypto.randomUUID(), order_id: id, method: payment.method, amount: payment.amount,
    status: "completed", payment_date: createdAt, reference_no: payment.reference || null, created_at: createdAt,
  }] : [];
  const paidAmount = payments.reduce((sum, p) => sum + p.amount, 0);
  return {
    order: {
      id, customer_id: customer.id || null, order_number: orderNumber, status: "pending",
      order_type: orderType, is_quick: true, subtotal, discount, total,
      trade_in_total: tradeInTotal, trade_in_details: tradeInDetails ? JSON.stringify(tradeInDetails) : null,
      gold_price_99: goldPrice99, gold_sold_99: goldSold99, gold_bought_99: goldBought99,
      gold_to_money_99: goldToMoney99, gold_debt_99: goldDebt99, making_fee_total: makingFeeTotal,
      notes: notes || null, old_money_debt: oldMoneyDebt, old_gold_debt_99: oldGoldDebt99,
      created_at: createdAt, updated_at: createdAt,
      customer_name: customer.name ?? null, customer_phone: customer.phone ?? null,
      customer_address: customer.address ?? null, customer_id_card: customer.id_card ?? null,
      customer_dob: customer.dob ?? null, customer_id_issue_date: customer.id_issue_date ?? null,
      customer_bank_name: customer.bank_name ?? null, customer_bank_account: customer.bank_account ?? null,
      support_chat_url: customer.support_chat_url ?? null, support_chat_session: customer.support_chat_session ?? null,
    },
    items: orderItems, payments, paid_amount: paidAmount, remaining: total - paidAmount,
  };
}
