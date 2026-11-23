// Run with production DATABASE_URL in the process environment. Defaults to dry-run.
// node scripts/import-legacy-pos.mjs snapshot.json tenant-id email source-name business-id [--apply]
import fs from 'node:fs';
import { neon } from '@neondatabase/serverless';
import { prepareLegacy } from './lib/legacy-pos.mjs';
const [file,tenant,email,sourceName,businessId,...flags]=process.argv.slice(2);
const snapshot=JSON.parse(fs.readFileSync(file,'utf8'));
const {invoices,products}=prepareLegacy(snapshot,tenant,sourceName,businessId);
const summary={invoices:invoices.length,vat:invoices.filter(i=>i.vat_number).length,products:products.length,byType:Object.fromEntries([...new Set(invoices.map(i=>i.type))].map(type=>[type,{count:invoices.filter(i=>i.type===type).length,total:invoices.filter(i=>i.type===type).reduce((s,i)=>s+Number(i.total),0)}]))};
console.log(JSON.stringify(summary,null,2));
if(!flags.includes('--apply')){console.log('Dry run only. No writes.');process.exit(0);}
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL required');
const sql=neon(process.env.DATABASE_URL);
const users=await sql`SELECT u.id FROM users u WHERE u.tenant_id=${tenant} AND lower(u.email)=lower(${email}) AND u.status='active'`;
if(users.length!==1)throw new Error('Destination email/tenant mismatch');
// Apply scripts/migrate_legacy_pos.sql through the deployment migration process first.
// One transaction: interruption cannot leave a partially imported shop.
const queries=[];
for(const i of invoices)queries.push(sql`INSERT INTO legacy_invoices(id,tenant_id,source,source_id,invoice_number,invoice_date,type,total,customer_name,vat_number,vat_serial,vat_template,vat_fkey,payload,source_hash)
VALUES(${i.id},${tenant},${sourceName},${i.source_id},${i.invoice_number},${i.invoice_date},${i.type},${i.total},${i.customer_name},${i.vat_number},${i.vat_serial},${i.vat_template},${i.vat_fkey},${JSON.stringify(i.payload)}::jsonb,${i.source_hash})
ON CONFLICT(tenant_id,source,source_id) DO UPDATE SET invoice_number=excluded.invoice_number,invoice_date=excluded.invoice_date,type=excluded.type,total=excluded.total,customer_name=excluded.customer_name,vat_number=excluded.vat_number,vat_serial=excluded.vat_serial,vat_template=excluded.vat_template,vat_fkey=excluded.vat_fkey,payload=excluded.payload,source_hash=excluded.source_hash,imported_at=now() WHERE legacy_invoices.source_hash<>excluded.source_hash`);
for(const p of products)queries.push(sql`INSERT INTO legacy_products(id,tenant_id,source,source_id,name,sku,payload,source_hash) VALUES(${p.id},${tenant},${sourceName},${p.source_id},${p.name},${p.sku},${JSON.stringify(p.payload)}::jsonb,${p.source_hash}) ON CONFLICT(tenant_id,source,source_id) DO UPDATE SET name=excluded.name,sku=excluded.sku,payload=excluded.payload,source_hash=excluded.source_hash,imported_at=now() WHERE legacy_products.source_hash<>excluded.source_hash`);
const settings={legacy_label_presets:JSON.stringify(snapshot.barcodes),legacy_shop_name:snapshot.business[0].name,legacy_shop_address:snapshot.locations.map(l=>[l.landmark,l.city,l.state].filter(Boolean).join(', ')).join('; ')};
for(const [key,value]of Object.entries(settings))queries.push(sql`INSERT INTO settings(id,tenant_id,key,value,updated_at) VALUES(${crypto.randomUUID()},${tenant},${key},${value},${new Date().toISOString()}) ON CONFLICT(tenant_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`);
await sql.transaction(queries);
const actual=await sql`SELECT type,count(*)::int count,sum(total)::text total,count(vat_number)::int vat FROM legacy_invoices WHERE tenant_id=${tenant} AND source=${sourceName} GROUP BY type ORDER BY type`;
if(actual.length!==Object.keys(summary.byType).length)throw new Error('Missing invoice groups after import');
if(actual.reduce((n,row)=>n+row.vat,0)!==summary.vat)throw new Error('VAT count reconciliation failed');
const productCounts=await sql`SELECT count(*)::int count FROM legacy_products WHERE tenant_id=${tenant} AND source=${sourceName}`;
if(productCounts[0].count!==summary.products)throw new Error('Product count reconciliation failed');
for(const row of actual){const expected=summary.byType[row.type];if(!expected||expected.count!==row.count||Number(row.total)!==expected.total)throw new Error('Post-import reconciliation failed');}
console.log('Committed and reconciled:',JSON.stringify(actual));
