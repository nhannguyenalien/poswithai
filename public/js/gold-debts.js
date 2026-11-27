import { api } from './api.js?v=20261124c';
import { requireLogin } from './auth.js';
import { initSidebar } from './sidebar.js?v=20261127a';
requireLogin(); initSidebar();

const $ = id => document.getElementById(id);
const LIMIT = 30;
const money = n => Math.abs(Number(n)).toLocaleString('vi-VN') + ' đ';
const gold = v => String(v).replace(/^-/, '').replace('.', ',') + ' chỉ';
// Số lẻ nhỏ hơn 0,001 chỉ coi như 0.
const sign = v => (Math.abs(Number(v)) < 0.001 ? 0 : (Number(v) < 0 ? -1 : 1));
const typeLabel = { retail: 'Bán lẻ', wholesale: 'Bán sỉ' };
let offset = 0, timer;

// Khách chưa có tên nhưng có MST: tra tên doanh nghiệp qua /api/tax-lookup (chỉ hiển thị, không ghi vào dữ liệu).
const taxCache = new Map();
function lookupTax(code) {
  if (!taxCache.has(code)) {
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem('tax:' + code)); } catch {}
    taxCache.set(code, cached ? Promise.resolve(cached) : api.get('/api/tax-lookup/' + encodeURIComponent(code))
      .then(d => { const v = { name: d.name, address: d.address }; try { sessionStorage.setItem('tax:' + code, JSON.stringify(v)); } catch {} return v; })
      .catch(() => null));
  }
  return taxCache.get(code);
}
async function resolveNames(customers, limit = 4) {
  const todo = customers.filter(c => !c.name?.trim() && c.tax_code);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, todo.length) }, async () => {
    while (i < todo.length) { const c = todo[i++]; const r = await lookupTax(c.tax_code); if (r?.name) { c.lookup_name = r.name; if (!c.address && r.address) c.address = r.address; } }
  }));
}

function el(tag, text, parent, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  parent?.append(n);
  return n;
}

// Dương = khách nợ tiệm (đỏ); âm = tiệm nợ khách (xanh).
function amountCell(parent, value, text) {
  const s = typeof value === 'number' ? Math.sign(value) : sign(value);
  const td = el('td', s === 0 ? '—' : text, parent, 'text-end ' + (s > 0 ? 'text-danger' : s < 0 ? 'text-success' : 'text-secondary'));
  if (s !== 0) el('div', s > 0 ? 'khách nợ' : 'tiệm nợ', td, 'small text-secondary');
}

function summaryCard(label, value, cls) {
  const col = el('div', null, $('summary'), 'col-6 col-md-4 col-lg');
  const body = el('div', null, el('div', null, col, 'card card-sm'), 'card-body');
  el('div', label, body, 'text-muted small');
  el('div', value, body, 'h3 mb-0 ' + cls);
}

async function toggleDetail(customer, row, btn) {
  const open = row.nextElementSibling?.dataset.detail === customer.id;
  if (open) { row.nextElementSibling.remove(); btn.textContent = 'Xem hóa đơn nợ'; return; }
  btn.disabled = true;
  try {
    const data = await api.get('/api/customers/' + customer.id + '/debt');
    const tr = document.createElement('tr'); tr.dataset.detail = customer.id;
    const td = el('td', null, tr); td.colSpan = 5;
    if (!data.orders.length && !data.adjustments.length) el('div', 'Không có hóa đơn nợ.', td, 'text-secondary');
    if (data.orders.length) {
      const table = el('table', null, el('div', null, td, 'table-responsive'), 'table table-sm');
      const head = el('tr', null, el('thead', null, table));
      for (const h of ['Hóa đơn', 'Loại', 'Ngày', 'Tổng', 'Đã trả', 'Nợ tiền', 'Nợ vàng 99']) el('th', h, head);
      const body = el('tbody', null, table);
      for (const o of data.orders) {
        const r = el('tr', null, body);
        const a = el('a', o.order_number, el('td', null, r));
        a.href = '/orders-list.html?open=' + encodeURIComponent(o.id) + '&include_quick=1'; a.target = '_blank'; a.rel = 'noopener';
        el('td', typeLabel[o.order_type] || o.order_type, r);
        el('td', new Date(o.created_at).toLocaleDateString('vi-VN'), r);
        el('td', money(o.total), r);
        el('td', money(o.paid), r);
        el('td', o.money_debt >= 10000 ? money(o.money_debt) + (o.money_debt_direction === 'shop_owes' ? ' (tiệm nợ)' : '') : '—', r);
        el('td', sign(o.gold_debt_99) ? gold(o.gold_debt_99) : '—', r);
      }
    }
    if (data.adjustments.length) {
      el('div', 'Điều chỉnh nhập tay', td, 'fw-bold mt-2');
      for (const a of data.adjustments) {
        const parts = [new Date(a.created_at).toLocaleDateString('vi-VN')];
        if (a.money_amount) parts.push((a.money_amount > 0 ? '+' : '−') + money(a.money_amount));
        if (sign(a.gold_amount_99)) parts.push((sign(a.gold_amount_99) > 0 ? '+' : '−') + gold(a.gold_amount_99));
        if (a.note) parts.push(a.note);
        el('div', parts.join(' · '), td, 'small');
      }
    }
    row.after(tr); btn.textContent = 'Ẩn';
  } catch (e) { $('message').textContent = e.message; }
  finally { btn.disabled = false; }
}

