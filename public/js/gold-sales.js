import { api } from './api.js?v=20261124c';
import { requireLogin } from './auth.js';
import { initSidebar } from './sidebar.js?v=20261201d';
import { attachCustomerSearch, singleFlight } from './customer-search.js?v=20261202a';
import { calculateGoldSale } from './gold-sales-calculation.js';
requireLogin();initSidebar();
const $=id=>document.getElementById(id),money=n=>Number(n).toLocaleString('vi-VN',{maximumFractionDigits:3});
const status={draft:'Chưa phát hành',issuing:'Đang phát hành — không gửi lại',issued:'Đã phát hành',uncertain:'Cần đối soát Mắt Bão'};
let page=1,saveId=crypto.randomUUID(),busy=false;
function el(tag,text,parent,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;}
function button(text,parent,action,cls='btn'){const b=el('button',text,parent,cls);b.type='button';b.onclick=action;return b;}
function addLine(data={}){
 const tr=el('tr',null,$('lines'));
 if(data.variantId)tr.dataset.variantId=data.variantId;
 for(const key of ['name','goldAge','quantity','gross','stone','goldPrice','fee','discount','mode','total']){
  const td=el('td',null,tr);let input;
  if(key==='mode'){input=el('select',null,td,'form-select');for(const [value,label]of [['forward','Tính xuôi'],['reverse','Tính ngược']]){const o=el('option',label,input);o.value=value;}}
  else {input=el('input',null,td,'form-control');input.type=['name','goldAge'].includes(key)?'text':'number';if(input.type==='number'){input.min='0';input.step=key==='quantity'?'1':'any';}}
  if(key==='name'&&data.variantId)input.readOnly=true;
  input.dataset.key=key;input.setAttribute('aria-label',key);input.value=data[key]??(key==='quantity'?1:key==='mode'?'forward':['name','goldAge'].includes(key)?'':0);input.oninput=recalculate;
 }
 button('Xóa',el('td',null,tr),()=>{tr.remove();recalculate();},'btn btn-outline-danger');recalculate();
}
function inputData(){const buyer={};for(const key of ['name','phone','company','taxCode','idCard','address'])buyer[key]=$('buyer-'+key)?.value||'';return {kind:$('kind').value,buyer,reference:$('reference').value,note:$('note').value,processingDescription:$('processing-description').value,items:[...$('lines').children].map(tr=>({...Object.fromEntries([...tr.querySelectorAll('[data-key]')].map(i=>[i.dataset.key,i.value])),variantId:tr.dataset.variantId}))};}
function recalculate(){
 $('processing-description-field').classList.toggle('d-none', $('kind').value !== 'processing');
 for(const tr of $('lines').children){const get=k=>tr.querySelector(`[data-key="${k}"]`),reverse=get('mode').value==='reverse',processing=$('kind').value==='processing';get('total').readOnly=!reverse;get('goldPrice').readOnly=processing||reverse;get('fee').readOnly=processing&&reverse;}
 try{const calc=calculateGoldSale(inputData());$('calculation').textContent='Tổng tiền: '+money(calc.total)+' đ';[...$('lines').children].forEach((tr,i)=>{for(const key of ['total','goldPrice','fee']){const input=tr.querySelector(`[data-key="${key}"]`);if(input.readOnly)input.value=calc.items[i][key];}});}catch(e){$('calculation').textContent=e.message;}
}
async function scanItem(){
 const field=$('scan-code'), feedback=$('scan-message'), scanButton=$('scan-add');
 const code=field.value.trim();
 if(!code||scanButton.disabled)return;
 scanButton.disabled=true;
 const currentSaveId=saveId;
 try{
  const {variant}=await api.get('/api/gold/sales?scan='+encodeURIComponent(code));
  if(currentSaveId!==saveId||$('editor').hidden)return;
  const blank=[...$('lines').children].find(row=>!row.dataset.variantId&&
    [...row.querySelectorAll('[data-key]')].every(input=>
      input.value===({quantity:'1',mode:'forward',name:'',goldAge:''}[input.dataset.key]??'0')));
  blank?.remove();
  const name=variant.name.toLowerCase().endsWith(variant.sku.toLowerCase())?variant.name:variant.name+' '+variant.sku;
  addLine({name,variantId:variant.id,fee:$('kind').value==='retail'&&variant.product_type!=='gold'?variant.price:0});
  field.value='';
  feedback.textContent='Đã thêm '+variant.sku;
 }catch(e){feedback.textContent=e.message;}
 finally{scanButton.disabled=false;field.focus();field.select();}
}
$('scan-add').onclick=scanItem;
$('scan-code').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void scanItem();}};
const buyerName = $('buyer-name');
const buyerResults = $('buyer-results');
const buyerNotice = $('buyer-message');
const buyerAdd = $('buyer-add');
let selectedBuyer = null;

