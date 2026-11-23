import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBackup, restoreBackup } from '../functions/api/backup/import.js';
import { BACKUP_TABLES } from '../functions/api/backup/_tables.js';
const body = () => ({version:2,tenant_id:'shop',data:Object.fromEntries(BACKUP_TABLES.map(t=>[t.name,[]])),counts:Object.fromEntries(BACKUP_TABLES.map(t=>[t.name,0]))});
const columns = new Map(BACKUP_TABLES.map(t=>[t.name,new Set(['id','tenant_id','name'])]));
test('backup covers gold orders, purchasing and image metadata',()=>{
 for (const name of ['gold_orders','gold_order_items','suppliers','purchase_receipts','purchase_receipt_items','product_images']) assert.ok(BACKUP_TABLES.some(t=>t.name===name));
});
test('reject wrong shop, version, missing table, unknown table and malformed data',()=>{
 for (const change of [b=>b.tenant_id='other',b=>b.version=9,b=>delete b.data.gold_orders,b=>b.data.unknown=[],b=>b.data=null]) {
  const b=body();change(b);assert.throws(()=>validateBackup(b,'shop',columns));
 }
});
test('reject row ownership, counts, duplicate IDs and injected columns',()=>{
 for (const change of [b=>b.data.products[0].tenant_id='other',b=>b.counts.products=2,b=>{b.data.products.push({...b.data.products[0]});b.counts.products=2;},b=>b.data.products[0]['id"; DROP TABLE users; --']='x']) {
  const b=body();b.data.products=[{id:'p',tenant_id:'shop',name:'gold'}];b.counts.products=1;change(b);assert.throws(()=>validateBackup(b,'shop',columns));
 }
});
test('v1 warns about missing tables and remains supported',()=>{
 const b=body();b.version=1;delete b.data.gold_orders;assert.match(validateBackup(b,'shop',columns)[0],/gold_orders/);
});
test('restore uses one transaction and propagates failure instead of success',async()=>{
 const b=body();b.data.products=[{id:'p',tenant_id:'shop',name:'gold'}];b.counts.products=1;
 const pending=[];let transactions=0;
 const sql=(query,params)=>{
  if(query.includes('information_schema.columns')) return Promise.resolve([...columns].flatMap(([table_name,cols])=>[...cols].map(column_name=>({table_name,column_name}))));
  if(query.includes('information_schema.table_constraints')) return Promise.resolve([]);
  const statement={query,params};pending.push(statement);return statement;
 };
 sql.transaction=async queries=>{transactions++;assert.equal(queries.length,pending.length);assert.ok(queries.some(q=>q.query.includes('ON CONFLICT')));throw new Error('simulated failure');};
 await assert.rejects(restoreBackup(sql,'shop',b),/simulated failure/);assert.equal(transactions,1);
});
