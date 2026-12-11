import { getAuthHeaders, requireLogin } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261201d";

const params = new URLSearchParams(location.search);
const customerAccess = params.get("access") === "customer";
const token = customerAccess ? location.hash.slice(1) : "";
const customerId = params.get("customer_id") || "";
const content = document.getElementById("contract-content");
const notice = document.getElementById("notice");
const detailsId = params.get("id");
const labels = {
  editing: "Chờ khách điền thông tin",
  awaiting_customer: "Chờ khách ký",
  awaiting_shop: "Chờ cửa hàng ký",
  complete: "Hoàn tất",
};
const fieldLabels = {
  ten_khach_hang: "Tên khách hàng", ho_ten: "Họ và tên", dia_chi: "Địa chỉ",
  so_dien_thoai: "Số điện thoại", email: "Email", ma_so_thue: "Mã số thuế",
};
const fileLabels = { issued: "PDF đã phát hành", customer: "PDF khách đã nộp", final: "PDF hoàn tất" };

function node(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) element.setAttribute(name, value);
  element.append(...children.flat());
  return element;
}

function report(message, error = false) {
  notice.textContent = message;
  notice.hidden = !message;
  notice.className = `alert alert-${error ? "danger" : "info"}`;
}

function button(text, action, style = "btn") {
  const element = node("button", { type: "button", class: style }, text);
  element.addEventListener("click", () => run(element, action));
  return element;
}

async function run(control, action) {
  control.disabled = true;
  report("");
  try {
    await action();
  } catch (error) {
    report(error.message, true);
  } finally {
    control.disabled = false;
  }
}

function formWith(text, action, ...children) {
  const submit = node("button", { class: "btn btn-primary", type: "submit" }, text);
  const form = node("form", { class: "d-grid gap-3" }, ...children, node("div", {}, submit));
  form.addEventListener("submit", event => {
    event.preventDefault();
    run(submit, () => action(new FormData(form)));
  });
  return form;
}

function label(text, control) {
  return node("label", { class: "form-label mb-0" }, text, control);
}

function input(name, props = {}) {
  return node("input", { name, class: "form-control mt-1", ...props });
}

function card(...children) {
  return node("section", { class: "card mb-3" }, node("div", { class: "card-body" }, ...children));
}

function route(query = {}) {
  return `/contracts.html${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`;
}

async function request(query, payload, download = false) {
  const parameters = new URLSearchParams(query);
  if (customerAccess) parameters.set("access", "customer");
  const headers = new Headers(customerAccess ? { Authorization: `Bearer ${token}` } : getAuthHeaders());
  if (payload instanceof FormData) headers.delete("Content-Type");
  const response = await fetch(`/api/contracts?${parameters}`, {
    headers, cache: "no-store", method: payload === undefined ? "GET" : "POST",
    body: payload instanceof FormData ? payload : JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `Lỗi ${response.status}`);
  }
  return download ? response.blob() : response.json();
}

function showLink(shareToken, target) {
  const link = new URL(route({ access: "customer" }), location.origin);
  link.hash = shareToken;
  const field = input("link", { readonly: "", "aria-label": "Link gửi khách hàng", value: link.href });
  const copy = button("Sao chép link", async () => {
    await navigator.clipboard.writeText(link.href);
    report("Đã sao chép link gửi khách hàng.");
  });
  target.replaceChildren(node("div", { class: "input-group mb-2" }, field, copy),
    node("p", { class: "text-secondary mb-0" }, "Gửi link này trực tiếp cho khách qua Zalo hoặc email."));
}

