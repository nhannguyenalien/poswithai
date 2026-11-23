import { getDb,json,errorJson,handleOptions } from '../../_db.js';
import { requireAuth } from '../../_auth.js';
export async function onRequest(context){
 const preflight=handleOptions(context.request);if(preflight)return preflight;
 const auth=await requireAuth(context);if(auth instanceof Response)return auth;
 if(context.request.method!=='GET')return errorJson('Method not allowed',405);
 const sql=getDb(context.env),p=new URL(context.request.url).searchParams;
 const q=(p.get('q')||'').slice(0,150),ids=(p.get('ids')||'').split(',').filter(Boolean).slice(0,100);
 const items=ids.length?await sql`SELECT id,name,sku,payload FROM legacy_products WHERE tenant_id=${auth.tenantId} AND id=ANY(${ids}) ORDER BY name,id`:await sql`SELECT id,name,sku FROM legacy_products WHERE tenant_id=${auth.tenantId} AND (${!q} OR name ILIKE ${'%'+q+'%'} OR sku ILIKE ${'%'+q+'%'}) ORDER BY name,id LIMIT 100`;
 return json({items});
}
