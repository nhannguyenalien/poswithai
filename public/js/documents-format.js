// Nhãn hiển thị + định dạng dùng chung cho trang Kho văn bản và cổng khách gửi file.
export const CATEGORY_LABELS = {
  invoice: "Hoá đơn",
  contract: "Hợp đồng",
  id_document: "Giấy tờ định danh / pháp lý",
  quotation: "Báo giá",
  receipt: "Phiếu thu / chi",
  form: "Phiếu / biểu mẫu",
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

/** Trạng thái hiển thị của một phiếu gia công (nhân viên). Trả về [chữ, màu badge, cần xử lý?]. */
export function formState(f) {
  if (f.status === "signed") return ["Hoàn tất", "green", false];
  if (f.status === "sent") {
    if (f.signed_status === "pending") return [f.signature_detected ? "Khách đã gửi bản ký số — chờ duyệt" : "Khách đã gửi bản ký — chờ duyệt (chưa thấy chữ ký số)", "orange", true];
    if (f.signed_status === "rejected") return ["Đã từ chối bản ký — chờ khách ký lại", "red", false];
    return ["Đã gửi — chờ khách ký", "blue", false];
  }
  return f.document_id ? ["Đã có PDF — chưa gửi khách", "azure", false] : ["Nháp — chưa tạo PDF", "secondary", false];
}
