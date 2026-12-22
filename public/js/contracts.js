import { getAuthHeaders, requireLogin } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261201d";

const params = new URLSearchParams(location.search);
const customerAccess = params.get("access") === "customer";
const intakeAccess = params.get("access") === "intake";
const publicAccess = customerAccess || intakeAccess;
const token = publicAccess ? location.hash.slice(1) : "";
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
const statusColors = { editing: "secondary", awaiting_customer: "blue", awaiting_shop: "orange", complete: "green" };

function statusBadge(status) {
  return node("span", { class: `badge bg-${statusColors[status]}-lt` }, labels[status]);
}

const fieldLabels = {
  ten_doanh_nghiep: "Tên doanh nghiệp", ten_khach_hang: "Tên khách hàng", ho_ten: "Họ và tên", dia_chi: "Địa chỉ",
  so_dien_thoai: "Số điện thoại", email: "Email", ma_so_thue: "Mã số thuế",
};
const fileLabels = { docx: "Word đã điền", issued: "PDF đã phát hành", customer: "PDF khách đã nộp", final: "PDF hoàn tất" };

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
  if (publicAccess) parameters.set("access", intakeAccess ? "intake" : "customer");
  const headers = new Headers(publicAccess ? { Authorization: `Bearer ${token}` } : getAuthHeaders());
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

function showLink(shareToken, target, access = "customer", own = false) {
  const link = new URL(route({ access }), location.origin);
  link.hash = shareToken;
  const field = input("link", { readonly: "", "aria-label": "Link gửi khách hàng", value: link.href });
  const copy = button("Sao chép link", async () => {
    await navigator.clipboard.writeText(link.href);
    report("Đã sao chép link gửi khách hàng.");
  });
  target.replaceChildren(node("div", { class: "input-group mb-2" }, field, copy),
    node("p", { class: "text-secondary mb-0" }, own ? "Lưu link riêng này để quay lại nộp bản đã ký hoặc tải bản hoàn tất." : "Gửi link này cho khách qua Zalo hoặc email."));
}

