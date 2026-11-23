// Shared preview/server calculation. Weights are TOTAL per line, in chỉ (100 ly).
export function calculateGoldSale(input) {
  const fail = message => { throw new Error(message); };
  const number = (v, label, max = 1e12) => {
    const n = Number(v ?? 0);
    if (!Number.isFinite(n) || n < 0 || n > max) fail(`${label} không hợp lệ`);
    return n;
  };
  if (!['retail', 'processing'].includes(input.kind)) fail('Chọn bán lẻ hoặc gia công');
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) fail('Cần từ 1 đến 100 mặt hàng');
  const items = input.items.map((row, index) => {
    const name = String(row.name || '').trim().slice(0, 250);
    if (!name) fail(`Dòng ${index + 1}: thiếu tên hàng`);
    const quantity = number(row.quantity, 'Số món', 100000);
    if (!Number.isInteger(quantity) || quantity < 1) fail('Số món phải là số nguyên dương');
    const gross = number(row.gross, 'Trọng lượng tổng', 100000);
    const stone = number(row.stone, 'Trọng lượng hột', 100000);
    if (stone > gross) fail('Trọng lượng hột không được lớn hơn tổng');
    const weight = Math.round((gross - stone) * 1e6) / 1e6;
    let goldPrice = number(row.goldPrice, 'Giá vàng');
    let fee = number(row.fee, 'Tiền công mỗi món');
    const discount = Math.round(number(row.discount, 'Giảm giá'));
    let total;
    if (row.mode === 'reverse') {
      total = Math.round(number(row.total, 'Thành tiền'));
      if (input.kind === 'processing') fee = (total + discount) / quantity;
      else {
        if (!weight) fail('Tính ngược bán lẻ cần trọng lượng vàng > 0');
        goldPrice = (total + discount - fee * quantity) / weight;
        if (goldPrice < 0) fail('Thành tiền nhỏ hơn tiền công sau giảm giá');
      }
    } else if (!row.mode || row.mode === 'forward') {
      total = Math.round((input.kind === 'retail' ? weight * goldPrice : 0) + quantity * fee - discount);
    } else fail('Cách tính không hợp lệ');
    if (total <= 0 || !Number.isSafeInteger(total) || total > 1e12) fail('Thành tiền phải lớn hơn 0 và không quá 1.000 tỷ');
    const unit = input.kind === 'retail' && weight > 0 ? 'chỉ' : 'món';
    const invoiceQuantity = unit === 'chỉ' ? weight : quantity;
    const price = Math.round(total / invoiceQuantity * 1000) / 1000;
    if (Math.abs(price * invoiceQuantity - total) > 1) fail('Làm tròn đơn giá lệch quá 1 đồng; hãy chia nhỏ dòng hàng');
    return { name, quantity, gross, stone, weight, goldPrice, fee, discount, total,
      mode: row.mode || 'forward', goldAge: String(row.goldAge || '').slice(0, 30), unit, invoiceQuantity, price };
  });
  const total = items.reduce((sum, item) => sum + item.total, 0);
  if (!Number.isSafeInteger(total) || total > 1e12) fail('Tổng hóa đơn quá lớn');
  return { kind: input.kind, items, total };
}