async function load() {
  $('message').textContent = '';
  const q = new URLSearchParams({ limit: LIMIT, offset, direction: $('direction').value });
  if ($('search').value.trim()) q.set('search', $('search').value.trim());
  try {
    const data = await api.get('/api/customers/debts?' + q);
    const s = data.summary, p = data.pagination;
    $('summary').replaceChildren();
    summaryCard('Khách nợ tiền', money(s.receivable_money), 'text-danger');
    summaryCard('Tiệm nợ khách (tiền)', money(s.payable_money), 'text-success');
    summaryCard('Khách nợ vàng 99', gold(s.receivable_gold_99 ?? '0'), 'text-danger');
    summaryCard('Tiệm nợ khách (vàng 99)', gold(s.payable_gold_99 ?? '0'), 'text-success');
    summaryCard('Số khách còn nợ', String(s.customer_count), '');
    $('debtors').replaceChildren();
    if (!data.customers.length) { const tr = el('tr', null, $('debtors')); const td = el('td', 'Không có khách nào còn nợ.', tr, 'text-secondary'); td.colSpan = 5; }
    for (const c of data.customers) {
      const tr = el('tr', null, $('debtors'));
      const nameTd = el('td', null, tr), nm = c.name?.trim();
      const top = el('div', null, nameTd);
      const nameEl = el('span', nm || 'Chưa có tên', top, nm ? 'fw-bold' : 'text-secondary');
      if (c.is_business) el('span', 'Doanh nghiệp', top, 'badge bg-blue-lt ms-2');
      const infoEl = el('div', null, nameTd, 'small text-secondary');
      const showInfo = () => { infoEl.textContent = [c.tax_code && 'MST: ' + c.tax_code, c.address].filter(Boolean).join(' · '); };
      showInfo();
      if (!nm && c.tax_code) lookupTax(c.tax_code).then(r => {
        if (!r?.name) return;
        nameEl.textContent = r.name; nameEl.className = 'fw-bold';
        if (!c.address && r.address) { c.address = r.address; showInfo(); }
        el('span', 'tra từ MST', top, 'badge bg-secondary-lt ms-2');
      });
      el('td', c.phone || '', tr);
      amountCell(tr, c.money_debt, money(c.money_debt));
      amountCell(tr, c.gold_debt_99, gold(c.gold_debt_99));
      const b = el('button', 'Xem hóa đơn nợ', el('td', null, tr), 'btn btn-sm'); b.type = 'button';
      b.onclick = () => toggleDetail(c, tr, b);
    }
    const total = p.total, page = Math.floor(offset / LIMIT) + 1, pages = Math.max(1, Math.ceil(total / LIMIT));
    $('page').textContent = `Trang ${page}/${pages} · ${total} khách`;
    $('prev').disabled = offset === 0;
    $('next').disabled = offset + LIMIT >= total;
  } catch (e) { $('message').textContent = e.message; }
}

$('prev').onclick = () => { offset = Math.max(0, offset - LIMIT); load(); };
$('next').onclick = () => { offset += LIMIT; load(); };
$('direction').onchange = () => { offset = 0; load(); };
$('search').oninput = () => { clearTimeout(timer); timer = setTimeout(() => { offset = 0; load(); }, 300); };
load();

// In toàn bộ danh sách (theo bộ lọc hiện tại, không giới hạn trang).
async function printAll() {
  const btn = $('print'); btn.disabled = true; btn.textContent = 'Đang chuẩn bị…';
  try {
    const rows = []; let summary, off = 0;
    for (;;) {
      const q = new URLSearchParams({ limit: 100, offset: off, direction: $('direction').value });
      if ($('search').value.trim()) q.set('search', $('search').value.trim());
      const d = await api.get('/api/customers/debts?' + q);
      summary = d.summary; rows.push(...d.customers); off += d.customers.length;
      if (!d.pagination.has_more || !d.customers.length) break;
    }
    await resolveNames(rows);
    const area = $('print-area'); area.replaceChildren();
    el('h2', 'Công nợ khách hàng', area);
    el('p', 'Ngày in: ' + new Date().toLocaleString('vi-VN') + ' · ' + rows.length + ' khách', area, 'small');
    const table = el('table', null, area, 'table table-sm');
    const head = el('tr', null, el('thead', null, table));
    for (const h of ['STT', 'Khách hàng', 'Điện thoại', 'Nợ tiền', 'Nợ vàng 99']) el('th', h, head);
    const body = el('tbody', null, table);
    const owe = (n, text) => n === 0 ? '—' : text + (n > 0 ? ' (khách nợ)' : ' (tiệm nợ)');
    rows.forEach((c, i) => {
      const r = el('tr', null, body);
      el('td', String(i + 1), r);
      const td = el('td', null, r);
      el('div', c.name?.trim() || c.lookup_name || 'Chưa có tên', td, 'fw-bold');
      const info = [c.is_business && 'Doanh nghiệp', c.tax_code && 'MST: ' + c.tax_code, c.address].filter(Boolean).join(' · ');
      if (info) el('div', info, td, 'small');
      el('td', c.phone || '', r);
      el('td', owe(Math.sign(c.money_debt), money(c.money_debt)), r, 'text-end');
      el('td', owe(sign(c.gold_debt_99), gold(c.gold_debt_99)), r, 'text-end');
    });
    const foot = el('div', null, area, 'mt-3');
    el('div', `Khách nợ tiền: ${money(summary.receivable_money)} · Tiệm nợ khách (tiền): ${money(summary.payable_money)}`, foot, 'fw-bold');
    el('div', `Khách nợ vàng 99: ${gold(summary.receivable_gold_99)} · Tiệm nợ khách (vàng 99): ${gold(summary.payable_gold_99)}`, foot, 'fw-bold');
    window.print();
  } catch (e) { $('message').textContent = e.message; }
  finally { btn.disabled = false; btn.textContent = 'In toàn bộ danh sách'; }
}
$('print').onclick = printAll;
