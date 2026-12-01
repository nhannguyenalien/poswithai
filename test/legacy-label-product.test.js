import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyLabelProduct } from '../public/js/legacy-label-product.js';

const ring = {
  product: { product_type: 'gold', name: 'Nhẫn trơn', sku: 'N1', brand_name: 'Hiệu A', brand_symbol: null, brand_standard: '01:2017/A', brand_address: 'Địa chỉ A' },
  variant: { sku: 'N1', barcode: null, price: 325000, gold_gross: 0, gold_stone: 0, gold_making_fee: 0, gold_type_purity: 98 },
  legacy: { name: 'Nhẫn trơn (vang 980)', barcode: 'N1', barcode_type: 'C128', weight: '102.2', seed_weight: 0, golden_age: 980, description: 'A*' },
};

test('an imported gold item keeps the old name, weights and symbol', () => {
  const label = legacyLabelProduct(ring);
  assert.equal(label.name, 'Nhẫn trơn (vang 980)');
  assert.equal(label.weight, 102.2);
  assert.equal(label.golden_age, 980);
  assert.equal(label.description, 'A*');
  assert.equal(label.basic, '01:2017/A');
  assert.equal(label.producer, 'Hiệu A');
  assert.equal(label.making_fee, 325000);
  assert.equal(label.wage_label, 'Giá công');
  assert.equal(label.barcode_type, 'C128');
  assert.deepEqual(label.hidden, []);
});

test('values entered in this app win over the old record', () => {
  const label = legacyLabelProduct({
    ...ring,
    product: { ...ring.product, name: 'Nhẫn kiểu mới', brand_symbol: 'B*' },
    variant: { ...ring.variant, gold_gross: 1.5, gold_stone: 0.25, gold_making_fee: 400000, gold_type_purity: 99.99 },
  });
  assert.equal(label.name, 'Nhẫn kiểu mới');
  assert.equal(label.weight, 150);
  assert.equal(label.seed_weight, 25);
  assert.equal(label.golden_age, 999.9);
  assert.equal(label.description, 'B*');
  assert.equal(label.making_fee, 400000);
});

test('silver sold per piece shows a price and no weight lines', () => {
  const label = legacyLabelProduct({
    product: { product_type: 'silver', name: 'Bông bạc S1', sku: 'S1' },
    variant: { sku: 'S1', price: 271000 },
  });
  assert.equal(label.wage_label, 'Giá');
  assert.equal(label.making_fee, 271000);
  assert.equal(label.barcode, 'S1');
  assert.equal(label.barcode_type, 'CODE128');
  assert.deepEqual(label.hidden, ['weight', 'seed', 'percent', 'gold', 'line', 'sign', 'base']);
});
