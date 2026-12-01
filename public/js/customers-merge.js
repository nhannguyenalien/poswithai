import { api } from "./api.js?v=20261124c";
import { requireLogin } from "./auth.js";
import { initSidebar } from "./sidebar.js?v=20261201d";

requireLogin();
initSidebar();

const $ = id => document.getElementById(id);
const HINTS = {
  same_phone: "Cùng tên và cùng số điện thoại: khả năng cao là một người. Các bản cùng số đã được đánh dấu sẵn.",
  no_phone: "Không bản nào có số điện thoại: hãy chắc chắn là cùng một người rồi mới đánh dấu.",
  diff_phone: "Số điện thoại khác nhau: có thể là nhiều người trùng tên. Chỉ gộp khi bạn biết rõ.",
};
const state = { groups: [], kind: "same_phone", shown: 20 };

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child.nodeType ? child : document.createTextNode(String(child)));
  return node;
}
function say(text, kind = "info") {
  const box = $("message");
  box.className = `alert alert-${kind}`; box.textContent = text; box.hidden = !text;
  if (text) box.scrollIntoView({ block: "nearest" });
}
const digits = phone => String(phone || "").replace(/\D/g, "").replace(/^84(?=\d{9}$)/, "0");
const money = value => `${new Intl.NumberFormat("vi-VN").format(Math.abs(value))} đ`;
const gold = value => `${Number(Math.abs(value).toFixed(3))} chỉ`;
const date = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("vi-VN"); };

function debtText(moneyDebt, goldDebt) {
  const parts = [];
  if (moneyDebt) parts.push(`${moneyDebt > 0 ? "nợ" : "tiệm nợ"} ${money(moneyDebt)}`);
  if (Math.abs(goldDebt) >= 0.0005) parts.push(`${goldDebt > 0 ? "nợ vàng" : "tiệm nợ vàng"} ${gold(goldDebt)}`);
  return parts.join(", ");
}

function groupCard(group) {
  // keep = bản giữ lại; picked = các bản sẽ gộp vào đó.
  let keep = group.members[0].id;
  // Chỉ đánh dấu sẵn bản cùng số điện thoại và không khác mã số thuế / CCCD với bản giữ.
  const differs = (a, b, field) => !!(a[field] && b[field] && String(a[field]).trim() !== String(b[field]).trim());
  const suggested = () => {
    const kept = group.members.find(m => m.id === keep);
    return new Set(group.members.filter(m => m.id !== keep && digits(kept.phone) && digits(m.phone) === digits(kept.phone)
      && !differs(m, kept, "tax_code") && !differs(m, kept, "id_card")).map(m => m.id));
  };
  let picked = suggested();
  const body = h("div", {}), summary = h("div", { class: "my-2", role: "status" });
  const button = h("button", { type: "button", class: "btn btn-primary" });
  const selected = () => group.members.filter(m => picked.has(m.id));

  function describe() {
    const kept = group.members.find(m => m.id === keep);
    const together = [kept, ...selected()];
    const total = together.reduce((s, m) => ({ money: s.money + m.money_debt, gold: s.gold + m.gold_debt_99, links: s.links + (m.id === keep ? 0 : m.links) }), { money: 0, gold: 0, links: 0 });
    const warnings = [];
    if (new Set(together.map(m => digits(m.phone)).filter(Boolean)).size > 1) warnings.push("Số điện thoại khác nhau.");
    if (new Set(together.map(m => String(m.tax_code || "").trim()).filter(Boolean)).size > 1) warnings.push("Mã số thuế khác nhau.");
    if (new Set(together.map(m => String(m.id_card || "").trim()).filter(Boolean)).size > 1) warnings.push("Số CCCD khác nhau.");
    // Bấm Lưu nhiều lần có thể ghi cùng một khoản nợ cũ vào nhiều bản.
    const entries = together.flatMap(m => [...new Set(m.adjustments.filter(a => a.money || a.gold).map(a => JSON.stringify([a.money, a.gold, a.note])))]);
    if (new Set(entries).size < entries.length) warnings.push("Có khoản nợ nhập tay giống hệt nhau ở nhiều bản, có thể bị ghi trùng. Sau khi gộp hãy xem lại công nợ.");
    return { kept, total, warnings, debt: debtText(total.money, total.gold) };
  }

  function render() {
    body.replaceChildren(...group.members.map(member => {
      const isKeep = member.id === keep;
      const facts = [
        member.orders ? `${member.orders} đơn` : "chưa có đơn",
        member.gold_orders ? `${member.gold_orders} gia công` : "",
        member.documents ? `${member.documents} tài liệu` : "",
        member.tax_code ? `MST ${member.tax_code}` : "",
        date(member.created_at) ? `tạo ${date(member.created_at)}` : "",
      ].filter(Boolean).join(" • ");
      const debt = debtText(member.money_debt, member.gold_debt_99);
      return h("div", { class: `member${isKeep ? " keep" : ""}` },
        h("label", {}, h("input", { type: "radio", name: `keep-${group.members[0].id}`, class: "form-check-input", checked: isKeep, onchange: () => { keep = member.id; picked = suggested(); render(); } }), "Giữ"),
        isKeep ? h("div", {}) : h("label", {}, h("input", { type: "checkbox", class: "form-check-input", checked: picked.has(member.id), onchange: e => { if (e.target.checked) picked.add(member.id); else picked.delete(member.id); render(); } }), "Gộp"),
        h("div", { class: "text-break" },
          h("div", { class: "fw-medium" }, member.phone || "không có SĐT", member.address ? ` — ${member.address}` : ""),
          h("div", { class: "text-secondary small" }, facts),
          debt ? h("div", { class: "text-danger small" }, debt) : null));
    }));
    const info = describe();
    summary.replaceChildren(...(picked.size ? [
      h("div", {}, `Gộp ${picked.size} bản vào bản đang giữ, chuyển ${info.total.links} mục dữ liệu. Công nợ sau gộp: ${info.debt || "không có"}.`),
      ...info.warnings.map(text => h("div", { class: "text-warning fw-medium" }, `⚠ ${text}`)),
    ] : [h("div", { class: "text-secondary" }, "Đánh dấu “Gộp” ở những bản là cùng một người.")]));
    button.textContent = picked.size ? `Gộp ${picked.size} bản` : "Gộp";
    button.disabled = !picked.size;
  }

  button.onclick = async () => {
    const info = describe();
    const ask = `Gộp ${picked.size} bản "${group.name}" vào bản ${info.kept.phone || "(không SĐT)"}?\n\nChuyển ${info.total.links} mục dữ liệu. Công nợ sau gộp: ${info.debt || "không có"}.${info.warnings.length ? `\n\nLưu ý:\n- ${info.warnings.join("\n- ")}` : ""}\n\nCó thể hoàn tác ở cuối trang. Link gửi file riêng đã gửi cho các bản bị gộp sẽ ngừng hoạt động.`;
    if (!confirm(ask)) return;
    button.disabled = true; button.textContent = "Đang gộp…";
    // Bản nhiều dữ liệu đứng trước để thông tin còn trống được bổ sung từ nó.
    const payload = { keep_id: keep, merge_ids: selected().map(m => m.id) };
    try {
      try { await api.post("/api/customers/merge", payload); }
      catch (error) {
        if (!/không phải cùng một người/.test(error.message) || !confirm(`${error.message}\n\nVẫn gộp?`)) throw error;
        await api.post("/api/customers/merge", { ...payload, confirm_conflicts: true });
      }
      say(`Đã gộp ${payload.merge_ids.length} bản "${group.name}".`, "success");
      await load();
    } catch (error) { say(error.message, "danger"); render(); }
  };

  render();
  return h("div", { class: "card mb-3" }, h("div", { class: "card-body" },
    h("h3", { class: "mb-2 text-break" }, group.name, " ", h("span", { class: "badge bg-yellow-lt" }, `${group.members.length} bản`)),
    body, summary, button));
}

