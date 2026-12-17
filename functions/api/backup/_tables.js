// Danh sách bảng được sao lưu/khôi phục — dùng chung cho export.js và import.js.
// Thứ tự trong mảng CHÍNH LÀ thứ tự insert lúc khôi phục — phải xếp bảng cha trước bảng
// con (đúng thứ tự khoá ngoại) để không bị lỗi FK khi restore vào CSDL trống.
//
// KHÔNG sao lưu (cố ý loại trừ):
//   - tenants, users        — thông tin đăng nhập/tài khoản, không nên ghi đè qua backup
//   - api_tokens/api_rate_limits/mobile_refresh_tokens — thông tin xác thực và phiên,
//     quản lý riêng, không ghi đè bằng khôi phục dữ liệu nghiệp vụ.
//   - activity_logs         — nhật ký thao tác, không phải dữ liệu nghiệp vụ cần khôi phục
//
// "tenantFilter: true" — bảng có sẵn cột tenant_id, lọc/khôi phục trực tiếp theo tenant.
// "parentTable/parentKey" — bảng con không có tenant_id, lọc gián tiếp qua bảng cha đã
// export (chỉ lấy các dòng có khoá ngoại trỏ tới 1 dòng đã thuộc về tenant này).
export const BACKUP_TABLES = [
  { name: "legacy_invoices", tenantFilter: true, pk: "id" },
  { name: "legacy_products", tenantFilter: true, pk: "id" },
  { name: "channels",                  tenantFilter: true, pk: "id" },
  { name: "categories",                tenantFilter: true, pk: "id", selfParentCol: "parent_id" },
  { name: "brands",                    tenantFilter: true, pk: "id" },
  { name: "gold_types",                tenantFilter: true, pk: "id" },
  { name: "products",                  tenantFilter: true, pk: "id" },
  { name: "product_variants",          tenantFilter: true, pk: "id" },
  { name: "gold_product_details",      parentTable: "product_variants", parentKey: "product_variant_id", pk: "id" },
  { name: "silver_product_details",    parentTable: "product_variants", parentKey: "product_variant_id", pk: "id" },
  { name: "customers",                 tenantFilter: true, pk: "id" },
  { name: "customer_addresses",        parentTable: "customers", parentKey: "customer_id", pk: "id" },
  { name: "gold_price_history",        tenantFilter: true, pk: "id" },
  { name: "roles",                     tenantFilter: true, pk: "id" },
  { name: "settings",                  tenantFilter: true, pk: "id" },
  { name: "item_presets",              tenantFilter: true, pk: "id" },
  { name: "orders",                    tenantFilter: true, pk: "id" },
  { name: "order_items",               parentTable: "orders", parentKey: "order_id", pk: "id" },
  { name: "pos_retail_einvoices",       parentTable: "orders", parentKey: "order_id", pk: "order_id", optional: true, keepExisting: true },
  { name: "payments",                  tenantFilter: true, pk: "id" },
  { name: "inventory_transactions",    tenantFilter: true, pk: "id" },
  { name: "stock_snapshots",           tenantFilter: true, pk: "product_variant_id" },
  { name: "stock_adjustments",         tenantFilter: true, pk: "id" },
  { name: "customer_debt_adjustments", tenantFilter: true, pk: "id" },
  { name: "product_images", tenantFilter: true, pk: "id" },
  { name: "suppliers", tenantFilter: true, pk: "id" },
  { name: "purchase_receipts", tenantFilter: true, pk: "id" },
  { name: "purchase_receipt_items", tenantFilter: true, pk: "id" },
  { name: "gold_orders", tenantFilter: true, pk: "id" },
  { name: "gold_order_items", parentTable: "gold_orders", parentKey: "order_id", pk: "id" },
  { name: "gold_sales_documents",      tenantFilter: true, pk: "id" },
  { name: "gold_invoices",             tenantFilter: true, pk: "id" },
  { name: "gold_invoice_items",        parentTable: "gold_invoices", parentKey: "invoice_id", pk: "id" },
  { name: "gold_invoice_returns",      parentTable: "gold_invoices", parentKey: "invoice_id", pk: "id" },
  // Kho văn bản: chỉ metadata (file nằm ở bucket riêng, cần sao lưu bucket song song).
  { name: "doc_templates", tenantFilter: true, pk: "id" },
  { name: "doc_dossiers", tenantFilter: true, pk: "id" },
  { name: "doc_shop_links", tenantFilter: true, pk: "id" },
  { name: "doc_submissions", tenantFilter: true, pk: "id" },
  { name: "documents", tenantFilter: true, pk: "id" },
  { name: "doc_request_links", tenantFilter: true, pk: "id" },
  { name: "document_events", tenantFilter: true, pk: "id" },
  { name: "doc_forms", tenantFilter: true, pk: "id" },
  { name: "doc_form_counters", tenantFilter: true, pk: "id" },
  // optional: bảng thêm sau — file backup tạo trước đó không có vẫn khôi phục được.
  // Ảnh nằm ở bucket văn bản (tiền tố notices/), cần sao lưu bucket song song.
  { name: "store_notices", tenantFilter: true, pk: "id", optional: true },
];

export const BACKUP_VERSION = 2;
