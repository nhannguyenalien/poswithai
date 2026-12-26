// Only the current sale is invoiced. Payments and previous balances are separate.
export function isSilverWholesale(order, items) {
  if (order.order_type !== 'wholesale' || order.is_quick ||
      !['completed', 'pending'].includes(order.status) || !(Number(order.total) > 0) ||
      !items.length || !items.every(item => item.product_type === 'silver' && !item.metal_details)) return false;
  if (['gold_sold_99', 'gold_bought_99', 'gold_to_money_99', 'gold_debt_99', 'trade_in_total']
      .some(key => Number(order[key] ?? 0) !== 0)) return false;
  try {
    const trades = typeof order.trade_in_details === 'string'
      ? JSON.parse(order.trade_in_details) : order.trade_in_details;
    return trades == null || (Array.isArray(trades) && trades.length === 0);
  } catch {
    return false;
  }
}
