// Chuẩn hoá và tìm kiếm khách hàng.

/** Tên lưu gọn: bỏ khoảng trắng đầu/cuối, gộp khoảng trắng liền nhau. */
export const cleanName = name => String(name ?? "").normalize("NFC").replace(/\s+/g, " ").trim();

/** Chỉ còn chữ số, đầu 84 đổi về 0. */
export const phoneDigits = phone => String(phone ?? "").replace(/\D/g, "").replace(/^84(?=\d{9}$)/, "0");

// Bỏ dấu tiếng Việt, mọi dấu câu thành khoảng trắng: "Thủy ( Tân Tiến )" → "thuy tan tien".
// "đ" không tách dấu qua NFD (là 1 ký tự riêng) nên phải thay tay.
export const searchKey = text => String(text ?? "").toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const accented = text => cleanName(text).toLowerCase();

/** Hạng khớp tên (nhỏ hơn = đúng hơn). */
function nameRank(key, query, tokens) {
  if (key === query) return 0;
  const padded = ` ${key} `;
  if (padded.includes(` ${query} `)) return 1;                     // đúng cụm, trọn từ
  if (tokens.every(t => padded.includes(` ${t} `))) return 2;      // đủ các từ, khác thứ tự
  if (tokens.every(t => padded.includes(` ${t}`))) return 3;       // gõ tắt đầu từ
  return 4;                                                        // khớp giữa từ
}

/**
 * Lọc + xếp hạng. Khớp khi MỌI từ gõ vào đều có trong tên (hoặc là một đoạn số điện thoại),
 * không phân biệt dấu, khoảng trắng thừa, dấu ngoặc hay thứ tự từ.
 * Cùng hạng: đúng dấu trước, khách có giao dịch trước; còn lại giữ thứ tự đầu vào (mới nhất trước).
 */
export function searchCustomers(rows, search) {
  const raw = String(search ?? "").trim();
  if (!raw) return rows;
  const isPhone = /^[\d\s.+()-]+$/.test(raw) && raw.replace(/\D/g, "").length >= 3;
  const wanted = phoneDigits(raw);
  const query = searchKey(raw);
  const tokens = query.split(" ").filter(Boolean);
  const typed = accented(raw);
  const scored = [];
  for (const row of rows) {
    const phone = phoneDigits(row.phone);
    let rank = null;
    if (isPhone && phone.includes(wanted)) rank = -1;
    else if (tokens.length) {
      const key = searchKey(row.name);
      const matched = tokens.every(t => key.includes(t) || (/^\d{3,}$/.test(t) && phone.includes(t)));
      if (matched) rank = nameRank(key, query, tokens);
    }
    if (rank === null) continue;
    scored.push({ row, rank, accent: accented(row.name).includes(typed) ? 0 : 1, activity: Number(row.activity || 0) });
  }
  return scored.sort((a, b) => a.rank - b.rank || a.accent - b.accent || b.activity - a.activity).map(s => s.row);
}

/** Gắn số khách cùng tên (bỏ qua dấu cách thừa, hoa/thường) để giao diện cảnh báo trùng. */
export function withNameCounts(rows) {
  const counts = new Map();
  for (const row of rows) counts.set(accented(row.name), (counts.get(accented(row.name)) || 0) + 1);
  return rows.map(row => ({ ...row, same_name_count: counts.get(accented(row.name)) }));
}
