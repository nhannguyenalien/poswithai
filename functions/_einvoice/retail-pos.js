import { soTienBangChu } from './numberToWords.js';

export function retailPayload(order, items, date, pattern, vatRate) {
  const amount = Number(order.total);
  const discount = Number(order.discount || 0);
  const subtotal = items.reduce((sum, item) => sum + Number(item.total), 0);
  if (Number(order.trade_in_total) > 0 || subtotal - discount !== amount || !items.length ||
      !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(discount) || discount < 0) {
    throw new Error('Cần đối soát đơn có thu hàng cũ hoặc tổng tiền không khớp trước khi phát hành.');
  }
  const salesInvoice = pattern === '2';
  if (!salesInvoice && ![0, 5, 8, 10].includes(vatRate)) {
    throw new Error('Chọn thuế suất GTGT áp dụng cho tất cả mặt hàng.');
  }

  let cumulative = 0;
  let allocatedDiscount = 0;
  const products = items.map(item => {
    const quantity = Number(item.quantity);
    const lineTotal = Number(item.total);
    if (!item.product_name?.trim() || !Number.isSafeInteger(quantity) || quantity <= 0 ||
        !Number.isSafeInteger(lineTotal) || lineTotal < 0) {
      throw new Error('Đơn có dòng hàng không hợp lệ để phát hành.');
    }
    cumulative += lineTotal;
    const nextDiscount = Math.round(discount * (cumulative / subtotal));
    const gross = lineTotal - (nextDiscount - allocatedDiscount);
    allocatedDiscount = nextDiscount;
    const total = salesInvoice ? gross : Math.round(gross / (1 + vatRate / 100));
    return {
      code: item.sku || '',
      name: item.product_name,
      unit: 'món',
      quantity,
      price: total / quantity,
      total,
      amount: gross,
      ...(salesInvoice ? {} : { vatRate, vatAmount: gross - total }),
    };
  });
  const total = products.reduce((sum, product) => sum + product.total, 0);
  const [year, month, day] = date.split('-');
  return {
    salesInvoice,
    buyerName: order.is_business ? '' : order.customer_name || 'Khách lẻ',
    buyerCompany: order.is_business ? order.customer_name : '',
    buyerAddress: order.customer_address || '',
    buyerPhone: order.customer_phone || '',
    buyerTaxCode: order.customer_tax_code || '',
    buyerIdCard: order.customer_id_card?.trim() || '',
    arisingDate: `${day}/${month}/${year}`,
    orderRef: order.order_number,
    total,
    amount,
    vatAmount: amount - total,
    discountAmount: 0,
    amountInWords: soTienBangChu(amount),
    products,
  };
}
