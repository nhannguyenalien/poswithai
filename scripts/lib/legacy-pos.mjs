import { createHash } from 'node:crypto';
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const legacyId = (tenant, source, kind, id) => 'legacy_' + digest([tenant, source, kind, String(id)]).slice(0,40);
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj?.[k] != null).map(k => [k,obj[k]]));
const contactKeys = ['id','name','supplier_business_name','mobile','email','tax_number','address_line_1','address_line_2','city','state','country','landmark'];
const transactionKeys = ['id','type','status','payment_status','invoice_no','ref_no','transaction_date','total_before_tax','tax_amount','discount_type','discount_amount','shipping_charges','round_off_amount','final_total','additional_notes','staff_note','standard','final_weight','gold_price','gold_paid','wages_paid','wages_debt_old','gold_debt_old','last_debt_gold','last_debt_wages','total_amount_recovered','Key','InvNo','InvTemplate','InvSerial','InvID','electronic_bill_id'];
// hvht thường để trống cột name; tên thật nằm ở first_name hoặc supplier_business_name.
export const displayName = c => String(c?.name||'').trim() || [c?.prefix,c?.first_name,c?.middle_name,c?.last_name].filter(Boolean).join(' ').trim() || String(c?.supplier_business_name||'').trim();
export function prepareLegacy(source, tenant, sourceName, businessId) {
  if (!tenant || !sourceName || !businessId) throw new Error('Missing destination or source identity');
  if (!source.business?.some(b => String(b.id) === String(businessId))) throw new Error('Source business mismatch');
  const contacts = new Map(source.contacts.map(c => [String(c.id),c]));
  const group = rows => {const m = new Map(); for(const row of rows || []) {const k=String(row.transaction_id);if(!m.has(k))m.set(k,[]);m.get(k).push(row);}return m;};
  const lines=group(source.lines), buys=group(source.buy_lines), payments=group(source.payments);
  const seen=new Set();
  const invoices=source.transactions.map(t=>{
    if(String(t.business_id)!==String(businessId)) throw new Error('Mixed source businesses');
    if(seen.has(String(t.id)))throw new Error('Duplicate source invoice');seen.add(String(t.id));
    if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t.transaction_date))throw new Error('Invalid invoice date');
    if(!Number.isFinite(Number(t.final_total)))throw new Error('Invalid invoice total');
    const contact=contacts.get(String(t.contact_id));
    const customer=pick(contact,contactKeys);
    customer.name=displayName(contact);
    const payload={transaction:pick(t,transactionKeys),customer,lines:lines.get(String(t.id))||[],buy_lines:buys.get(String(t.id))||[],payments:(payments.get(String(t.id))||[]).map(p=>pick(p,['id','amount','method','paid_on','payment_ref_no','is_return','note']))};
    // A draft fkey alone is NOT evidence of a published VAT invoice.
    const issued=!!(t.electronic_bill_id != null && t.Key && Number(t.InvNo) > 0 && t.InvSerial);
    return {id:legacyId(tenant,sourceName,'invoice',t.id),source_id:String(t.id),invoice_number:t.invoice_no||t.ref_no||String(t.id),invoice_date:t.transaction_date.replace(' ','T')+'+07:00',type:t.type,total:String(t.final_total),customer_name:customer.name||'',vat_number:issued?String(t.InvNo):null,vat_serial:issued?t.InvSerial:null,vat_template:issued?t.InvTemplate:null,vat_fkey:issued?t.Key:null,payload,source_hash:digest(payload)};
  });
  const productMap=new Map(source.products.map(p=>[String(p.id),p]));
  const products=source.variations.map(v=>{
    const p=productMap.get(String(v.product_id));
    if(!p || String(p.business_id)!==String(businessId))throw new Error('Product scope mismatch');
    const brand=source.brands?.find(b=>String(b.id)===String(p.brand_id));
    const payload={...pick(p,['name','sku','weight','seed_weight','golden_age','description','basic','origin','barcode_type']),barcode:v.sub_sku||p.sku,making_fee:v.default_sell_price,producer:brand?.name||'',producer_address:brand?.address||''};
    return {id:legacyId(tenant,sourceName,'product',v.id),source_id:String(v.id),name:p.name,sku:v.sub_sku||p.sku||'',payload,source_hash:digest(payload)};
  });
  return {invoices,products};
}
