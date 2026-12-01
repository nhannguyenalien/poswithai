import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultQty, filterItems, findByCode, parseCodes, recentQty } from '../public/js/label-picker-filter.js';
import { MAX_COPIES, labelJobUrl, parseLabelJob } from '../public/js/label-job.js';

const now = new Date(2026, 11, 7, 15, 0);
const at = (day, hour = 9) => new Date(2026, 11, day, hour).toISOString();
const item = (sku, product_name, extra = {}) => ({ sku, barcode: null, product_name, product_type: 'silver', category_name: 'Bông tai', brand_name: 'Bảo Duy', stock: 0, created_at: at(1), ins: [], ...extra });
const items = [
  item('SB14735', 'Bông bạc SB14735', { stock: 15, ins: [{ at: at(1), qty: 15 }] }),
  item('SDC146104', 'Dây bạc SDC146104', { category_name: 'Dây chuyền', stock: 2, created_at: at(7), ins: [{ at: at(7), qty: 2 }] }),
  item('N0020', 'Nhẫn bông đúc', { product_type: 'gold', brand_name: 'kim loan', barcode: '8931', created_at: new Date(2026, 9, 1).toISOString() }),
];
const skus = options => filterItems(items, options, now).map(i => i.sku);

test('search ignores accents and word order and puts the newest first', () => {
  assert.deepEqual(skus({ search: 'bac day' }), ['SDC146104']);
  assert.deepEqual(skus({ search: 'bong' }), ['SB14735', 'N0020']);
  assert.deepEqual(skus({}), ['SDC146104', 'SB14735', 'N0020']);
});

test('a pasted list of codes shows exactly those items', () => {
  assert.deepEqual(skus({ search: 'sb14735, 8931' }), ['SB14735', 'N0020']);
  assert.deepEqual(skus({ search: 'SB14735*3' }), ['SB14735']);
  assert.deepEqual(parseCodes('SB14735*3 N0020\nx*y'), [{ code: 'SB14735', qty: 3 }, { code: 'N0020', qty: null }, { code: 'x*y', qty: null }]);
  assert.equal(findByCode(items, '8931').sku, 'N0020');
  assert.equal(findByCode(items, 'SB147'), null);
});

test('filters combine, and recent days count whole calendar days', () => {
  assert.deepEqual(skus({ days: 1 }), ['SDC146104']);
  assert.deepEqual(skus({ days: 7 }), ['SDC146104', 'SB14735']);
  assert.deepEqual(skus({ category: 'Bông tai', brand: 'Bảo Duy', inStock: true }), ['SB14735']);
  assert.deepEqual(skus({ type: 'gold' }), ['N0020']);
  assert.equal(recentQty(items[0], 6, now), 0);
  assert.equal(recentQty(items[0], 7, now), 15);
});

test('the pre-filled label count follows the chosen mode', () => {
  assert.equal(defaultQty(items[0], 'auto', 7, now), 15);
  assert.equal(defaultQty(items[0], 'auto', 0, now), 1);
  assert.equal(defaultQty(items[0], 'one', 7, now), 1);
  assert.equal(defaultQty(items[0], 'stock', 0, now), 15);
  assert.equal(defaultQty(items[2], 'stock', 0, now), 1);
});

test('a print job carries its own count per item and old links still work', () => {
  const url = new URL(labelJobUrl([{ id: 'a', qty: 3 }, { id: 'b', qty: 0 }, { id: 'c', qty: 9999 }]), 'http://x');
  assert.deepEqual(parseLabelJob(url.search, url.hash), [{ id: 'a', qty: 3 }, { id: 'c', qty: MAX_COPIES }]);
  assert.deepEqual(parseLabelJob('?variant_ids=a,b&copies=2', ''), [{ id: 'a', qty: 2 }, { id: 'b', qty: 2 }]);
  assert.deepEqual(parseLabelJob('?variant_ids=a', ''), [{ id: 'a', qty: 1 }]);
  assert.deepEqual(parseLabelJob('', ''), []);
});
