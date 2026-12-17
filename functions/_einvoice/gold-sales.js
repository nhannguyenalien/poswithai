import { calculateGoldSale } from '../../public/js/gold-sales-calculation.js';
import { soTienBangChu } from './numberToWords.js';
export { calculateGoldSale };
export function salesPayload(document, date) {
  const calculated = calculateGoldSale(document.input);
  const buyer = document.input.buyer || {};
  const processingDescription = document.input.kind === 'processing' ? document.input.processingDescription?.trim() : '';
  const [y,m,d] = date.split('-');
  const payload = {
    salesInvoice: true, buyerName: buyer.name || 'Khách lẻ', buyerCompany: buyer.company || '',
    buyerAddress: buyer.address || '', buyerPhone: buyer.phone || '', buyerTaxCode: buyer.taxCode || '', buyerIdCard: buyer.idCard || '',
    arisingDate: `${d}/${m}/${y}`, orderRef: document.number, note: document.input.note || '',
    total: calculated.total, amount: calculated.total, discountAmount: 0,
    amountInWords: soTienBangChu(calculated.total),
    products: calculated.items.map(item => ({
      name: `${document.input.kind === 'processing' ? 'Gia công — ' : ''}${item.name}${item.goldAge ? ` (Vàng ${item.goldAge})` : ''}`,
      unit: item.unit, quantity: item.invoiceQuantity, price: item.price,
      total: item.total, amount: item.total, extra: item.goldAge,
    })),
  };
  if (processingDescription) {
    payload.products.unshift({ name: processingDescription, unit: 'món', quantity: 1, price: 0, total: 0, amount: 0 });
  }
  return payload;
}
export function todayVietnam() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }); }
export async function salesConfig(sql, tenantId, kind, { allowVat = false } = {}) {
  const rows = await sql`SELECT key,value FROM settings WHERE tenant_id=${tenantId} AND key LIKE 'einvoice_%'`;
  const s = Object.fromEntries(rows.map(r => [r.key,r.value]));
  if (!['retail', 'processing'].includes(kind)) throw new Error('Loại hóa đơn không hợp lệ');
  const pattern = String(kind === 'processing' ? s.einvoice_processing_pattern || '' : s.einvoice_pattern || '').trim();
  const serial = String(kind === 'processing' ? s.einvoice_processing_serial || '' : s.einvoice_serial || '').trim();
  if (!pattern || !serial) throw new Error(kind === 'processing' ? 'Chưa cấu hình mẫu số và ký hiệu riêng cho hóa đơn gia công. Vào Cài đặt → Hóa đơn điện tử.' : 'Thiếu mẫu số hoặc ký hiệu hóa đơn bán lẻ');
  if (s.einvoice_provider !== 'matbao' || (pattern !== '2' && !(allowVat && pattern === '1'))) {
    throw new Error(allowVat ? 'POS bán lẻ hỗ trợ Mắt Bão mẫu số 1 hoặc 2.' : 'Luồng này hiện hỗ trợ Mắt Bão mẫu số 2. Mẫu số khác cần cấu hình cách tính thuế tương ứng trước khi phát hành.');
  }
  const config = {base_url:s.einvoice_base_url,username:s.einvoice_username,password:s.einvoice_password,pattern,serial,paymentMethod:s.einvoice_payment_method||'TM/CK'};
  if (!config.base_url || !config.username || !config.password || !config.serial) throw new Error('Thiếu cấu hình Mắt Bão');
  return config;
}
