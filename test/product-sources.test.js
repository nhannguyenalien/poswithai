import test from 'node:test';
import assert from 'node:assert/strict';
import { appendCodes, dossierLists, listsCode } from '../functions/_product-sources.js';
import { normalizeFields } from '../functions/_documents.js';

const fields = [
  { label: 'Số hóa đơn', value: '619 (ký hiệu 2C26MAA)' },
  { label: 'Tổng tiền', value: 16480000 },
  { label: 'Mã sản phẩm trong hóa đơn', value: 'SDC1427×1, SB14735×15, BAC-400712 x2' },
];

test('a product is linked only by its whole code', () => {
  assert.ok(dossierLists(fields, ['SB14735']));
  assert.ok(dossierLists(fields, ['sdc1427']));
  assert.ok(dossierLists(fields, ['khac', 'BAC-400712']));
  for (const part of ['SB1473', 'B14735', 'SDC142', '400712', 'BAC']) assert.ok(!dossierLists(fields, [part]), part);
});

test('numbers outside the product code field never link a product', () => {
  assert.ok(!dossierLists(fields, ['619']));
  assert.ok(!dossierLists(fields, ['16480000']));
  assert.ok(dossierLists([{ label: 'Mã hàng', value: '2236, 2237' }], ['2236']));
});

test('codes with quantities or special characters are read safely', () => {
  assert.ok(listsCode('SB14735x15', 'SB14735'));
  assert.ok(listsCode('(A.1), B', 'A.1'));
  assert.ok(!listsCode('AB1', 'A.1'));
});

test('linking adds only missing codes to the product code field', () => {
  const { fields: next, added } = appendCodes(fields, ['SB14735', 'N0020', 'N0020']);
  assert.deepEqual(added, ['N0020']);
  assert.equal(next[2].value, 'SDC1427×1, SB14735×15, BAC-400712 x2, N0020');
  assert.equal(next[2].type, 'note');
  assert.equal(fields[2].value, 'SDC1427×1, SB14735×15, BAC-400712 x2');
});

test('a dossier without a code field gets one, and long lists spill into more fields', () => {
  const codes = Array.from({ length: 400 }, (_, i) => `SP-${String(i).padStart(5, '0')}`);
  const { fields: next } = appendCodes([{ label: 'Số hóa đơn', value: '7' }], codes);
  assert.deepEqual(next.slice(1).map(f => f.label), ['Mã sản phẩm', 'Mã sản phẩm 2']);
  assert.ok(next.every(f => String(f.value).length <= 2000));
  const saved = normalizeFields(next).fields;
  assert.ok(codes.every(code => dossierLists(saved, [code])));
  assert.deepEqual(appendCodes(saved, codes).added, []);
});
