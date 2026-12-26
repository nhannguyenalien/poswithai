import { isSilverWholesale } from '../../../../public/js/silver-invoice.js';
import { getDb, json, errorJson, handleOptions } from '../../../_db.js';
import { requireAuth, requirePermission } from '../../../_auth.js';
import { salesConfig, todayVietnam } from '../../../_einvoice/gold-sales.js';
import { retailPayload } from '../../../_einvoice/retail-pos.js';
import { getFkey, issue, lookup, downloadPdf } from '../../../_einvoice/matbao.js';

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const { request, env, params: { id } } = context;
  if (!['GET', 'POST'].includes(request.method)) return errorJson('Method not allowed', 405);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const issuing = body?.action === 'issue';
  const allowed = await requirePermission(context, auth, issuing ? 'orders.write' : 'orders.read');
  if (allowed instanceof Response) return allowed;

  const sql = getDb(env);
  const [order] = await sql`
    SELECT o.*, c.name AS customer_name, c.address AS customer_address,
      c.phone AS customer_phone, c.tax_code AS customer_tax_code,
      c.id_card AS customer_id_card, c.is_business
    FROM orders o LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
    WHERE o.id = ${id} AND o.tenant_id = ${auth.tenantId} AND o.order_type IN ('retail', 'wholesale')
  `;
  if (!order) return errorJson('Không tìm thấy đơn hàng', 404);
  const [document] = await sql`SELECT * FROM pos_retail_einvoices WHERE order_id = ${id}`;
  if (request.method === 'GET' && document && document.status !== 'draft') {
    return json({ status: document.status, number: document.einvoice_number, fkey: document.fkey,
      pattern: document.pattern, serial: document.serial, payload: document.payload });
  }

  let config;
  try {
    config = await salesConfig(sql, auth.tenantId, 'retail', { allowVat: true });
  } catch (error) {
    return errorJson(error.message, 422);
  }
  if (body?.action === 'pdf' || body?.action === 'lookup') {
    if (!document?.fkey || (body.action === 'pdf' && document.status !== 'issued')) {
      return errorJson('Chưa có dữ liệu hóa đơn để mở', 409);
    }
    const originalConfig = { ...config, pattern: document.pattern, serial: document.serial };
    try {
      if (body.action === 'pdf') return json({ url: await downloadPdf(originalConfig, document.fkey) });
      const result = await lookup(originalConfig, document.fkey);
      return json({ number: result?.InvNo ?? null });
    } catch {
      return errorJson('Chưa lấy được kết quả từ Mắt Bão', 502);
    }
  }
  if (request.method === 'POST' && !issuing) return errorJson('Thao tác không hợp lệ', 400);
  if (order.is_quick || !['completed', 'pending'].includes(order.status) || Number(order.total) <= 0) {
    return errorJson('Chỉ phát hành cho đơn đã lưu có tổng tiền dương và còn hiệu lực.', 422);
  }

  const items = await sql`
    SELECT oi.quantity, oi.total, oi.metal_details, p.product_type, pv.sku, COALESCE(NULLIF(oi.item_name, ''), p.name) AS product_name
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    LEFT JOIN product_variants pv ON pv.id = oi.product_variant_id
    LEFT JOIN products p ON p.id = pv.product_id AND p.tenant_id = o.tenant_id
    WHERE oi.order_id = ${id} ORDER BY oi.created_at, oi.id
  `;
  if (order.order_type === 'wholesale' && !isSilverWholesale(order, items)) {
    return errorJson('Chỉ hỗ trợ đơn sỉ toàn hàng bạc, không có thu đổi hoặc quy đổi vàng.', 422);
  }
  const rate = new URL(request.url).searchParams.get('vatRate');
  if (!issuing && config.pattern === '1' && rate === null) {
    return json({ status: 'draft', pattern: config.pattern, serial: config.serial });
  }
  const vatRate = issuing ? body.vatRate : rate === null ? null : Number(rate);
  let payload;
  try {
    payload = retailPayload(order, items, todayVietnam(), config.pattern, vatRate);
  } catch (error) {
    return errorJson(error.message, 422);
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([config.pattern, config.serial, config.paymentMethod, payload])));
  const preview = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (!issuing) return json({ status: 'draft', pattern: config.pattern, serial: config.serial, payload, preview });
  if (body.confirm !== true || body.preview !== preview) {
    return errorJson('Thông tin hóa đơn đã thay đổi. Vui lòng mở lại bản xem trước.', 409);
  }

  const locked = await sql`
    INSERT INTO pos_retail_einvoices (order_id, status, pattern, serial, payload)
    SELECT id, 'issuing', ${config.pattern}, ${config.serial}, ${JSON.stringify(payload)}::jsonb
    FROM orders WHERE id = ${id} AND tenant_id = ${auth.tenantId}
      AND status IN ('completed', 'pending') AND NOT is_quick AND order_type = ${order.order_type} AND total = ${order.total}
    ON CONFLICT (order_id) DO UPDATE SET status = 'issuing', pattern = EXCLUDED.pattern,
      serial = EXCLUDED.serial, payload = EXCLUDED.payload, fkey = NULL
    WHERE pos_retail_einvoices.status = 'draft'
    RETURNING order_id
  `;
  if (!locked.length) return errorJson('Đơn đã thay đổi hoặc hóa đơn đã được gửi. Mở lại để kiểm tra trạng thái.', 409);

  let publishStarted = false;
  try {
    const fkey = await getFkey(config);
    await sql`UPDATE pos_retail_einvoices SET fkey = ${fkey} WHERE order_id = ${id}`;
    publishStarted = true;
    const result = await issue({ ...config, fkey }, payload);
    await sql`
      UPDATE pos_retail_einvoices SET status = 'issued', einvoice_number = ${result.einvoice_number},
        issued_at = now() WHERE order_id = ${id}
    `;
    return json({ status: 'issued', number: result.einvoice_number, fkey });
  } catch {
    const status = publishStarted ? 'uncertain' : 'draft';
    await sql`UPDATE pos_retail_einvoices SET status = ${status} WHERE order_id = ${id}`;
    return errorJson(publishStarted
      ? 'Chưa xác nhận được kết quả. Mở lại hóa đơn để tra cứu Mắt Bão.'
      : 'Chưa lấy được mã Mắt Bão. Có thể mở lại và thử lại.', 502);
  }
}
