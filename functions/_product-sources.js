// Nối sản phẩm với chứng từ gốc: hồ sơ trong Kho văn bản có trường "Mã sản phẩm…" ghi mã của nó.

const plain = text => String(text ?? "").toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();

/** Chỉ trường dành cho mã hàng mới được tính, để mã toàn số không khớp nhầm số tiền, số hoá đơn. */
export const isCodeField = field => /\bma (san pham|hang|sp)\b/.test(plain(field?.label));

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Mã đứng riêng (không phải một đoạn của mã khác); chấp nhận kèm số lượng "SB14735×15". */
export function listsCode(text, code) {
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}_-])${escapeRegExp(code)}(?=([x×*]\\d+)?($|[^\\p{L}\\p{N}_-]))`, "iu");
  return pattern.test(String(text ?? ""));
}

export const dossierLists = (fields, codes) =>
  (fields || []).some(f => isCodeField(f) && codes.some(code => listsCode(f.value, code)));

const MAX_NOTE = 2000;   // trường "note" của hồ sơ bị cắt ở độ dài này

/** Ghi thêm mã vào trường mã sản phẩm; đầy thì mở trường mới. Mã đã có thì bỏ qua. */
export function appendCodes(fields, codes) {
  const next = (fields || []).map(f => ({ ...f }));
  const added = [...new Set(codes)].filter(code => !dossierLists(next, [code]));
  let target = next.findLast(isCodeField);
  for (const code of added) {
    const joined = target?.value ? `${target.value}, ${code}` : code;
    if (!target || joined.length > MAX_NOTE) {
      const taken = new Set(next.map(f => plain(f.label)));
      let label = "Mã sản phẩm";
      for (let n = 2; taken.has(plain(label)); n++) label = `Mã sản phẩm ${n}`;
      target = { label, type: "note", value: code };
      next.push(target);
    } else {
      target.value = joined;
      target.type = "note";   // kiểu chữ ngắn sẽ bị cắt còn 300 ký tự khi sửa hồ sơ
    }
  }
  return { fields: next, added };
}
