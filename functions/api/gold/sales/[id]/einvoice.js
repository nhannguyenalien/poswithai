import { getDb,json,errorJson,handleOptions } from '../../../../_db.js';
import { requireAuth } from '../../../../_auth.js';
import { salesConfig,salesPayload,todayVietnam } from '../../../../_einvoice/gold-sales.js';
import { getFkey,issue,downloadPdf,lookup } from '../../../../_einvoice/matbao.js';
export async function onRequest(context) {
 const preflight=handleOptions(context.request);if(preflight)return preflight;
 const auth=await requireAuth(context);if(auth instanceof Response)return auth;
 const sql=getDb(context.env),id=context.params.id,tenant=auth.tenantId;
 const [doc]=await sql`SELECT * FROM gold_sales_documents WHERE id=${id} AND tenant_id=${tenant}`;
 if(!doc)return errorJson('Không tìm thấy hóa đơn',404);
 let config;
 try{config=await salesConfig(sql,tenant,doc.kind);}catch(e){return errorJson(e.message,422);}
 if(context.request.method==='GET')return json({payload:salesPayload(doc,todayVietnam()),pattern:config.pattern,serial:config.serial,status:doc.status});
 if(context.request.method!=='POST')return errorJson('Method not allowed',405);
 const body=await context.request.json().catch(()=>({}));
 if(body.action==='pdf') {
  if(doc.status!=='issued'||!doc.fkey)return errorJson('Chưa có hóa đơn đã phát hành',409);
  try{return json({url:await downloadPdf({...config,pattern:doc.provider_pattern,serial:doc.provider_serial},doc.fkey)});}catch{return errorJson('Chưa tải được PDF từ Mắt Bão',502);}
 }
 if(body.action==='lookup') {
  if(!doc.fkey)return errorJson('Hóa đơn chưa có mã tra cứu',409);
  try{return json({invoice:await lookup({...config,pattern:doc.provider_pattern||config.pattern,serial:doc.provider_serial||config.serial},doc.fkey)});}catch(e){return errorJson(e.message,502);}
 }
 if(body.confirm!==true || body.amount!==Number(doc.total) || body.date!==todayVietnam() || body.pattern!==config.pattern || body.serial!==config.serial)return errorJson('Hãy xem lại bản xem trước, tổng tiền, ngày phát hành và mẫu số trước khi xác nhận.',422);
 if(doc.status==='issued')return json({document:doc});
 const payload=salesPayload(doc,todayVietnam());
 const locked=await sql`UPDATE gold_sales_documents SET status='issuing',error=NULL WHERE id=${id} AND tenant_id=${tenant} AND status='draft' RETURNING id`;
 if(!locked.length)return errorJson('Hóa đơn đang phát hành hoặc cần đối soát. Không gửi lại để tránh trùng.',409);
 let publishStarted=false;
 try {
  const fkey=await getFkey(config);
  await sql`UPDATE gold_sales_documents SET fkey=${fkey},provider_pattern=${config.pattern},provider_serial=${config.serial},issued_date=${todayVietnam()} WHERE id=${id} AND tenant_id=${tenant}`;
  publishStarted=true;
  const result=await issue({...config,fkey},payload);
  const [document]=await sql`UPDATE gold_sales_documents SET status='issued',einvoice_number=${result.einvoice_number},pdf_url=${result.pdf_url},issued_at=now(),error=NULL WHERE id=${id} AND tenant_id=${tenant} RETURNING *`;
  return json({document});
 }catch(e){
  const status=publishStarted?'uncertain':'draft';
  const message=publishStarted?'Chưa xác nhận được kết quả phát hành. Tra cứu Mắt Bão theo mã đã lưu; không phát hành lại.':'Chưa lấy được mã phát hành từ Mắt Bão. Có thể thử lại.';
  await sql`UPDATE gold_sales_documents SET status=${status},error=${message} WHERE id=${id} AND tenant_id=${tenant}`;
  return errorJson(message,502);
 }
}
