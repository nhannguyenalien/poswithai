// Lọc và đếm tem cho trang In tem. Không đụng tới giao diện nên kiểm thử được.
export const searchKey = text => String(text ?? "").toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();

const codeKey = text => String(text ?? "").trim().toLowerCase();

/** Đầu cửa sổ "N ngày gần đây": 0 giờ (giờ máy) của ngày thứ N tính cả hôm nay. */
export function windowStart(days, now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  return start.getTime();
}

export function recentQty(item, days, now) {
  if (!days) return 0;
  const from = windowStart(days, now);
  return (item.ins || []).reduce((sum, i) => (Date.parse(i.at) >= from ? sum + Number(i.qty || 0) : sum), 0);
}

const isRecent = (item, days, now) => recentQty(item, days, now) > 0 || Date.parse(item.created_at) >= windowStart(days, now);

/** Lần cuối mặt hàng được tạo hoặc nhập kho: hàng mới làm nằm trên cùng. */
export const activityAt = item => Math.max(Date.parse(item.created_at) || 0, ...(item.ins || []).map(i => Date.parse(i.at) || 0));

/** "SB14735*3, N0020" → [{ code, qty }]. qty = null khi không ghi số. */
export function parseCodes(text) {
  return String(text || "").split(/[\s,;]+/).filter(Boolean).map(token => {
    const match = token.match(/^(.+?)\*(\d+)$/);
    return match ? { code: match[1], qty: Number(match[2]) } : { code: token, qty: null };
  });
}

/** Mặt hàng đúng y mã (SKU hoặc mã vạch). */
export function findByCode(items, code) {
  const key = codeKey(code);
  return items.find(i => codeKey(i.sku) === key) || items.find(i => codeKey(i.barcode) === key) || null;
}

/** Khớp khi mọi từ gõ vào đều có trong tên / mã; hoặc khi dán một dãy mã thì hiện đúng các mã đó. */
export function filterItems(items, { search = "", days = 0, type = "", category = "", brand = "", inStock = false } = {}, now) {
  const words = searchKey(search).split(" ").filter(Boolean);
  const codes = parseCodes(search);
  const listed = codes.length > 1 || codes[0]?.qty != null ? codes.map(c => findByCode(items, c.code)) : [];
  const exact = listed.length && listed.every(Boolean) ? new Set(listed) : null;
  return items.filter(item => {
    if (exact) { if (!exact.has(item)) return false; }
    else if (words.length) {
      const text = searchKey(`${item.sku} ${item.barcode || ""} ${item.product_name}`);
      if (!words.every(w => text.includes(w))) return false;
    }
    if (type && item.product_type !== type) return false;
    if (category && item.category_name !== category) return false;
    if (brand && item.brand_name !== brand) return false;
    if (inStock && !(item.stock > 0)) return false;
    return !days || isRecent(item, days, now);
  }).sort((a, b) => activityAt(b) - activityAt(a) || String(a.sku).localeCompare(String(b.sku)));
}

/** Số tem điền sẵn khi chọn một mặt hàng. mode: auto | one | stock. */
export function defaultQty(item, mode, days, now) {
  if (mode === "stock") return Math.max(1, item.stock);
  if (mode === "auto") return recentQty(item, days, now) || 1;
  return 1;
}
