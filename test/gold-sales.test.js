import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateGoldSale,salesPayload} from '../functions/_einvoice/gold-sales.js';
import {buildRequest,issue} from '../functions/_einvoice/matbao.js';
const row={name:'Nhẫn',quantity:2,gross:2.5,stone:.5,goldPrice:8000000,fee:100000,discount:50000};
test('retail uses total net weight once, fee per piece and line discount',()=>{
 const c=calculateGoldSale({kind:'retail',items:[row]});assert.equal(c.total,16150000);assert.equal(c.items[0].invoiceQuantity,2);assert.equal(c.items[0].price,8075000);
});
test('reverse retail preserves receipt total and derives gold price',()=>{
 const c=calculateGoldSale({kind:'retail',items:[{...row,mode:'reverse',total:15950000}]});assert.equal(c.total,15950000);assert.equal(c.items[0].goldPrice,7900000);assert.deepEqual(calculateGoldSale(c),c);
});
test('processing charges only fee, reverse derives fee per piece',()=>{
 const c=calculateGoldSale({kind:'processing',items:[row]});assert.equal(c.total,150000);assert.equal(c.items[0].unit,'món');
 const r=calculateGoldSale({kind:'processing',items:[{...row,mode:'reverse',total:350000}]});assert.equal(r.items[0].fee,200000);
});
test('invalid weight, quantities and totals fail before provider call',()=>{
 for(const edit of [{stone:3},{quantity:0},{quantity:1.5},{goldPrice:NaN},{discount:999999999},{mode:'reverse',total:1}]) assert.throws(()=>calculateGoldSale({kind:'retail',items:[{...row,...edit}]}));
});
test('pattern 2 payload matches net receipt, omits VAT fields, maps Buyer/CusName and CCCD',()=>{
 const payload=salesPayload({number:'GC-1',input:{kind:'processing',items:[row],buyer:{name:'Khách',company:'Công ty A',idCard:'279186000001'}}},'2026-11-04');
 const req=buildRequest({pattern:'2',serial:'C26MQP'},payload,'key');assert.equal(req.Total,150000);assert.equal(req.Amount,150000);assert.equal(req.Products[0].ProdQuantity,2);assert.equal(req.Products[0].ProdPrice,75000);assert.ok(!('VATAmount' in req));assert.ok(!('VATRate' in req.Products[0]));assert.equal(req.ArisingDate,'04/11/2026');assert.equal(req.Buyer,'Khách');assert.equal(req.CusName,'Công ty A');assert.equal(req.CCCD,'279186000001');assert.equal(req.CitizenIdNumber,'279186000001');
 const noIdReq=buildRequest({pattern:'2',serial:'C26MQP'},salesPayload({number:'GC-2',input:{kind:'processing',items:[row],buyer:{name:'Chị Hạnh'}}},'2026-11-04'),'key2');
 assert.equal(noIdReq.Buyer,'Chị Hạnh');assert.equal(noIdReq.CusName,'');assert.ok(!('CCCD' in noIdReq));
});
test('issue reuses persisted fkey and rejects missing invoice number',async()=>{
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return new Response(JSON.stringify({status:'OK',data:[]}));};
 try{await assert.rejects(issue({base_url:'https://example.test',fkey:'persisted'},salesPayload({number:'1',input:{kind:'retail',items:[row]}},'2026-11-04')),/Chưa xác nhận/);assert.equal(calls.length,1);assert.equal(calls[0].body.fkey,'persisted');}finally{globalThis.fetch=original;}
});

test('invoice kind selects its own registered series and never falls back for processing', async () => {
 const {salesConfig}=await import('../functions/_einvoice/gold-sales.js');
 const settings={einvoice_provider:'matbao',einvoice_base_url:'https://example.test',einvoice_username:'test',einvoice_password:'test',einvoice_pattern:'2',einvoice_serial:'RETAIL'};
 const sql=async()=>Object.entries(settings).map(([key,value])=>({key,value}));
 assert.equal((await salesConfig(sql,'tenant','retail')).serial,'RETAIL');
 await assert.rejects(salesConfig(sql,'tenant','processing'),/Chưa cấu hình/);
 settings.einvoice_processing_pattern='2';settings.einvoice_processing_serial='PROCESSING';
 assert.equal((await salesConfig(sql,'tenant','processing')).serial,'PROCESSING');
 assert.equal((await salesConfig(sql,'tenant','retail')).serial,'RETAIL');
 settings.einvoice_processing_pattern='1';
 await assert.rejects(salesConfig(sql,'tenant','processing'),/cách tính thuế/);
 await assert.rejects(salesConfig(sql,'tenant','unknown'),/không hợp lệ/);
});

test('HVHT processing description is a zero-value line before the per-piece fees', () => {
 const processingDescription = 'Chi phí gia công theo ĐĐH 01-07, PXK 05c-08, vàng 980, trọng lượng 3 chỉ';
 const items = [
  {name:'Vòng tay loại 1 chỉ', quantity:1, gross:1, fee:230000},
  {name:'Kiềng cổ loại 2 chỉ', quantity:1, gross:2, fee:280000},
 ];
 const input = {kind:'processing', processingDescription, items};
 const payload = salesPayload({number:'GC-279', input}, '2026-12-12');
 const req = buildRequest({pattern:'2', serial:'C26MQP'}, payload, 'key');
 assert.equal(req.Amount, 510000);
 assert.deepEqual(req.Products.map(p => [p.ProdUnit, p.ProdQuantity, p.ProdPrice, p.Amount]), [
  ['món', 1, 0, 0], ['món', 1, 230000, 230000], ['món', 1, 280000, 280000],
 ]);
 assert.equal(req.Products[0].ProdName, processingDescription);
 assert.equal(salesPayload({input:{...input, kind:'retail'}}, '2026-12-12').products.length, 2);
});

test('HVHT gold sale preserves fractional chỉ and derives the invoice unit price', () => {
 const item = {name:'Bông đích vận hoa kiểu mm 5P', quantity:1, gross:0.488, goldAge:'98', mode:'reverse', total:6517632};
 const payload = salesPayload({input:{kind:'retail', items:[item]}}, '2026-12-12');
 const [product] = buildRequest({pattern:'2', serial:'C26MQP'}, payload, 'key').Products;
 assert.deepEqual([product.ProdUnit, product.ProdQuantity, product.ProdPrice, product.Amount, product.Extra],
  ['chỉ', 0.488, 13355803.279, 6517632, '98']);
});
