import { getDb,json,errorJson,handleOptions } from '../../../_db.js';
import { findSaleVariants } from '../../../_gold-sales-stock.js';
import { requireAuth,requirePermission } from '../../../_auth.js';
import { calculateGoldSale,salesPayload,salesConfig,todayVietnam } from '../../../_einvoice/gold-sales.js';
export async function onRequest(context) {
 const preflight=handleOptions(context.request);if(preflight)return preflight;
 const auth=await requireAuth(context);if(auth instanceof Response)return auth;
 const sql=getDb(context.env),tenant=auth.tenantId;
 try {
  if(context.request.method==='GET') {
   const p=new URL(context.request.url).searchParams;
   if(p.has('scan')) {
    const allowed=await requirePermission(context,auth,'products.read');if(allowed instanceof Response)return allowed;
    const code=p.get('scan').trim();
    if(!code||code.length>250)return errorJson('Mã hàng không hợp lệ',422);
    const matches=await findSaleVariants(sql,tenant,code);
    if(matches.length!==1)return errorJson(matches.length?'Mã trùng nhiều mặt hàng':'Không tìm thấy mã '+code,422);
    return json({variant:matches[0]});
   }
   const page=Math.max(1,Math.min(100000,parseInt(p.get('page'))||1));
   const items=await sql`SELECT id,number,kind,total,status,einvoice_number,created_at,input->'buyer'->>'name' customer_name FROM gold_sales_documents WHERE tenant_id=${tenant} ORDER BY created_at DESC LIMIT 50 OFFSET ${(page-1)*50}`;
   return json({items,page});
  }
  if(context.request.method!=='POST')return errorJson('Method not allowed',405);
  const input=await context.request.json();
  if(JSON.stringify(input).length>100000)return errorJson('Dữ liệu quá lớn',413);
  const calculation=calculateGoldSale(input);
  const buyer={};for(const key of ['name','company','address','phone','taxCode','idCard'])buyer[key]=String(input.buyer?.[key]||'').trim().slice(0,500);
  const clean={kind:input.kind,items:calculation.items,buyer,note:String(input.note||'').slice(0,2000),reference:String(input.reference||'').slice(0,200)};
  if (input.kind === 'processing') clean.processingDescription = String(input.processingDescription ?? '').trim().slice(0, 250);
  if(input.kind==='retail' && input.items.some(item=>item.variantId)) {
   clean.stockLinks=await Promise.all(input.items.map(async item=>{
    if(!item.variantId)return null;
    const [variant]=await sql`SELECT id, sku FROM product_variants WHERE id=${item.variantId} AND tenant_id=${tenant}`;
    if(!variant)throw new Error('Mã hàng đã quét không còn trong kho');
    return variant;
   }));
  }
  if(input.preview) {
   const config=await salesConfig(sql,tenant,clean.kind);
   return json({calculation,payload:salesPayload({input:clean,number:'XEM TRƯỚC'},todayVietnam()),pattern:config.pattern,serial:config.serial});
  }
  const id=String(input.id||'');
  if(!/^[0-9a-f-]{36}$/i.test(id))return errorJson('Thiếu mã lưu hóa đơn',422);
  const number=(input.kind==='processing'?'GC-':'BL-')+todayVietnam().replaceAll('-','')+'-'+id.slice(0,8).toUpperCase();
  const rows=await sql`INSERT INTO gold_sales_documents(id,tenant_id,number,kind,input,calculation,total) VALUES(${id},${tenant},${number},${clean.kind},${JSON.stringify(clean)}::jsonb,${JSON.stringify(calculation)}::jsonb,${calculation.total}) ON CONFLICT(id) DO NOTHING RETURNING *`;
  if(rows.length)return json({document:rows[0]},201);
  const [existing]=await sql`SELECT * FROM gold_sales_documents WHERE id=${id} AND tenant_id=${tenant}`;
  const canonical = value => JSON.stringify(value, Object.keys(value).sort());
  if(!existing || JSON.stringify(calculateGoldSale(existing.input))!==JSON.stringify(calculation)
    || canonical(existing.input.buyer)!==canonical(clean.buyer)
    || JSON.stringify(existing.input.stockLinks?.map(link=>link?.id)||[])!==JSON.stringify(clean.stockLinks?.map(link=>link?.id)||[])
    || (existing.input.processingDescription || '') !== (clean.processingDescription || '')
    || existing.input.note!==clean.note || existing.input.reference!==clean.reference)
    return errorJson('Mã lưu đã được sử dụng với nội dung khác. Tải lại trang.',409);
  return json({document:existing});
 }catch(e){return errorJson(e.message,422);}
}
