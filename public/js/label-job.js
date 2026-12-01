// Một "lệnh in tem": mặt hàng nào, mỗi mặt hàng mấy tem. Dùng chung cho trang chọn và trang in.
export const MAX_COPIES = 500;      // mỗi mặt hàng
export const MAX_LABELS = 2000;     // mỗi lần in, quá nữa trình duyệt đứng máy

const copiesOf = value => Math.min(MAX_COPIES, Math.max(0, Math.floor(Number(value)) || 0));

// Danh sách nằm sau dấu # nên không bị giới hạn độ dài địa chỉ và không gửi lên máy chủ.
export function labelJobUrl(items) {
  const list = items.filter(i => copiesOf(i.qty)).map(i => `${i.id}:${copiesOf(i.qty)}`);
  return `/print/label.html#items=${list.join(",")}`;
}

// Link cũ (?variant_ids=a,b&copies=2) vẫn dùng được.
export function parseLabelJob(search, hash) {
  const listed = new URLSearchParams(String(hash || "").replace(/^#/, "")).get("items");
  if (listed !== null) {
    return listed.split(",").map(part => {
      const [id, qty] = part.split(":");
      return { id, qty: copiesOf(qty) };
    }).filter(i => i.id && i.qty);
  }
  const params = new URLSearchParams(search);
  const qty = copiesOf(params.get("copies") || 1) || 1;
  return (params.get("variant_ids") || "").split(",").filter(Boolean).map(id => ({ id, qty }));
}
