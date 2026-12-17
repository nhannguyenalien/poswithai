import { api } from '/js/api.js?v=20261124c';

const money = new Intl.NumberFormat('vi-VN');
const vnd = value => `${money.format(value)} ₫`;

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function button(label, className, action) {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function renderProducts(payload) {
  const wrapper = element('div', '', 'table-responsive');
  const table = element('table', '', 'table table-sm align-middle');
  const head = table.createTHead().insertRow();
  const columns = ['Mặt hàng', 'SL', 'Đơn giá', 'Thành tiền'];
  if (!payload.salesInvoice) columns.push('Tiền thuế');
  for (const label of columns) {
    const cell = element('th', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const item of payload.products) {
    const row = body.insertRow();
    const values = [item.name, `${money.format(item.quantity)} ${item.unit}`, vnd(item.price), vnd(item.total)];
    if (!payload.salesInvoice) values.push(vnd(item.vatAmount));
    for (const value of values) row.insertCell().textContent = value;
  }
  wrapper.append(table);
  return wrapper;
}

function renderInvoiceDetails(body, payload) {
  body.append(element('p', `Ngày lập ${payload.arisingDate} · ${payload.buyerCompany || payload.buyerName}`, 'mb-1'));
  if (payload.buyerTaxCode) body.append(element('p', `MST ${payload.buyerTaxCode}`, 'mb-1'));
  if (payload.buyerAddress) body.append(element('p', payload.buyerAddress, 'mb-2'));
  if (payload.buyerIdCard) body.append(element('p', `CCCD ${payload.buyerIdCard}`, 'mb-1'));
  if (payload.buyerPhone) body.append(element('p', `Điện thoại ${payload.buyerPhone}`, 'mb-2'));
  body.append(renderProducts(payload));
  if (!payload.salesInvoice) body.append(element('p', `Tiền thuế ${vnd(payload.vatAmount)}`, 'mb-1'));
  body.append(element('p', `Tổng thanh toán ${vnd(payload.amount)}`, 'fw-bold'));
  if (payload.amountInWords) body.append(element('p', payload.amountInWords, 'small text-muted'));
}

export function openRetailEinvoice(orderId, orderNumber) {
  const dialog = element('dialog', '', 'p-3 rounded border shadow');
  dialog.id = 'retail-einvoice-dialog';
  dialog.style.cssText = 'width:min(640px, calc(100% - 24px));max-height:90vh;overflow:auto';
  const heading = element('h2', `Hóa đơn điện tử · ${orderNumber}`, 'h5 mb-3');
  heading.id = 'retail-einvoice-heading';
  dialog.setAttribute('aria-labelledby', heading.id);
  const body = element('div');
  const close = button('Đóng', 'btn btn-outline-secondary mt-3', () => dialog.close());
  dialog.append(heading, body, close);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();

  renderRetailEinvoice(body, orderId);
}

export function renderRetailEinvoice(container, orderId) {
  const path = `/api/orders/${encodeURIComponent(orderId)}/einvoice`;
  const body = element('div');
  const status = element('p', '', 'small mt-2 mb-0');
  status.setAttribute('role', 'status');
  container.append(body, status);

  async function providerAction(action, control) {
    control.disabled = true;
    status.textContent = 'Đang kết nối Mắt Bão…';
    try {
      const data = await api.post(path, { action }, { silent: true });
      if (action === 'lookup') {
        status.textContent = data.number ? `Mắt Bão trả về hóa đơn số ${data.number}.` : 'Mắt Bão chưa trả về số hóa đơn.';
        return;
      }
      const url = data.url && new URL(data.url);
      if (!url || url.protocol !== 'https:') throw new Error('Chưa có liên kết PDF hợp lệ.');
      const link = element('a', 'Mở PDF Mắt Bão', 'btn btn-primary');
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      control.replaceWith(link);
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      control.disabled = false;
      if (action === 'pdf') control.textContent = 'Tải lại link PDF Mắt Bão';
    }
  }

  async function load(vatRate) {
    body.replaceChildren();
    status.textContent = 'Đang tải hóa đơn…';
    try {
      const data = await api.get(vatRate == null ? path : `${path}?vatRate=${vatRate}`);
      status.textContent = '';
      const type = data.pattern === '1' ? 'Hóa đơn GTGT' : 'Hóa đơn bán hàng';
      body.append(element('p', `${type} · Mẫu ${data.pattern} · Ký hiệu ${data.serial}`, 'mb-2'));
      if (data.status !== 'draft') {
        const description = data.status === 'issued'
          ? `Đã phát hành · Số ${data.number}`
          : 'Đang chờ xác nhận kết quả phát hành.';
        body.append(element('p', description, 'fw-semibold mb-2'));
        if (data.fkey) body.append(element('p', `Mã tra cứu ${data.fkey}`, 'small'));
        if (data.payload) renderInvoiceDetails(body, data.payload);
        if (data.fkey) {
          const action = data.status === 'issued' ? 'pdf' : 'lookup';
          const control = button(action === 'pdf' ? 'Tải lại link PDF Mắt Bão' : 'Tra cứu Mắt Bão',
            'btn btn-outline-primary', () => providerAction(action, control));
          body.append(control);
          if (action === 'pdf') {
            control.textContent = 'Đang lấy link PDF Mắt Bão…';
            void providerAction(action, control);
          }
        }
        return;
      }
      if (data.pattern === '1') {
        const label = element('label', 'Thuế suất áp dụng cho các mặt hàng', 'form-label mb-3');
        const select = element('select', '', 'form-select');
        select.append(new Option('Chọn thuế suất GTGT', ''));
        for (const rate of [0, 5, 8, 10]) select.append(new Option(`${rate}%`, rate));
        select.value = vatRate ?? '';
        select.addEventListener('change', () => load(select.value === '' ? null : Number(select.value)));
        label.append(select);
        body.append(label);
      }
      const { payload } = data;
      if (!payload) return;
      renderInvoiceDetails(body, payload);

      const confirmation = element('label', '', 'd-flex align-items-start gap-2 mb-3');
      const checkbox = element('input', '', 'form-check-input');
      checkbox.type = 'checkbox';
      confirmation.append(checkbox, 'Đã kiểm tra từng món và đối chiếu đơn này chưa phát hành hóa đơn điện tử.');
      const publish = button('Phát hành qua Mắt Bão', 'btn btn-primary', async () => {
        publish.disabled = true;
        checkbox.disabled = true;
        body.querySelector('select')?.setAttribute('disabled', '');
        status.textContent = 'Đang phát hành hóa đơn…';
        try {
          await api.post(path, { action: 'issue', confirm: checkbox.checked, preview: data.preview, vatRate }, { silent: true });
          await load(vatRate);
        } catch (error) {
          body.replaceChildren(button('Tải lại trạng thái', 'btn btn-outline-primary', () => load(vatRate)));
          status.textContent = error.message;
        }
      });
      publish.disabled = true;
      checkbox.addEventListener('change', () => { publish.disabled = !checkbox.checked; });
      body.append(confirmation, publish);
    } catch (error) {
      status.textContent = error.message;
    }
  }

  void load();
}
