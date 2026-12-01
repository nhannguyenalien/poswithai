import test from 'node:test';
import assert from 'node:assert/strict';
import { standardTemplate, labelData, isVisible, fieldText } from '../public/js/label-template.js';

const settings = { shop_name: 'Tiệm A', shop_address: 'Địa chỉ tiệm' };
const ring = labelData({
  settings,
  product: { product_type: 'gold', name: 'Nhẫn', sku: 'N1' },
  variant: { sku: 'N1', price: 325000, gold_gross: 1.022, gold_stone: 0, gold_type_purity: 98 },
});
const earring = labelData({
  settings,
  product: { product_type: 'silver', name: 'Bông bạc', sku: 'S1' },
  variant: { sku: 'S1', price: 271000 },
});
const shown = data => standardTemplate().fields
  .filter(f => isVisible(f, data) && (f.isDivider || f.isQr || f.isBarcode || fieldText(f, data)));

test('a weighed item prints the old weight block and no QR code', () => {
  const texts = shown(ring).map(f => fieldText(f, ring));
  for (const line of ['KLT: 1.022 Chỉ', 'H: 0', 'HLV: 980', 'KH: *', 'KLV: 1.022 Chỉ', 'Giá công: 325,000 ₫']) assert.ok(texts.includes(line), line);
  assert.ok(!shown(ring).some(f => f.isQr));
});

test('an item sold per piece prints a QR code, name and price instead of empty weight lines', () => {
  const fields = shown(earring);
  const texts = fields.map(f => fieldText(f, earring));
  assert.ok(fields.some(f => f.isQr));
  assert.ok(texts.includes('271,000 ₫'));
  assert.ok(!texts.some(t => /^(KLT|KLV|HLV|KH|H):/.test(t)));
  assert.ok(!fields.some(f => f.isDivider));
});

test('an item sold per piece prints the producer symbol when it has one', () => {
  const marked = labelData({
    settings,
    product: { product_type: 'silver', name: 'Bông bạc', sku: 'S1', brand_name: 'Bảo Duy', brand_symbol: 'BD' },
    variant: { sku: 'S1', price: 271000 },
  });
  const texts = standardTemplate().fields.filter(f => isVisible(f, marked)).map(f => fieldText(f, marked));
  assert.deepEqual(texts.filter(t => t.startsWith('KH:')), ['KH: BD']);
});

test('the shop stands in as producer and an empty standard is left out', () => {
  assert.equal(earring.producer_line, 'NSX: Tiệm A | ĐC: Địa chỉ tiệm');
  assert.equal(fieldText({ type: 'brand_standard', prefix: 'TCCS: ' }, earring), '');
});

test('each copy of the standard template is independent and fits the tag height', () => {
  const copy = standardTemplate();
  copy.fields[0].x = 99;
  assert.notEqual(standardTemplate().fields[0].x, 99);
  assert.equal(new Set(copy.fields.map(f => f.id)).size, copy.fields.length);
  for (const f of standardTemplate().fields) assert.ok(f.y + f.h <= 16, `${f.type} ends at ${f.y + f.h}`);
});
