// Opt-in integration check in an isolated schema; never restores public business rows.
import { neon } from '@neondatabase/serverless';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { buildBackup } from '../functions/api/backup/export.js';
import { restoreBackup } from '../functions/api/backup/import.js';
import { BACKUP_TABLES } from '../functions/api/backup/_tables.js';
const sql=neon(readFileSync(process.env.BACKUP_TEST_URL_FILE,'utf8').trim());
const tenant=process.env.BACKUP_TEST_TENANT;
if(!tenant) throw new Error('BACKUP_TEST_TENANT required');
const schema='backup_verify_'+Date.now();
const names=['tenants','users',...BACKUP_TABLES.map(t=>t.name)];
const backup=await buildBackup(sql,tenant);
try {
 await sql(`CREATE SCHEMA ${schema}`);
 await sql.transaction(names.map(name=>sql(`CREATE TABLE ${schema}."${name}" (LIKE public."${name}" INCLUDING ALL)`)));
 await sql.transaction([
  sql(`INSERT INTO ${schema}.tenants SELECT * FROM public.tenants WHERE id=$1`,[tenant]),
  sql(`INSERT INTO ${schema}.roles SELECT * FROM public.roles WHERE tenant_id=$1`,[tenant]),
  sql(`INSERT INTO ${schema}.users SELECT * FROM public.users WHERE tenant_id=$1`,[tenant])
 ]);
 const constraints=await sql(`SELECT c.conname, t.relname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND c.contype='f'`);
 const setPath=()=>sql(`SET LOCAL search_path TO ${schema}, public`);
 await sql.transaction([setPath(),...constraints.filter(c=>names.includes(c.relname)).map(c=>sql(`ALTER TABLE ${schema}."${c.relname}" ADD CONSTRAINT "${c.conname}" ${c.def.replaceAll('REFERENCES public.',`REFERENCES ${schema}.`)}`))]);
 const isolated=(q,p)=>sql(q,p);
 isolated.transaction=queries=>sql.transaction([setPath(),...queries]);
 const result=await restoreBackup(isolated,tenant,backup);
 assert.equal(result.restored,true);
 for(const t of BACKUP_TABLES) {
  const [count]=await sql(`SELECT count(*)::int AS n FROM ${schema}."${t.name}"`);
  assert.equal(count.n,backup.counts[t.name],t.name);
 }
 await restoreBackup(isolated,tenant,backup); // repeat import is idempotent
 const invalid=structuredClone(backup);
 invalid.data.categories[0].name='ROLLBACK SENTINEL';
 invalid.data.gold_order_items[0].order_id='missing-parent';
 await assert.rejects(restoreBackup(isolated,tenant,invalid));
 const [category]=await sql(`SELECT name FROM ${schema}.categories WHERE id=$1`,[invalid.data.categories[0].id]);
 assert.equal(category.name,backup.data.categories[0].name);
 await sql(`INSERT INTO ${schema}.tenants (id,name,slug,created_at,updated_at) VALUES ('other-shop','Test','backup-test-other','now','now')`);
 await sql(`INSERT INTO ${schema}.categories SELECT (jsonb_populate_record(NULL::${schema}.categories,to_jsonb(c) || '{"id":"foreign-category","tenant_id":"other-shop","parent_id":null}'::jsonb)).* FROM ${schema}.categories c LIMIT 1`);
 const crossTenant=structuredClone(backup);
 crossTenant.data.categories[0].parent_id='foreign-category';
 await assert.rejects(restoreBackup(isolated,tenant,crossTenant));
 const [unchanged]=await sql(`SELECT parent_id FROM ${schema}.categories WHERE id=$1`,[crossTenant.data.categories[0].id]);
 assert.equal(unchanged.parent_id,backup.data.categories[0].parent_id);
 const collision=structuredClone(backup);
 collision.data.categories[0].id='foreign-category';
 await assert.rejects(restoreBackup(isolated,tenant,collision));
 console.log(JSON.stringify({restored:true,repeatImport:true,rollbackVerified:true,crossTenantReferenceBlocked:true,crossTenantIdBlocked:true,tables:BACKUP_TABLES.length,rows:Object.values(backup.counts).reduce((a,b)=>a+b,0),goldOrders:backup.counts.gold_orders,goldOrderItems:backup.counts.gold_order_items}));
 if(process.env.BACKUP_TEST_OUTPUT) writeFileSync(process.env.BACKUP_TEST_OUTPUT,JSON.stringify(backup,null,2),{mode:0o600});
} finally { await sql(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
