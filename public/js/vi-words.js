// Đọc số thành chữ tiếng Việt cho phiếu: "Năm trăm mười nghìn đồng y", "Ba chỉ y".
const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const SCALES = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];

function threeDigits(n, hasHigherGroup) {
  const hundreds = Math.floor(n / 100), tens = Math.floor((n % 100) / 10), ones = n % 10;
  let out = "";
  if (hundreds > 0 || hasHigherGroup) out += `${DIGITS[hundreds]} trăm `;
  if (tens === 0) { if ((hundreds > 0 || hasHigherGroup) && ones > 0) out += "lẻ "; }
  else if (tens === 1) out += "mười ";
  else out += `${DIGITS[tens]} mươi `;
  if (ones === 1 && tens >= 2) out += "mốt";
  else if (ones === 5 && tens >= 1) out += "lăm";
  else if (ones > 0) out += DIGITS[ones];
  return out.trim();
}

/** Số nguyên không âm → chữ thường ("một trăm hai mươi"). */
export function numberWords(value) {
  let n = Math.round(Math.abs(Number(value) || 0));
  if (n === 0) return "không";
  const groups = [];
  while (n > 0) { groups.unshift(n % 1000); n = Math.floor(n / 1000); }
  const parts = [];
  groups.forEach((g, i) => {
    if (g === 0) return;
    const scale = SCALES[groups.length - 1 - i];
    parts.push(threeDigits(g, i > 0) + (scale ? ` ${scale}` : ""));
  });
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

const capitalize = s => s.charAt(0).toUpperCase() + s.slice(1);

/** 510000 → "Năm trăm mười nghìn đồng y" (đúng cách viết trên phiếu của cửa hàng). */
export function moneyWords(value) {
  return `${capitalize(numberWords(value))} đồng y`;
}

/** Trọng lượng vàng (chỉ) → chữ; 1 chỉ = 10 phân, 1 phân = 10 ly. 2.15 → "Hai chỉ một phân năm ly y". */
export function goldWeightWords(chi) {
  const total = Math.round(Math.abs(Number(chi) || 0) * 100);         // đơn vị: ly
  const whole = Math.floor(total / 100), phan = Math.floor((total % 100) / 10), ly = total % 10;
  const parts = [`${numberWords(whole)} chỉ`];
  if (phan) parts.push(`${DIGITS[phan]} phân`);
  if (ly) parts.push(`${DIGITS[ly]} ly`);
  if (whole === 0 && (phan || ly)) parts.shift();
  return `${capitalize(parts.join(" "))} y`;
}