async function openContract(id, shareToken) {
  const contract = await request(id ? { id } : {});
  document.getElementById("heading").textContent = contract.title;
  const shareBox = node("div");
  const summary = card(
    node("p", { class: "text-secondary mb-2" }, `${contract.id} · ${contract.customer_name}`),
    node("p", { class: "mb-2" }, statusBadge(contract.status)),
    shareBox,
  );
  content.replaceChildren(summary);
  if (!customerAccess) {
    const share = button(contract.shared ? "Cấp link mới" : "Tạo link riêng cho khách", async () => {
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
    summary.firstChild.append(node("p", { class: "text-secondary mt-2 mb-0" },
      "Link riêng mở hồ sơ này. Muốn gửi cùng một mẫu cho nhiều khách? ",
      node("a", { href: route({ view: "links" }) }, "Lấy link dùng chung")));
    if (shareToken) showLink(shareToken, shareBox);
    content.prepend(node("a", { href: route(customerId ? { customer_id: customerId } : {}), class: "d-inline-block mb-3" }, "← Danh sách hợp đồng"));
  }

  if (customerAccess && contract.submitted_name) showLink(token, shareBox, "customer", true);

  function downloads(files, archive) {
    return Object.keys(fileLabels).filter(version => files[version] &&
      (!customerAccess || (contract.status === "complete" ? version === "final" : ["issued", "docx"].includes(version))))
      .map(version => button(`Tải ${fileLabels[version]}`, async () => {
        const file = await request({
          ...(id ? { id } : {}), action: "file", version, ...(archive !== undefined ? { archive } : {}),
        }, undefined, true);
        const url = URL.createObjectURL(file);
        const extension = version === "docx" ? "docx" : "pdf";
        const link = node("a", { href: url, download: `${contract.id}-${version}.${extension}` });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }));
  }

  const activeDownloads = downloads(contract.files);
  if (activeDownloads.length) content.append(card(node("div", { class: "btn-list" }, activeDownloads)));
  if (contract.archives?.length) {
    const history = contract.archives.map((entry, index) => node("div", { class: "mt-3" },
      node("p", {}, `Bản ${index + 1}`), node("div", { class: "btn-list" }, downloads(entry.files, index))));
    content.append(card(node("details", {}, node("summary", {}, "Lịch sử bản hợp đồng"), history)));
  }

  if (contract.candidates?.length) {
    const selection = node("select", { class: "form-select", name: "customer_id", required: "" },
      node("option", { value: "" }, "Chọn hồ sơ khớp"),
      contract.candidates.map(candidate => node("option", { value: candidate.id },
        [candidate.name, candidate.tax_code, candidate.phone, candidate.exact_tax ? "Trùng mã số thuế" : ""].filter(Boolean).join(" · "))));
    content.append(card(formWith("Liên kết khách hàng", async form => {
      form.set("revision", contract.revision);
      await request({ id, action: "link_customer" }, form);
      await openContract(id, shareToken);
    }, node("p", { class: "mb-0" }, `Thông tin khách nhập: ${contract.submitted_name}${contract.submitted_tax_code ? ` · MST ${contract.submitted_tax_code}` : ""}`),
    label("Khách hàng gợi ý từ POS", selection))));
  }

  if (contract.status === "awaiting_customer" || (!customerAccess && contract.status === "awaiting_shop")) {
    content.append(card(button(contract.status === "awaiting_shop" ? "Trả lại để chỉnh sửa" : "Chỉnh sửa thông tin", async () => {
      if (!confirm("Bạn sẽ cần tạo và ký lại bản mới sau khi chỉnh sửa. Tiếp tục?")) return;
      const form = new FormData();
      form.set("revision", contract.revision);
      await request({ ...(id ? { id } : {}), action: "revise" }, form);
      await openContract(id, shareToken);
    })));
  }

  if (contract.status === "editing") {
    const fields = contract.fields.map(key => label(fieldLabels[key] || key.replaceAll("_", " "),
      input(key, { value: contract.defaults[key] || "", maxlength: "500", required: "" })));
    if (contract.submitted_name) {
      if (!contract.fields.some(key => ["ten_doanh_nghiep", "ten_khach_hang", "ho_ten"].includes(key))) fields.unshift(nameInput(contract.submitted_name));
      if (!contract.fields.includes("ma_so_thue")) fields.unshift(taxInput(contract.submitted_tax_code || ""));
    }
    content.append(card(formWith("Tạo bản để ký", async form => {
      form.set("revision", contract.revision);
      await request({ ...(id ? { id } : {}), action: "fill" }, form);
      await openContract(id, shareToken);
    }, fields)));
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

function templateForm(onSaved) {
  return card(formWith("Lưu mẫu", async payload => {
    const saved = await request({ action: "template" }, payload);
    await onSaved();
    report(`Đã lưu mẫu ${saved.name}.`);
  },
  node("p", { class: "mb-0" }, "Đặt chỗ cần điền theo dạng {{ten_khach_hang}}, {{dia_chi}}. Tệp .docx tối đa 5 MB."),
  label("Tên mẫu", input("name", { maxlength: "180", required: "" })),
  label("Mẫu Word", input("file", { type: "file", accept: ".docx", required: "" }))));
}

async function showList() {
  const editor = node("div");
  const rows = node("div", { class: "list-group mb-3", "aria-live": "polite" });
  const paging = node("div");
  const search = input("q", { placeholder: "Tìm mã, tên hợp đồng hoặc khách hàng", "aria-label": "Tìm hợp đồng" });
  const filters = node("div", { class: "btn-list mb-3", "aria-label": "Lọc theo trạng thái" });
  let query = { status: "" };
  let loadId = 0;
  async function load(before) {
    const currentLoad = ++loadId;
    const data = await request({ ...query, ...(customerId ? { customer_id: customerId } : {}), ...(before ? { before } : {}) });
    if (currentLoad !== loadId) return;
    const items = data.items.map(item => node("a", {
      class: "list-group-item list-group-item-action p-3",
      href: route({ id: item.id, ...(customerId ? { customer_id: customerId } : {}) }),
    }, node("div", { class: "d-flex flex-wrap align-items-start justify-content-between gap-2" },
      node("div", { class: "fw-semibold text-break" }, item.customer_name || item.title),
      statusBadge(item.status)),
    node("div", { class: "text-secondary small mt-1" }, [item.customer_name && item.title, item.id].filter(Boolean).join(" · "))));
    if (before) rows.append(...items);
    else rows.replaceChildren(...(items.length ? items : [card(node("p", { class: "text-secondary mb-0" },
      query.status === "awaiting_shop" && !query.q ? "Chưa có hồ sơ khách đã ký gửi về." : "Chưa có hợp đồng phù hợp."))]));
    paging.replaceChildren(...(data.next ? [button("Xem thêm", () => load(data.next))] : []));
  }
  const states = [["", "Tất cả"], ["awaiting_shop", "Cần duyệt & ký"], ...Object.entries(labels).filter(([key]) => key !== "awaiting_shop")];
  for (const [key, title] of states) {
    const filter = button(title, async () => {
      query = { status: key, q: search.value.trim() };
      for (const control of filters.children) {
        const selected = control === filter;
        control.setAttribute("aria-pressed", String(selected));
        control.classList.toggle("btn-primary", selected);
        control.classList.toggle("btn-outline-secondary", !selected);
      }
      await load();
    }, key ? "btn btn-outline-secondary" : "btn btn-primary");
    filter.setAttribute("aria-pressed", String(!key));
    filters.append(filter);
  }

  const send = card(node("div", { class: "d-flex flex-wrap align-items-center justify-content-between gap-3" },
    node("div", {}, node("h2", { class: "h3 mb-1" }, "Gửi hợp đồng cho nhiều khách"),
      node("p", { class: "text-secondary mb-0" }, "Mỗi khách mở cùng một link, tự điền và ký. Hồ sơ đã gửi về nằm trong Cần duyệt & ký.")),
    node("a", { class: "btn btn-primary", href: route({ view: "links" }) }, "Lấy link dùng chung")));
  const toolbar = node("div", { class: "btn-list mb-3" },
    button("Tạo hợp đồng cho một khách", async () => editor.replaceChildren(await createForm())));
  const searchForm = formWith("Tìm", async form => {
    query = { ...query, q: form.get("q").trim() };
    await load();
  }, search);
  content.replaceChildren(...(customerId ? [] : [send]), toolbar, editor,
    node("h2", { class: "h3" }, "Danh sách hồ sơ"), filters, card(searchForm), rows, paging);
  await load();
}

async function showLinks() {
  document.getElementById("heading").textContent = "Link dùng chung";
  const editor = node("div");
  const templates = node("div");
  content.replaceChildren(
    node("a", { href: route(), class: "d-inline-block mb-3" }, "← Danh sách hợp đồng"),
    node("p", { class: "text-secondary" }, "Chọn mẫu rồi gửi cùng một link cho nhiều khách. Mỗi khách tạo hồ sơ riêng."),
    node("div", { class: "btn-list mb-3" }, button("Thêm mẫu Word", () => editor.replaceChildren(templateForm(async () => {
      editor.replaceChildren();
      templates.replaceChildren(await intakeManager());
    })))),
    editor, templates,
  );
  templates.replaceChildren(await intakeManager());
}

function nameInput(value = "") {
  return label("Tên doanh nghiệp hoặc họ tên", input("__name", { value, maxlength: "180", required: "" }));
}

function taxInput(value = "") {
  return label("Mã số thuế (nếu có)", input("__tax", { value, maxlength: "24" }));
}

async function startIntake() {
  const template = await request({});
  document.getElementById("heading").textContent = template.name;
  content.replaceChildren(card(formWith("Bắt đầu hợp đồng", async form => {
    const data = await request({ action: "start" }, form);
    location.replace(`${route({ access: "customer" })}#${data.token}`);
  }, nameInput(), taxInput())));
}

async function intakeManager() {
  const items = node("div", { class: "d-grid gap-3" });
  const paging = node("div");
  async function load(before) {
    const data = await request({ action: "templates", ...(before ? { before } : {}) });
    if (!data.items.length && !before) items.append(node("p", {}, "Hãy thêm mẫu Word để tạo link."));
    for (const template of data.items) {
      const linkBox = node("div");
      const status = node("span", { class: "text-secondary" });
      const payload = new FormData();
      payload.set("template_id", template.id);
      const share = button("", async () => {
        if (template.shared && !confirm("Link chung cũ sẽ ngừng nhận hồ sơ mới. Tiếp tục?")) return;
        const data = await request({ action: "intake_share" }, payload);
        template.shared = true;
        renderActions();
        showLink(data.token, linkBox, "intake");
      });
      const view = button("Lấy link dùng chung", async () => {
        const data = await request({ action: "intake_copy" }, payload);
        showLink(data.token, linkBox, "intake");
      });
      const revoke = button("Thu hồi link", async () => {
        if (!confirm("Dừng nhận hồ sơ mới qua link chung này?")) return;
        await request({ action: "intake_revoke" }, payload);
        template.shared = false;
        linkBox.replaceChildren();
        renderActions();
      });
      const settingsButtons = node("div", { class: "btn-list mt-2" });
      const settings = node("details", { class: "mt-2" },
        node("summary", { class: "text-secondary" }, "Quản lý link"), settingsButtons);
      view.classList.add("btn-primary");
      function renderActions() {
        status.textContent = template.shared ? "Đang nhận hồ sơ" : "Chưa mở";
        share.textContent = template.shared ? "Cấp link mới" : "Tạo link dùng chung";
        share.classList.toggle("btn-primary", !template.shared);
        if (template.shared) {
          settingsButtons.replaceChildren(share, revoke);
          actions.replaceChildren(view, settings);
        } else {
          settings.open = false;
          actions.replaceChildren(share);
        }
      }
      const actions = node("div", { class: "my-2" });
      renderActions();
      items.append(node("div", { class: "border-bottom pb-3" }, node("strong", {}, template.name), " · ", status, actions, linkBox));
    }
    paging.replaceChildren(...(data.next ? [button("Xem thêm mẫu", () => load(data.next))] : []));
  }
  await load();
  return card(items, paging);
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

if (!publicAccess) {
  requireLogin();
  document.getElementById("contract-sidebar").hidden = false;
  document.getElementById("contract-nav").hidden = false;
  initSidebar();
}
window.addEventListener("popstate", () => location.reload());
(intakeAccess ? startIntake() : customerAccess || detailsId ? openContract(customerAccess ? undefined : detailsId) : params.get("view") === "links" ? showLinks() : showList())
  .catch(error => report(error.message, true));
