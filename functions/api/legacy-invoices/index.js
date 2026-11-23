import { getDb, json, errorJson, handleOptions } from '../../_db.js';
import { requireAuth } from '../../_auth.js';
export async function onRequest(context){
  const preflight=handleOptions(context.request);if(preflight)return preflight;
  const auth=await requireAuth(context);if(auth instanceof Response)return auth;
  if(context.request.method!=='GET')return errorJson('Method not allowed',405);
  const sql=getDb(context.env),p=new URL(context.request.url).searchParams;
  const q=(p.get('q')||'').slice(0,150),vat=p.get('vat')==='1';
  const page=Math.max(1,Math.min(100000,Number.parseInt(p.get('page')||'1')||1)),limit=50;
  const items=await sql`SELECT id,invoice_number,invoice_date,type,total,customer_name,vat_number,vat_serial FROM legacy_invoices WHERE tenant_id=${auth.tenantId} AND (${!vat} OR vat_number IS NOT NULL) AND (${!q} OR invoice_number ILIKE ${'%'+q+'%'} OR customer_name ILIKE ${'%'+q+'%'} OR vat_number ILIKE ${'%'+q+'%'}) ORDER BY invoice_date DESC,id DESC LIMIT ${limit} OFFSET ${(page-1)*limit}`;
  const [summary]=await sql`SELECT count(*)::int count,count(vat_number)::int vat_count FROM legacy_invoices WHERE tenant_id=${auth.tenantId} AND (${!vat} OR vat_number IS NOT NULL) AND (${!q} OR invoice_number ILIKE ${'%'+q+'%'} OR customer_name ILIKE ${'%'+q+'%'} OR vat_number ILIKE ${'%'+q+'%'})`;
  return json({items,summary,page,limit});
}
