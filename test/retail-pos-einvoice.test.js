import test from 'node:test';
import assert from 'node:assert/strict';
import { retailPayload } from '../functions/_einvoice/retail-pos.js';
import { buildRequest } from '../functions/_einvoice/matbao.js';

const order = { total: 1061000, discount: 4000, order_number: 'DH-TEST' };
const items = [
  { sku: 'B01', product_name: 'Nhẫn bạc', quantity: 1, total: 310000 },
  { sku: 'B02', product_name: 'Lắc bạc', quantity: 2, total: 500000 },
  { sku: 'B03', product_name: 'Dây chuyền bạc', quantity: 1, total: 255000 },
];

test('POS sends the customer identity number in the Mắt Bão CMND field', () => {
  const idCard = '001234567890';
  const payload = retailPayload({ ...order, customer_id_card: ` ${idCard} ` }, items, '2026-12-11', '2');
  const request = buildRequest({ pattern: '2' }, payload, 'KEY');
  assert.equal(request.CMND, idCard);
});

test('POS preserves individual silver item lines on the Mắt Bão sales invoice', () => {
  const payload = retailPayload(order, items, '2026-12-11', '2');
  const request = buildRequest({ pattern: '2' }, payload, 'KEY');
  assert.equal(request.SO, order.order_number);
  assert.equal(request.Amount, order.total);
  assert.equal('VATAmount' in request, false);
  assert.equal('CMND' in request, false);
  assert.deepEqual(request.Products.map(({ ProdName, ProdUnit, ProdQuantity }) =>
    [ProdName, ProdUnit, ProdQuantity]), [
    ['Nhẫn bạc', 'món', 1], ['Lắc bạc', 'món', 2], ['Dây chuyền bạc', 'món', 1],
  ]);
  assert.equal(request.Products.reduce((sum, item) => sum + item.Amount, 0), order.total);
});

test('POS VAT splits tax per item without changing the POS total', () => {
  const payload = retailPayload(order, items, '2026-12-11', '1', 10);
  assert.equal(payload.total + payload.vatAmount, order.total);
  assert.equal(payload.products.reduce((sum, item) => sum + item.vatAmount, 0), payload.vatAmount);
  assert.throws(() => retailPayload(order, items, '2026-12-11', '1'), /thuế suất/);
  assert.throws(() => retailPayload({ ...order, trade_in_total: 10000 }, items, '2026-12-11', '2'), /thu hàng cũ/);
});

import { isSilverWholesale } from '../public/js/silver-invoice.js';

const silverOrder = { order_type: 'wholesale', status: 'pending', total: 190000, discount: 0 };
const silverLine = { sku: 'SB14728', product_name: 'Bông bạc SB14728', product_type: 'silver', quantity: 1, total: 190000 };

test('Silver wholesale and discounted retail preserve the same VAT-inclusive amount', () => {
  assert.ok(isSilverWholesale(silverOrder, [silverLine]));
  for (const rate of [0, 5, 8, 10]) {
    const negotiated = retailPayload(silverOrder, [silverLine], '2026-12-26', '1', rate);
    const discounted = retailPayload({ ...silverOrder, order_type: 'retail', discount: 52000 },
      [{ ...silverLine, total: 242000 }], '2026-12-26', '1', rate);
    assert.deepEqual(negotiated, discounted);
    assert.equal(negotiated.total + negotiated.vatAmount, 190000);
    const request = buildRequest({ pattern: '1' }, negotiated, 'TEST');
    assert.equal(request.Amount, 190000);
    assert.equal(request.Products[0].Amount, 190000);
  }
  assert.throws(() => retailPayload({ ...silverOrder, discount: 52000 }, [silverLine], '2026-12-26', '1', 8), /đối soát/);
});

test('Wholesale VAT excludes drafts, trade-ins, mixed products and gold balances', () => {
  for (const patch of [{ is_quick: true }, { status: 'cancelled' }, { total: 0 }, { gold_debt_99: 1 },
    { trade_in_total: 1 }, { trade_in_details: '[{}]' }, { trade_in_details: 'bad' }, { gold_to_money_99: 1 }]) {
    assert.equal(isSilverWholesale({ ...silverOrder, ...patch }, [silverLine]), false);
  }
  for (const lines of [[], [silverLine, { product_type: 'gold' }], [{}], [{ ...silverLine, metal_details: {} }]]) {
    assert.equal(isSilverWholesale(silverOrder, lines), false);
  }
});
