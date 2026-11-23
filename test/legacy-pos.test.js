import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareLegacy,legacyId} from '../scripts/lib/legacy-pos.mjs';
import {formatLegacyWeight,labelGeometry} from '../public/js/legacy-label-layout.js';
const fixture=()=>({business:[{id:20}],contacts:[{id:1,name:'Khách',secret:'exclude'}],transactions:[{id:7,business_id:20,contact_id:1,type:'sell',transaction_date:'2026-01-02 03:04:05',final_total:'1234.5000',electronic_bill_id:0,Key:'published-key',InvNo:4,InvSerial:'C26MQP',InvTemplate:'2'}],lines:[{id:8,transaction_id:7,total_weight:1000,price:17600000,quantity:5}],buy_lines:[{id:9,transaction_id:7,total_weight:100}],payments:[{id:3,transaction_id:7,amount:'1234.5000',method:'cash',secret:'exclude'}],products:[],variations:[]});
test('zero provider ID is a published invoice; draft key is not',()=>{const f=fixture();f.transactions.push({...f.transactions[0],id:8,electronic_bill_id:null});const {invoices}=prepareLegacy(f,'tenant','hvht',20);assert.equal(invoices[0].vat_number,'4');assert.equal(invoices[0].vat_serial,'C26MQP');assert.equal(invoices[1].vat_number,null);assert.equal(invoices[1].payload.transaction.Key,'published-key');});
test('preserves original totals, gold units, buy lines, and Vietnam date',()=>{const i=prepareLegacy(fixture(),'tenant','hvht',20).invoices[0];assert.equal(i.total,'1234.5000');assert.equal(i.invoice_date,'2026-01-02T03:04:05+07:00');assert.equal(i.payload.lines[0].total_weight,1000);assert.equal(i.payload.buy_lines.length,1);assert.equal(i.payload.customer.secret,undefined);assert.equal(i.payload.payments[0].secret,undefined);});
test('identity is stable on retry and isolated by destination and source',()=>{const a=prepareLegacy(fixture(),'t1','hvht',20);assert.deepEqual(a,prepareLegacy(fixture(),'t1','hvht',20));assert.notEqual(a.invoices[0].id,legacyId('t2','hvht','invoice',7));assert.notEqual(a.invoices[0].id,legacyId('t1','other','invoice',7));});
test('rejects mixed businesses and duplicate transactions before writes',()=>{const f=fixture();f.transactions[0].business_id=21;assert.throws(()=>prepareLegacy(f,'t','hvht',20),/Mixed/);f.transactions[0].business_id=20;f.transactions.push({...f.transactions[0]});assert.throws(()=>prepareLegacy(f,'t','hvht',20),/Duplicate/);});
test('preserves negative purchase totals',()=>{const f=fixture();f.transactions[0].type='buy';f.transactions[0].final_total='-1000000';assert.equal(prepareLegacy(f,'t','hvht',20).invoices[0].total,'-1000000');});
test('ly to chi and phan matches old POS thresholds',()=>{assert.equal(formatLegacyWeight(0),'0');assert.equal(formatLegacyWeight(9.5),'9.5 Ly');assert.equal(formatLegacyWeight(10),'1 Phân');assert.equal(formatLegacyWeight(100),'1 Chỉ');assert.equal(formatLegacyWeight(123.45),'1.2345 Chỉ');});
test('physical paper and factor match the old continuous label template',()=>{const g=labelGeometry({width:85,height:16,paper_width:85,paper_height:16,is_continuous:1,size_position:'{}'});assert.equal(g.paperWidth,85);assert.equal(g.paperHeight,16);assert.ok(Math.abs(g.factor-.425)<1e-10);assert.throws(()=>labelGeometry({width:-1}),/không hợp lệ/);});

test('legacy display name falls back to first name then business name', async () => {
  const { displayName } = await import('../scripts/lib/legacy-pos.mjs');
  assert.equal(displayName({ name: '   ', first_name: 'Nguyễn Hà Anh Quốc' }), 'Nguyễn Hà Anh Quốc');
  assert.equal(displayName({ name: '   ', supplier_business_name: 'Nguyệt Hòe' }), 'Nguyệt Hòe');
  assert.equal(displayName({ name: 'An' }), 'An');
});
