// Builds the old POS label data for a product of this app.
// Values entered in this app win. The imported old-POS record fills in what the
// product here does not hold (weights, gold age, symbol, full name).
const first = (...values) => values.find(v => v !== undefined && v !== null && v !== '') ?? '';
const positive = value => (Number(value) > 0 ? Number(value) : 0);

export function legacyLabelProduct({ product, variant, legacy }) {
  const old = legacy || {};
  const isGold = product.product_type === 'gold';
  const barcode = String(first(variant.barcode, variant.sku, product.sku));

  // This app stores gold weight in chỉ; the old label formats it from ly (1 chỉ = 100 ly).
  const gross = isGold ? positive(variant.gold_gross) : 0;
  const weight = gross ? gross * 100 : positive(old.weight);
  const seed = gross ? positive(variant.gold_stone) * 100 : positive(old.seed_weight);

  const purity = isGold ? positive(variant.gold_type_purity) : 0;
  const goldenAge = purity ? Number((purity * 10).toFixed(2)) : first(old.golden_age);

  // The old name carries the variation, e.g. "Nhẫn bông đúc 1C (vang 980)".
  const name = String(old.name || '').startsWith(product.name) ? old.name : product.name;

  const sign = first(product.brand_symbol, old.description);
  const standard = first(product.brand_standard, old.basic);

  // Goods without a weight (silver sold per piece) drop the weight half of the label.
  const hidden = [];
  if (!weight) {
    hidden.push('weight', 'seed', 'percent', 'gold', 'line');
    if (!sign) hidden.push('sign');
    if (!standard) hidden.push('base');
  }

  return {
    name,
    weight,
    seed_weight: seed,
    golden_age: goldenAge,
    description: sign,
    basic: standard,
    origin: old.origin,
    making_fee: (isGold && positive(variant.gold_making_fee)) || Number(variant.price || 0),
    wage_label: isGold ? 'Giá công' : 'Giá',
    producer: first(product.brand_name, old.producer),
    producer_address: first(product.brand_address, old.producer_address),
    barcode,
    barcode_type: barcode === old.barcode ? old.barcode_type : 'CODE128',
    hidden,
  };
}
