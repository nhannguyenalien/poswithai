import { getDb,json,errorJson,handleOptions } from '../../_db.js';
import { requireAuth } from '../../_auth.js';
export async function onRequest(context){
 const preflight=handleOptions(context.request);if(preflight)return preflight;
 const auth=await requireAuth(context);if(auth instanceof Response)return auth;
 if(context.request.method!=='GET')return errorJson('Method not allowed',405);
 const sql=getDb(context.env);const [invoice]=await sql`SELECT * FROM legacy_invoices WHERE tenant_id=${auth.tenantId} AND id=${context.params.id}`;
 return invoice?json({invoice}):errorJson('Không tìm thấy hóa đơn',404);
}
