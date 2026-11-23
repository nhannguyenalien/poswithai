// Nhãn hiển thị + định dạng dùng chung cho trang Kho văn bản và cổng khách gửi file.
export const CATEGORY_LABELS = {
  invoice: "Hoá đơn",
  contract: "Hợp đồng",
  id_document: "Giấy tờ định danh / pháp lý",
  quotation: "Báo giá",
  receipt: "Phiếu thu / chi",
  other: "Khác",
};

export const REF_TYPE_LABELS = {
  order: "Đơn hàng",
  gold_invoice: "Hoá đơn vàng",
  gold_order: "Đơn gia công",
  legacy_invoice: "Chứng từ POS cũ",
  contract: "Hợp đồng",
  other: "Khác",
};

export const STATUS_LABELS = { approved: "Đã duyệt", pending: "Chờ duyệt", rejected: "Từ chối" };

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
