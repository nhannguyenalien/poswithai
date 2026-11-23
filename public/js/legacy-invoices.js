import { api } from './api.js?v=20261124c';
import { requireLogin } from './auth.js';
import { initSidebar } from './sidebar.js?v=20261124c';
requireLogin();initSidebar();
const $=id=>document.getElementById(id), money=v=>Number(v||0).toLocaleString('vi-VN'), types={sell:'Bán',buy:'Mua',buysell:'Mua–bán'};
let page=1,sequence=0;
function cell(row,text){const td=document.createElement('td');td.textContent=text??'';row.append(td);return td;}
async function load(){
 const seq=++sequence; $('message').textContent='Đang tải…';
 try{const data=await api.get('/api/legacy-invoices?'+new URLSearchParams({q:$('search').value,vat:$('vat').checked?'1':'0',page}));if(seq!==sequence)return;
 $('rows').replaceChildren();for(const i of data.items){const tr=document.createElement('tr'),button=document.createElement('button');button.className='btn btn-link p-0';button.textContent=i.invoice_number;button.onclick=()=>detail(i.id);cell(tr,'').append(button);cell(tr,new Date(i.invoice_date).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}));cell(tr,types[i.type]||i.type);cell(tr,i.customer_name);cell(tr,money(i.total));cell(tr,i.vat_number?`${i.vat_serial} / ${i.vat_number}`:'—');$('rows').append(tr);}
 $('message').textContent=`${data.summary.count} chứng từ • ${data.summary.vat_count} có thông tin VAT`;$('page').textContent=`Trang ${page}`;$('prev').disabled=page===1;$('next').disabled=page*data.limit>=data.summary.count;
 }catch(e){$('message').textContent=e.message;}
}
function line(parent,text,tag='p'){const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;}
async function detail(id){try{const {invoice:i}=await api.get('/api/legacy-invoices/'+encodeURIComponent(id)),d=$('detail'),p=i.payload;d.replaceChildren();d.hidden=false;
 line(d,`Chứng từ ${i.invoice_number}`,'h2');line(d,`${i.customer_name} • ${types[i.type]||i.type} • Tổng tiền: ${money(i.total)} đ`);
 {const dossierBtn=line(d,'📁 Hồ sơ giấy tờ','button');dossierBtn.className='btn mb-2';dossierBtn.onclick=()=>window.openDossierFor('legacy_invoice',id,dossierBtn);}
 for(const [title,items]of [['Hàng bán',p.lines],['Vàng mua vào',p.buy_lines]]){if(!items?.length)continue;line(d,title,'h3');const table=document.createElement('table');table.className='table';const head=table.createTHead().insertRow();for(const name of ['Mặt hàng','Số lượng','KLT (ly)','Hột (ly)','Tuổi vàng','Đơn giá / chỉ']){const th=document.createElement('th');th.textContent=name;head.append(th);}const body=table.createTBody();for(const item of items){const r=body.insertRow();for(const val of [item.product_name||item.name||item.sectors||'Vàng',item.quantity??'—',item.total_weight??item.weight??'—',item.weight_seed??item.seed_weight??'—',item.golden_age??item.product_golden_age??'—',money(item.price)])cell(r,val);}d.append(table);}
 line(d,'Thanh toán','h3');for(const payment of p.payments||[])line(d,`${payment.paid_on||''} • ${payment.method||''}: ${money(payment.amount)} đ${payment.is_return?' (hoàn trả)':''}`);
 if(p.transaction.additional_notes)line(d,p.transaction.additional_notes);
 if(i.vat_number){line(d,`VAT: ${i.vat_serial} / ${i.vat_number} • Mẫu ${i.vat_template}`);const btn=line(d,'Mở PDF VAT','button');btn.className='btn btn-primary';btn.onclick=async()=>{btn.disabled=true;try{const {url}=await api.get('/api/legacy-invoices/'+encodeURIComponent(id)+'/pdf');const a=line(d,'Mở hóa đơn PDF','a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';}catch(e){line(d,e.message);}finally{btn.disabled=false;}};}
 d.scrollIntoView({behavior:'smooth',block:'start'});
 }catch(e){$('message').textContent=e.message;}}
$('filters').onsubmit=e=>{e.preventDefault();page=1;load();};$('prev').onclick=()=>{page--;load();};$('next').onclick=()=>{page++;load();};load();