function renderGroups() {
  const term = $("q").value.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  const plain = text => String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  const list = state.groups.filter(g => g.kind === state.kind && (!term || plain(g.name).includes(term) || g.members.some(m => digits(m.phone).includes(term))));
  for (const badge of document.querySelectorAll("[data-count]")) badge.textContent = state.groups.filter(g => g.kind === badge.dataset.count).length;
  $("hint").textContent = HINTS[state.kind];
  const nodes = list.slice(0, state.shown).map(groupCard);
  if (list.length > state.shown) nodes.push(h("button", { type: "button", class: "btn w-100", onclick: () => { state.shown += 20; renderGroups(); } }, `Xem thêm ${list.length - state.shown} nhóm`));
  $("groups").replaceChildren(...(nodes.length ? nodes : [h("div", { class: "card" }, h("div", { class: "card-body text-center text-secondary py-4" }, "Không còn nhóm trùng nào ở mục này 🎉"))]));
}

function renderHistory(items) {
  $("history").replaceChildren(...(items.length ? items.map(item => h("div", { class: "list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2" },
    h("div", { class: "text-break" },
      h("div", { class: "fw-medium" }, `${item.keep_name} ${item.keep_phone || ""}`),
      h("div", { class: "text-secondary small" }, `${new Date(item.created_at).toLocaleString("vi-VN")} • gộp ${item.merged.length} bản (${item.merged.map(m => m.phone || "không SĐT").join(", ")}) • chuyển ${item.moved} mục`)),
    item.undone ? h("span", { class: "badge bg-secondary-lt" }, "Đã hoàn tác")
      : h("button", { type: "button", class: "btn btn-sm", onclick: async event => {
        if (!confirm(`Hoàn tác: tách lại ${item.merged.length} bản của "${item.keep_name}" và trả dữ liệu về như trước khi gộp?`)) return;
        event.target.disabled = true;
        try { await api.post("/api/customers/merge", { undo_id: item.id }); say("Đã hoàn tác lần gộp", "success"); await load(); }
        catch (error) { say(error.message, "danger"); event.target.disabled = false; }
      } }, "Hoàn tác")))
    : [h("div", { class: "list-group-item text-secondary" }, "Chưa gộp lần nào.")]));
}

let first = true;
async function load() {
  try {
    const [{ groups }, { items }] = await Promise.all([api.get("/api/customers/duplicates"), api.get("/api/customers/merge")]);
    state.groups = groups;
    if (first) { state.kind = ["same_phone", "no_phone", "diff_phone"].find(k => groups.some(g => g.kind === k)) || "same_phone"; first = false; }
    for (const b of $("filters").children) b.classList.toggle("active", b.dataset.kind === state.kind);
    renderGroups(); renderHistory(items);
  } catch (error) { say(error.message, "danger"); }
}
$("filters").addEventListener("click", event => {
  const button = event.target.closest("[data-kind]"); if (!button) return;
  state.kind = button.dataset.kind; state.shown = 20;
  for (const b of $("filters").children) b.classList.toggle("active", b === button);
  renderGroups();
});
$("q").addEventListener("input", () => { state.shown = 20; renderGroups(); });
$("groups").replaceChildren(h("p", { class: "text-secondary" }, "Đang tải…"));
load();
