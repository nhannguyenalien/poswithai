// Hộp "Link gửi file" của từng khách: một chạm là chép tin nhắn, chia sẻ Zalo hoặc cho khách quét QR.
import { api } from "./api.js?v=20261124c";
import { drawQr } from "./qr.js?v=20261126a";

let dialog = null;
const $ = id => dialog.querySelector(`#${id}`);

function build() {
  dialog = document.createElement("dialog");
  dialog.id = "dlg-customer-link";
  dialog.style.cssText = "border:0;border-radius:12px;padding:0;width:min(440px,94vw);max-height:94vh;box-shadow:0 10px 40px rgba(0,0,0,.3)";
  // Chỉ là khung cố định; tên khách và link được gán bằng textContent.
  dialog.innerHTML = `<div class="p-3 text-center">
    <h3 class="mb-1">Link gửi file</h3>
    <div class="h2 mb-1 text-break" id="cl-name"></div>
    <div class="text-secondary mb-3">Khách mở link, chọn file hoặc chụp ảnh rồi bấm Gửi. Không cần đăng nhập, dùng được nhiều lần.</div>
    <div id="cl-body" hidden>
      <div class="d-grid gap-2 mb-3">
        <button type="button" class="btn btn-primary btn-lg" id="cl-share" hidden>📤 Gửi cho khách (Zalo, tin nhắn…)</button>
        <button type="button" class="btn btn-lg" id="cl-copy-message">💬 Chép tin nhắn kèm link</button>
        <a class="btn btn-lg" id="cl-zalo" target="_blank" rel="noopener" hidden>Mở Zalo của khách</a>
      </div>
      <canvas id="cl-qr" aria-label="Mã QR gửi file của khách"></canvas>
      <div class="text-secondary small mb-2">Khách đang ở tiệm thì đưa mã này cho khách quét</div>
      <div id="cl-url" style="font:12px ui-monospace,monospace;word-break:break-all;background:#f1f5f9;border-radius:6px;padding:.5rem"></div>
      <div class="btn-list justify-content-center mt-2">
        <button type="button" class="btn btn-sm" id="cl-copy">Chép link</button>
        <a class="btn btn-sm" id="cl-open" target="_blank" rel="noopener">Mở thử</a>
        <a class="btn btn-sm" href="/doc-inbox.html">Xem file khách gửi</a>
        <button type="button" class="btn btn-sm btn-ghost-danger" id="cl-regen">Đổi link mới</button>
      </div>
    </div>
    <div id="cl-msg" class="mt-2" role="status"></div>
    <button type="button" class="btn w-100 mt-3" id="cl-close">Đóng</button>
  </div>`;
  document.body.append(dialog);
  $("cl-close").onclick = () => dialog.close();
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
}

function note(text, kind = "success") { $("cl-msg").className = `mt-2 text-${kind}`; $("cl-msg").textContent = text; }

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); note(done); }
  catch { prompt("Sao chép:", text); }
}

async function show(data) {
  const message = `Chào ${data.customer_name}, anh/chị gửi file hoặc ảnh giấy tờ cho ${data.business_name} qua link này nhé:\n${data.url}`;
  $("cl-name").textContent = data.customer_name;
  $("cl-url").textContent = data.url;
  $("cl-open").href = data.url;
  $("cl-copy").onclick = () => copy(data.url, "Đã chép link");
  $("cl-copy-message").onclick = () => copy(message, "Đã chép. Dán vào Zalo hoặc tin nhắn gửi khách.");
  $("cl-share").hidden = !navigator.share;
  $("cl-copy-message").classList.toggle("btn-primary", !navigator.share);   // nút chính khi máy không có "Chia sẻ"
  $("cl-share").onclick = () => navigator.share({ text: message }).catch(error => { if (error.name !== "AbortError") copy(message, "Đã chép tin nhắn"); });
  const phone = String(data.phone || "").replace(/\D/g, "").replace(/^84(?=\d{9})/, "0");
  const zalo = $("cl-zalo");
  zalo.hidden = phone.length < 9;
  zalo.href = `https://zalo.me/${phone}`;
  // Mở Zalo thì chép sẵn tin nhắn để chỉ việc dán.
  zalo.onclick = () => { copy(message, "Đã chép tin nhắn, dán vào khung chat Zalo."); };
  $("cl-body").hidden = false;
  try { await drawQr($("cl-qr"), data.url, 190); $("cl-qr").hidden = false; }
  catch { $("cl-qr").hidden = true; }
}

