import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { FORM_TYPES, peekFormNumber, validationError } from "../../_documents.js";

const vnToday = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);

// Gợi ý nội dung phiếu từ đơn gia công + khách hàng + cài đặt cửa hàng, để nhân viên chỉ việc kiểm tra và lưu.
export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "documents.read");
  if (allowed instanceof Response) return allowed;
  const url = new URL(context.request.url);
  const dossierId = url.searchParams.get("dossier_id") || "";
  const formType = url.searchParams.get("form_type") || "";
  if (!FORM_TYPES[formType]) return validationError("form_type", "Loại phiếu không hợp lệ");

  const sql = getDb(context.env);
  const { tenantId } = auth;
  const dossiers = await sql`
    SELECT h.id, h.ref_type, h.ref_id, h.customer_id, c.name AS customer_name, c.address AS customer_address
    FROM doc_dossiers h LEFT JOIN customers c ON c.id = h.customer_id
    WHERE h.id = ${dossierId} AND h.tenant_id = ${tenantId}
  `;
  if (!dossiers.length) return errorJson("Không tìm thấy hồ sơ", 404, "DOSSIER_NOT_FOUND");
  const dossier = dossiers[0];

  const settings = Object.fromEntries((await sql`
    SELECT key, value FROM settings WHERE tenant_id = ${tenantId} AND key IN ('shop_name', 'shop_address', 'tax_code')
  `).map(r => [r.key, r.value]));
  const issuer = { name: settings.shop_name || "", address: settings.shop_address || "", tax_code: settings.tax_code || "" };
  const party = { name: dossier.customer_name || "", address: dossier.customer_address || "" };

  // Dòng hàng + thông tin đơn: lấy từ đơn gia công nếu hồ sơ gắn với đơn gia công.
  let order = null;
  let lines = [];
  if (dossier.ref_type === "gold_order" && dossier.ref_id) {
    const orders = await sql`
      SELECT id, order_number, order_date, customer_name, customer_address FROM gold_orders
      WHERE id = ${dossier.ref_id} AND tenant_id = ${tenantId}
    `;
    if (orders.length) {
      order = { number: orders[0].order_number, date: orders[0].order_date };
      if (!party.name) party.name = orders[0].customer_name || "";
      if (!party.address) party.address = orders[0].customer_address || "";
      const items = await sql`
        SELECT product_name, quantity, gold_purity, weight, making_fee FROM gold_order_items
        WHERE order_id = ${dossier.ref_id} ORDER BY sort_order, created_at
      `;
      lines = items.map(i => {
        const qty = Number(i.quantity) || 1;
        const fee = Number(i.making_fee) || 0;
        return {
          name: i.product_name, purity: String(Number(i.gold_purity) || ""), unit: "Chỉ", qty, stone: "",
          fee, total_fee: fee * qty, weight: Math.round((Number(i.weight) || 0) * qty * 1000) / 1000,
        };
      });
    }
  }

  // Phiếu thu: số tiền và số PXK lấy từ phiếu xuất kho gần nhất trong hồ sơ.
  const goodsOut = await sql`
    SELECT number, data FROM doc_forms WHERE tenant_id = ${tenantId} AND dossier_id = ${dossierId} AND form_type = 'goods_out'
    ORDER BY created_at DESC LIMIT 1
  `;
  const outData = goodsOut.length ? (typeof goodsOut[0].data === "string" ? JSON.parse(goodsOut[0].data) : goodsOut[0].data) : null;
  const feeLines = outData?.lines?.length ? outData.lines : lines;
  const totalFee = feeLines.reduce((sum, l) => sum + (Number(l.total_fee) || 0), 0);
  const totalWeight = lines.reduce((sum, l) => sum + (Number(l.weight) || 0), 0);

  const warehouse = [issuer.name, issuer.address].filter(Boolean).join(" - ");
  const data = { order: { issuer, party, lines }, goods_in: null, goods_out: null, receipt: null };
  const purities = lines.map(l => l.purity).filter(Boolean);
  const purity = purities[0] || "";
  data.goods_in = {
    issuer, party, order_ref: order, content: "Nhập vàng nguyên liệu cũ để gia công.", warehouse,
    lines: [{ name: purity ? `Vàng ${purity} (vàng nguyên liệu ${purity} cũ)` : "Vàng nguyên liệu cũ", unit: "Chỉ", purity, weight: Math.round(totalWeight * 1000) / 1000 }],
  };
  data.goods_out = { issuer, party, reason: "Xuất giao sản phẩm gia công.", warehouse, lines };
  data.receipt = {
    issuer, party, amount: totalFee, reason: `Thanh toán tiền gia công theo PXK Số: ${goodsOut[0]?.number || ""}`,
    attach: { series: "", no: "", date: "" }, original_docs: "",
  };

  const date = vnToday();
  return json({ form_type: formType, number: await peekFormNumber(sql, tenantId, formType, date), form_date: date, data: data[formType] });
}
