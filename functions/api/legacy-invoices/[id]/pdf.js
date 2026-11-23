import { getDb, json, errorJson, handleOptions } from '../../../_db.js';
import { requireAuth } from '../../../_auth.js';
import { downloadPdf } from '../../../_einvoice/matbao.js';
export async function onRequest(context) {
  const preflight=handleOptions(context.request); if(preflight)return preflight;
  const auth=await requireAuth(context); if(auth instanceof Response)return auth;
  if(context.request.method!=='GET')return errorJson('Method not allowed',405);
  const sql=getDb(context.env);
  const [invoice]=await sql`SELECT vat_number,vat_fkey,vat_serial,vat_template FROM legacy_invoices WHERE tenant_id=${auth.tenantId} AND id=${context.params.id}`;
  if(!invoice)return errorJson('Không tìm thấy chứng từ',404);
  if(!invoice.vat_number||!invoice.vat_fkey)return errorJson('Chứng từ chưa có hóa đơn VAT đã phát hành',409);
  const rows=await sql`SELECT key,value FROM settings WHERE tenant_id=${auth.tenantId} AND key IN ('einvoice_provider','einvoice_base_url','einvoice_username','einvoice_password')`;
  const s=Object.fromEntries(rows.map(r=>[r.key,r.value]));
  if(s.einvoice_provider!=='matbao'||!s.einvoice_username||!s.einvoice_password)return errorJson('Chưa cấu hình tài khoản Mắt Bão của cửa hàng',409);
  try {
    const url=await downloadPdf({base_url:s.einvoice_base_url,username:s.einvoice_username,password:s.einvoice_password,pattern:invoice.vat_template,serial:invoice.vat_serial},invoice.vat_fkey);
    if(!url||new URL(url).protocol!=='https:')return errorJson('Nhà cung cấp chưa trả về đường dẫn PDF hợp lệ',502);
    return json({url});
  } catch {return errorJson('Không tải được PDF từ Mắt Bão. Kiểm tra cấu hình kết nối và thử lại.',502);}
}