function fillBuyer(customer, company = customer.is_business ? customer.name : '') {
 const fields = { name: customer.name, phone: customer.phone, company,
  taxCode: customer.tax_code, idCard: customer.id_card, address: customer.address };
 for (const [key, value] of Object.entries(fields)) $('buyer-'+key).value = value ?? '';
 selectedBuyer = customer;
 buyerAdd.disabled = true;
 buyerResults.classList.add('d-none');
}

attachCustomerSearch({
 input: buyerName, list: buyerResults,
 onSelect(customer) {
  fillBuyer(customer);
  buyerNotice.textContent = 'Đã chọn khách hàng có sẵn.';
 },
 onType() {
  if (selectedBuyer) {
   for (const key of ['phone', 'company', 'taxCode', 'idCard', 'address']) $('buyer-'+key).value = '';
  }
  selectedBuyer = null;
  buyerAdd.disabled = false;
  buyerNotice.textContent = '';
 },
});
buyerName.addEventListener('keydown', event => {
 if (event.key === 'Enter') event.preventDefault();
});
buyerName.addEventListener('blur', () => buyerResults.classList.add('d-none'));
const addBuyer = singleFlight(buyerAdd, async () => {
 const { buyer } = inputData();
 if (!buyer.name.trim()) {
  buyerNotice.textContent = 'Nhập tên và thông tin khách hàng rồi bấm thêm.';
  buyerName.focus();
  return;
 }
 const currentSaveId = saveId;
 const customerData = { name: buyer.name, phone: buyer.phone, address: buyer.address,
  id_card: buyer.idCard, tax_code: buyer.taxCode, is_business: Boolean(buyer.company.trim()) };
 try {
  const customer = await api.post('/api/customers', customerData);
  if (saveId !== currentSaveId || $('editor').hidden) return;
  if (JSON.stringify(buyer) !== JSON.stringify(inputData().buyer)) {
   buyerNotice.textContent = 'Đã lưu hồ sơ khách hàng. Tìm theo tên để chọn lại.';
   return;
  }
  fillBuyer(customer, customer.existing ? undefined : buyer.company);
  buyerNotice.textContent = customer.existing ? 'Đã chọn hồ sơ khách hàng có sẵn.' : 'Đã thêm vào danh sách khách hàng.';
 } catch (error) {
  if (saveId === currentSaveId) buyerNotice.textContent = error.message;
 }
});

buyerAdd.onclick = async () => {
 await addBuyer();
 buyerAdd.disabled = Boolean(selectedBuyer);
};

