import { getDb,json,errorJson,handleOptions } from '../../../_db.js';
import { requireAuth } from '../../../_auth.js';
export async function onRequest(context) {
 const preflight=handleOptions(context.request);if(preflight)return preflight;
 const auth=await requireAuth(context);if(auth instanceof Response)return auth;
 const sql=getDb(context.env);
 if(context.request.method==='DELETE') {
  const deleted=await sql`DELETE FROM gold_sales_documents WHERE id=${context.params.id} AND tenant_id=${auth.tenantId} AND status='draft' AND fkey IS NULL RETURNING id`;
  if(deleted.length)return json({success:true});
  const [existing]=await sql`SELECT id FROM gold_sales_documents WHERE id=${context.params.id} AND tenant_id=${auth.tenantId}`;
  return existing?errorJson('Chỉ được xóa phiếu chưa phát hành và chưa có mã Mắt Bão. Phiếu đang phát hành hoặc cần đối soát không thể xóa.',409):errorJson('Không tìm thấy hóa đơn',404);
 }
 if(context.request.method!=='GET')return errorJson('Method not allowed',405);
 const [document]=await sql`SELECT * FROM gold_sales_documents WHERE id=${context.params.id} AND tenant_id=${auth.tenantId}`;
 return document?json({document}):errorJson('Không tìm thấy hóa đơn',404);
}