export async function openCustomerLink(customerId) {
  if (!dialog) build();
  const path = `/api/customers/${encodeURIComponent(customerId)}/upload-link`;
  $("cl-name").textContent = "Đang tải…"; $("cl-body").hidden = true; note("");
  // Gán lại mỗi lần mở để nút luôn thuộc đúng khách đang xem.
  $("cl-regen").onclick = async () => {
    if (!confirm("Đổi link mới? Link cũ đã gửi cho khách này sẽ không dùng được nữa.")) return;
    try { await show(await api.post(path, { regenerate: true })); note("Đã đổi link. Nhớ gửi link mới cho khách."); }
    catch (error) { note(error.message, "danger"); }
  };
  if (!dialog.open) dialog.showModal();
  const seq = (dialog.seq = (dialog.seq || 0) + 1);
  try { const data = await api.get(path); if (seq === dialog.seq) await show(data); }
  catch (error) { if (seq === dialog.seq) { $("cl-name").textContent = ""; note(error.message, "danger"); } }
}

// ── Chọn khách rồi lấy link (dùng ở trang "Khách gửi file") ──────────────────
let picker = null;

function buildPicker() {
  picker = document.createElement("dialog");
  picker.id = "dlg-customer-pick";
  picker.style.cssText = "border:0;border-radius:12px;padding:0;width:min(440px,94vw);max-height:90vh;box-shadow:0 10px 40px rgba(0,0,0,.3)";
  picker.innerHTML = `<form class="p-3" id="cp-form">
    <h3 class="mb-2">Chọn khách để lấy link gửi file</h3>
    <input type="search" id="cp-search" class="form-control form-control-lg mb-2" placeholder="Gõ tên hoặc số điện thoại" autocomplete="off" aria-label="Tìm khách hàng"/>
    <div class="list-group" id="cp-list" style="max-height:50vh;overflow:auto"></div>
    <div class="text-secondary mt-2" id="cp-msg" role="status"></div>
    <div class="d-flex justify-content-between mt-3"><a class="btn" href="/customers.html">+ Thêm khách mới</a><button type="button" class="btn" id="cp-close">Đóng</button></div>
  </form>`;
  document.body.append(picker);
  picker.querySelector("#cp-close").onclick = () => picker.close();
  picker.addEventListener("click", e => { if (e.target === picker) picker.close(); });
  let timer;
  picker.querySelector("#cp-search").addEventListener("input", () => {
    clearTimeout(timer);
    picker.seq = (picker.seq || 0) + 1;                       // kết quả của chữ cũ không được hiện nữa
    picker.querySelector("#cp-list").replaceChildren();
    picker.querySelector("#cp-msg").textContent = "Đang tìm…";
    timer = setTimeout(search, 250);
  });
  // Enter = chọn khách đứng đầu danh sách.
  picker.querySelector("#cp-form").addEventListener("submit", e => { e.preventDefault(); picker.querySelector("#cp-list button")?.click(); });
}

async function search() {
  const seq = (picker.seq = (picker.seq || 0) + 1);
  const term = picker.querySelector("#cp-search").value.trim();
  const list = picker.querySelector("#cp-list"), msg = picker.querySelector("#cp-msg");
  try {
    const { customers } = await api.get(`/api/customers?${new URLSearchParams({ search: term, limit: 20 })}`);
    if (seq !== picker.seq) return;
    list.replaceChildren(...customers.map(customer => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "list-group-item list-group-item-action d-flex justify-content-between gap-2 py-3";
      const name = document.createElement("span"), phone = document.createElement("span");
      name.className = "fw-medium text-break"; name.textContent = customer.name;
      phone.className = "text-secondary text-nowrap"; phone.textContent = customer.phone || "";
      button.append(name, phone);
      button.onclick = () => { picker.close(); openCustomerLink(customer.id); };
      return button;
    }));
    msg.textContent = customers.length ? "" : "Không tìm thấy khách này.";
  } catch (error) {
    if (seq === picker.seq) { list.replaceChildren(); msg.textContent = error.message; }
  }
}

export function openCustomerPicker() {
  if (!picker) buildPicker();
  picker.querySelector("#cp-search").value = "";
  picker.querySelector("#cp-list").replaceChildren();
  picker.querySelector("#cp-msg").textContent = "Đang tải…";
  picker.showModal();
  picker.querySelector("#cp-search").focus();
  search();
}