function newDocument(){saveId=crypto.randomUUID();$('form').reset();selectedBuyer=null;buyerAdd.disabled=false;buyerNotice.textContent='';buyerResults.classList.add('d-none');$('scan-message').textContent='';$('lines').replaceChildren();$('editor').hidden=false;$('detail').hidden=true;addLine();$('editor').scrollIntoView({behavior:'smooth'});}
async function load(){try{const data=await api.get('/api/gold/sales?page='+page);$('documents').replaceChildren();for(const doc of data.items){const tr=el('tr',null,$('documents'));button(doc.number,el('td',null,tr),()=>show(doc.id),'btn btn-link p-0');for(const value of [doc.kind==='processing'?'Gia công':'Bán lẻ',doc.customer_name||'Khách lẻ',money(doc.total),status[doc.status],doc.einvoice_number||'—'])el('td',value,tr);}$('page').textContent='Trang '+page;$('prev').disabled=page===1;$('next').disabled=data.items.length<50;}catch(e){$('message').textContent=e.message;}}
function renderLines(parent,items){const table=el('table',null,el('div',null,parent,'table-responsive'),'table');const head=el('tr',null,el('thead',null,table));for(const h of ['Nội dung','ĐVT','Số lượng','Đơn giá','Thành tiền'])el('th',h,head);const body=el('tbody',null,table);for(const item of items){const row=el('tr',null,body);for(const v of [item.name,item.unit,money(item.quantity),money(item.price),money(item.total)])el('td',v,row);}}
async function show(id){try{
 const {document:doc}=await api.get('/api/gold/sales/'+id);$('editor').hidden=true;$('detail').hidden=false;$('document').replaceChildren();$('preview').replaceChildren();$('actions').replaceChildren();
 const d=$('document');el('h2',doc.number+' · '+(doc.kind==='processing'?'Gia công':'Bán lẻ'),d);el('p',(doc.input.buyer.name||'Khách lẻ')+(doc.input.buyer.company?' · '+doc.input.buyer.company:'')+' · MST: '+(doc.input.buyer.taxCode||'—')+' · CCCD: '+(doc.input.buyer.idCard||'—'),d);el('p',doc.input.buyer.address||'',d);el('p','Phiếu gốc: '+(doc.input.reference||'—')+' · '+status[doc.status],d);
 if(doc.input.processingDescription)el('p',doc.input.processingDescription,d);
 renderLines(d,doc.calculation.items.map(i=>({name:i.name+(i.goldAge?' (Vàng '+i.goldAge+')':''),unit:i.unit,quantity:i.invoiceQuantity,price:i.price,total:i.total})));
 el('p','Tổng tiền: '+money(doc.total)+' đ',d,'fw-bold');el('p',doc.input.note||'',d);
 if(doc.kind==='processing')el('p','Vàng nhận/giao đối chiếu: '+money(doc.calculation.items.reduce((s,i)=>s+i.weight,0))+' chỉ. Giá trị hóa đơn chỉ gồm tiền công sau giảm giá.',d);
 button('In phiếu', $('actions'),()=>window.print());
 if(doc.status==='draft'&&!doc.fkey)button('Xóa hóa đơn',$('actions'),async()=>{
  if(busy||!window.confirm('Xóa phiếu '+doc.number+'? Thao tác này không thể hoàn tác.'))return;
  busy=true;
  try{await api.delete('/api/gold/sales/'+doc.id);$('detail').hidden=true;$('message').textContent='Đã xóa phiếu '+doc.number;await load();}
  catch(e){$('message').textContent=e.message;}
  finally{busy=false;}
 },'btn btn-outline-danger');

 if(doc.status==='draft')button('Xem trước hóa đơn điện tử',$('actions'),()=>preview(doc),'btn btn-primary');
 if(doc.status==='issued'&&doc.kind==='retail')button('Đối chiếu xuất kho',$('actions'),()=>previewStock(doc),'btn btn-outline-primary');
 if(doc.status==='issued'){el('p','Số HĐ điện tử: '+doc.einvoice_number,d);button('Mở PDF Mắt Bão',$('actions'),async()=>{try{const r=await api.post('/api/gold/sales/'+id+'/einvoice',{action:'pdf'});const a=el('a','Mở PDF hóa đơn',$('actions'),'btn btn-primary');a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';}catch(e){$('message').textContent=e.message;}});}
 if(doc.status==='uncertain'&&doc.fkey){button('Đối soát Mắt Bão',$('actions'),async()=>{try{const r=await api.post('/api/gold/sales/'+id+'/einvoice',{action:'lookup'});$('message').textContent=r.invoice?('Kết quả Mắt Bão: '+JSON.stringify(r.invoice)):'Chưa thấy hóa đơn trên Mắt Bão cho mã '+doc.fkey;}catch(e){$('message').textContent=e.message;}},'btn btn-outline-warning');}
 if(doc.error)el('p',doc.error,d,'text-danger');if(doc.fkey)el('p','Mã tra cứu Mắt Bão: '+doc.fkey,d);
 $('detail').scrollIntoView({behavior:'smooth'});
 }catch(e){$('message').textContent=e.message;}}
async function previewStock(doc){
 const path='/api/gold/sales/'+doc.id+'/stock', panel=$('preview');
 panel.replaceChildren();
 try{
  const result=await api.get(path);
  el('h3',result.recorded?'Đã ghi xuất kho':'Xác nhận xuất kho',panel);
  const list=el('ul',null,panel);
  for(const item of result.items)el('li',item.sku+' · '+item.quantity+' món',list);
  if(result.recorded)return;
  const label=el('label',null,panel,'form-check mb-3');
  const check=el('input',null,label,'form-check-input');check.type='checkbox';
  el('span','Tôi đã đối chiếu các mã hàng và xác nhận giao dịch này chưa được trừ qua đơn POS hoặc phiếu kho khác.',label,'form-check-label');
  const submit=button('Ghi xuất kho',panel,async()=>{
   submit.disabled=true;
   try{
    await api.post(path,{confirm:check.checked,items:result.items});
    await previewStock(doc);
   }catch(e){$('message').textContent=e.message;submit.disabled=!check.checked;}
  },'btn btn-primary');
  submit.disabled=true;
  check.onchange=()=>{submit.disabled=!check.checked;};
 }catch(e){el('p',e.message,panel,'text-danger');}
}
async function preview(doc){try{
 const data=await api.get('/api/gold/sales/'+doc.id+'/einvoice');const p=$('preview');p.replaceChildren();el('h3','Kiểm tra trước khi phát hành',p);el('p',`Mắt Bão · Mẫu ${data.pattern} · Ký hiệu ${data.serial} · Ngày ${data.payload.arisingDate}`,p);el('p',`Người mua: ${data.payload.buyerName}${data.payload.buyerCompany?' · Đơn vị: '+data.payload.buyerCompany:''}${data.payload.buyerTaxCode?' · MST: '+data.payload.buyerTaxCode:''}${data.payload.buyerIdCard?' · CCCD: '+data.payload.buyerIdCard:''}`,p);el('p','Mẫu số 2 đang dùng tại POS cũ: giữ nguyên tổng tiền, không tự cộng thêm 10% tiền công. Đơn giá đã gồm phần giảm giá của từng dòng.',p);renderLines(p,data.payload.products);el('p',data.payload.amountInWords,p);const label=el('label',null,p,'form-check mb-3');const check=el('input',null,label,'form-check-input');check.type='checkbox';el('span','Tôi đã kiểm tra người mua, mặt hàng và tổng '+money(data.payload.amount)+' đ; phát hành hóa đơn thật.',label,'form-check-label');
 const b=button('Phát hành hóa đơn điện tử',p,async()=>{if(busy||!check.checked)return;busy=true;b.disabled=true;try{const [d,m,y]=data.payload.arisingDate.split('/');await api.post('/api/gold/sales/'+doc.id+'/einvoice',{confirm:true,amount:data.payload.amount,date:`${y}-${m}-${d}`,pattern:data.pattern,serial:data.serial});$('message').textContent='Đã phát hành hóa đơn.';}catch(e){$('message').textContent=e.message;}finally{busy=false;await show(doc.id);await load();}},'btn btn-success mb-3');b.disabled=true;check.onchange=()=>{b.disabled=!check.checked;};
 }catch(e){$('message').textContent=e.message;}}
$('form').onsubmit=async e=>{e.preventDefault();if(busy||$('scan-add').disabled)return;busy=true;$('save').disabled=true;try{const input=inputData();calculateGoldSale(input);const result=await api.post('/api/gold/sales',{...input,id:saveId});await show(result.document.id);await load();$('message').textContent='Đã lưu phiếu. Chưa phát hành hóa đơn điện tử.';}catch(e){$('message').textContent=e.message;}finally{busy=false;$('save').disabled=false;}};
$('new').onclick=newDocument;$('add').onclick=()=>addLine();$('kind').onchange=recalculate;$('prev').onclick=()=>{page--;load();};$('next').onclick=()=>{page++;load();};load();