async function openContract(id, shareToken) {
  const contract = await request(id ? { id } : {});
  document.getElementById("heading").textContent = contract.title;
  const shareBox = node("div");
  const summary = card(
    node("p", { class: "text-secondary mb-2" }, `${contract.id} · ${contract.customer_name}`),
    node("p", { class: "mb-2" }, labels[contract.status]),
    shareBox,
  );
  content.replaceChildren(summary);
  if (!customerAccess) {
    const share = button(contract.shared ? "Cấp link mới" : "Tạo link cho khách", async () => {
      if (contract.shared && !confirm("Cấp link mới sẽ thu hồi link đã gửi. Tiếp tục?")) return;
      const data = await request({ id, action: "share" }, {});
      await openContract(id, data.token);
    });
    const revoke = contract.shared ? button("Thu hồi link", async () => {
      if (!confirm("Thu hồi quyền truy cập bằng link hiện tại?")) return;
      await request({ id, action: "revoke" }, {});
      await openContract(id);
      report("Đã thu hồi link.");
    }) : null;
    summary.firstChild.append(node("div", { class: "btn-list mt-3" }, ...[share, revoke].filter(Boolean)));
    if (shareToken) showLink(shareToken, shareBox);
    content.prepend(node("a", { href: route(customerId ? { customer_id: customerId } : {}), class: "d-inline-block mb-3" }, "← Danh sách hợp đồng"));
  }

  const versions = Object.keys(fileLabels).filter(version => contract.files[version] &&
    (!customerAccess || (contract.status === "complete" ? version === "final" : version === "issued")));
  if (versions.length) {
    const downloads = versions.map(version => button(`Tải ${fileLabels[version]}`, async () => {
      const file = await request({ ...(id ? { id } : {}), action: "file", version }, undefined, true);
      const url = URL.createObjectURL(file);
      const link = node("a", { href: url, download: `${contract.id}-${version}.pdf` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }));
    content.append(card(node("div", { class: "btn-list" }, downloads)));
  }

  if (customerAccess && contract.status === "editing") {
    const fields = contract.fields.map(key => label(fieldLabels[key] || key.replaceAll("_", " "),
      input(key, { value: contract.defaults[key] || "", maxlength: "500", required: "" })));
    content.append(card(formWith("Tạo PDF để ký", async form => {
      form.set("revision", contract.revision);
      await request({ action: "fill" }, form);
      await openContract();
    }, node("p", { class: "mb-0" }, "Kiểm tra thông tin trước khi tạo PDF."), fields)));
  }

  if ((customerAccess && contract.status === "awaiting_customer") || (!customerAccess && contract.status === "awaiting_shop")) {
    const instructions = customerAccess
      ? "Tải PDF, kiểm tra nội dung, ký số bằng công cụ của bạn rồi nộp lại file tại đây."
      : "Tải bản khách đã nộp, ký tiếp trên cùng PDF và kiểm tra cả hai chữ ký trước khi hoàn tất.";
    const controls = [node("p", { class: "mb-0" }, instructions),
      label("Tệp PDF đã ký", input("file", { type: "file", accept: ".pdf,application/pdf", required: "" }))];
    if (!customerAccess) controls.push(node("label", { class: "form-check" },
      node("input", { class: "form-check-input", type: "checkbox", required: "", name: "verified", value: "yes" }),
      node("span", { class: "form-check-label" }, "Tôi đã kiểm tra cả hai chữ ký số và đối chiếu nội dung trên file này.")));
    content.append(card(formWith(customerAccess ? "Nộp bản đã ký" : "Lưu bản hoàn tất", async form => {
      form.set("revision", contract.revision);
      await request({ ...(id ? { id } : {}), action: customerAccess ? "sign" : "finish" }, form);
      await openContract(id, shareToken);
    }, controls)));
  }
}

async function showList() {
  const toolbar = node("div", { class: "btn-list mb-3" });
  const editor = node("div");
  const rows = node("div", { class: "list-group mb-3" });
  const paging = node("div");
  const search = input("q", { placeholder: "Tìm mã, tên hợp đồng hoặc khách hàng", "aria-label": "Tìm hợp đồng" });
  const status = node("select", { class: "form-select", name: "status", "aria-label": "Trạng thái" },
    node("option", { value: "" }, "Mọi trạng thái"),
    Object.entries(labels).map(([key, value]) => node("option", { value: key }, value)));
  let query = {};
  async function load(before) {
    const data = await request({ ...query, ...(customerId ? { customer_id: customerId } : {}), ...(before ? { before } : {}) });
    const items = data.items.map(item => node("a", {
      class: "list-group-item list-group-item-action",
      href: route({ id: item.id, ...(customerId ? { customer_id: customerId } : {}) }),
    }, node("div", { class: "fw-semibold" }, item.title),
    node("div", { class: "text-secondary" }, `${item.id} · ${item.customer_name} · ${labels[item.status]}`)));
    if (before) rows.append(...items);
    else rows.replaceChildren(...(items.length ? items : [node("p", { class: "text-secondary" }, "Chưa có hợp đồng phù hợp.")]));
    paging.replaceChildren(...(data.next ? [button("Xem thêm", () => load(data.next))] : []));
  }
  toolbar.append(
    button("Tạo hợp đồng", async () => editor.replaceChildren(await createForm()), "btn btn-primary"),
    button("Thêm mẫu Word", async () => {
      const form = formWith("Lưu mẫu", async payload => {
        const saved = await request({ action: "template" }, payload);
        report(`Đã lưu mẫu ${saved.name} với ${saved.fields.length} trường.`);
        editor.replaceChildren();
      },
      node("p", { class: "mb-0" }, "Đặt chỗ cần điền theo dạng {{ten_khach_hang}}, {{dia_chi}}. Tệp .docx tối đa 5 MB."),
      label("Tên mẫu", input("name", { maxlength: "180", required: "" })),
      label("Mẫu Word", input("file", { type: "file", accept: ".docx", required: "" })));
      editor.replaceChildren(card(form));
    }),
  );
  const filters = formWith("Tìm", async form => {
    query = Object.fromEntries(form);
    await load();
  }, node("div", { class: "row g-2" }, node("div", { class: "col-sm-8" }, search), node("div", { class: "col-sm-4" }, status)));
  content.replaceChildren(toolbar, editor, card(filters), rows, paging);
  await load();
}

async function createForm() {
  const templates = node("select", { class: "form-select mt-1", name: "template_id", required: "" },
    node("option", { value: "" }, "Chọn mẫu Word"));
  const more = node("div");
  async function loadTemplates(cursor) {
    const data = await request({ action: "templates", ...(cursor ? { before: cursor } : {}) });
    templates.append(...data.items.map(item => node("option", { value: item.id }, item.name)));
    more.replaceChildren(...(data.next ? [button("Xem thêm mẫu", () => loadTemplates(data.next))] : []));
  }
  await loadTemplates();
  const controls = [label("Tên hợp đồng", input("title", { maxlength: "180", required: "" })), label("Mẫu Word", templates), more];
  const customerSelect = node("select", { class: "form-select mt-1", name: "customer_id", required: "" },
    node("option", { value: "" }, "Chọn khách hàng"));
  if (!customerId) {
    const term = input("customer_search", { placeholder: "Tên hoặc số điện thoại" });
    const lookup = button("Tìm khách", async () => {
      if (!term.value.trim()) throw new Error("Nhập tên hoặc số điện thoại");
      const response = await fetch(`/api/customers?${new URLSearchParams({ search: term.value.trim(), limit: 20 })}`, { headers: getAuthHeaders() });
      if (!response.ok) throw new Error("Không tìm được khách hàng");
      const data = await response.json();
      const customers = data.items || data.customers || [];
      customerSelect.replaceChildren(node("option", { value: "" }, customers.length ? "Chọn khách hàng" : "Không tìm thấy khách"),
        ...customers.map(customer => node("option", { value: customer.id }, [customer.name, customer.phone].filter(Boolean).join(" · "))));
    });
    controls.push(label("Tìm khách hàng", term), node("div", {}, lookup), label("Khách hàng", customerSelect));
    term.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); lookup.click(); }
    });
  }
  return card(formWith("Tạo và lấy link gửi khách", async form => {
    const data = await request({ action: "create" }, {
      title: form.get("title"), template_id: form.get("template_id"), customer_id: customerId || form.get("customer_id"),
    });
    history.pushState(null, "", route({ id: data.id, ...(customerId ? { customer_id: customerId } : {}) }));
    await openContract(data.id, data.token);
  }, controls));
}

if (!customerAccess) {
  requireLogin();
  document.getElementById("contract-sidebar").hidden = false;
  document.getElementById("contract-nav").hidden = false;
  initSidebar();
}
window.addEventListener("popstate", () => location.reload());
(customerAccess || detailsId ? openContract(customerAccess ? undefined : detailsId) : showList())
  .catch(error => report(error.message, true));
