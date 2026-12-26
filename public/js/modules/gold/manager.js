import { parseSource } from "./sources.js";
import { requireLogin } from "/js/auth.js";
import { initSidebar } from "/js/sidebar.js?v=20261201d";
import { api } from "/js/api.js?v=20261202a";
import { esc, money, render } from "./display.js";
import { fillWorld } from "./world.js";
import { historyPanel } from "./history.js";
requireLogin();
initSidebar();
const $ = (id) => document.getElementById(id),
  url = "/api/gold/boards";
const run = (fn) => async () => {
  try {
    await fn();
  } catch (e) {
    const msg = $("board").querySelector("footer").hidden ? $("notice") : $("info");
    msg.textContent = e.message || "Chưa thực hiện được. Vui lòng thử lại.";
    msg.style.color = "#a11b28";
    msg.scrollIntoView({block:"nearest"});
  }
};
const fields = [
  "shop",
  "phone",
  "address",
  "message",
  "theme",
  "unit",
  "accent",
  "slug",
];
let b,
  c,
  list,
  page = 0,
  dirty = false;
function saveLabel() {
  const on = $("enabled").checked;
  $("save").textContent = on !== !!b?.config?.enabled
    ? (on ? "Lưu và bật TV" : "Lưu và tắt TV")
    : "Lưu thay đổi";
}
$("arrange").ontoggle = () => $("quotes").classList.toggle("expanded", $("arrange").open);
function draw() {
  $("prices").innerHTML =
    list
      .map(
        (p, i) =>
          `<tr><td>${esc(p.name)}<small class="quoteError" id="quoteError${i}"></small></td>${["buy", "sell"].map((k) => `<td><input aria-label="${esc(p.name)} ${k==="buy"?"mua vào":"bán ra"}" data-k="${k}" type=number inputmode="numeric" min=1 max=2147483647 value="${p[k] || ""}"></td>`).join("")}<td>${spread(p)}</td><td><input type=checkbox data-k=show ${p.show ? "checked" : ""}></td><td><input data-k=label value="${esc(p.label)}"></td><td><button data-dir="-1">↑</button> <button data-dir="1">↓</button></td></tr>`,
      )
      .join("") || "<tr><td>Thêm loại vàng trước khi nhập giá.</td></tr>";
  preview();
}
function preview() {
  for (const k of fields) c[k] = $(k).value.trim();
  for (const k of ["enabled", "world"]) c[k] = $(k).checked;
  c.items = list.map(({ id, show, label }) => ({ id, show, label }));
  saveLabel();
  if ($("enabled").checked !== !!b.config?.enabled) $("notice").textContent = "Bấm “" + $("save").textContent + "” để áp dụng.";
  else if ($("notice").textContent.startsWith("Bấm “")) status();
  $("next").hidden = list.filter(p=>p.show && p.sell).length <= 8;
  $("preview").srcdoc = render(
    {
      ...c,
      template: c.templates[c.selected],
      prices: list
        .filter((p) => p.show && p.sell)
        .map((p) => ({ ...p, name: p.label || p.name })),
    },
    page,
  );
}
function spread(p) {
  return p.buy && p.sell ? money(p.sell - p.buy) : "—";
}
function checkRow(tr, p) {
  const buy = tr.querySelector("[data-k=buy]");
  const sell = tr.querySelector("[data-k=sell]");
  const note = tr.querySelector(".quoteError");
  const old = b.prices.find(x => x.id === p.id);
  for (const el of [buy,sell]) {
    el.removeAttribute("aria-invalid");
    el.removeAttribute("aria-describedby");
  }
  note.textContent = "";
  function warn(el, message) {
    note.textContent = message;
    el.setAttribute("aria-invalid","true");
    el.setAttribute("aria-describedby",note.id);
    return el;
  }
  for (const el of [buy,sell]) {
    if (!el.validity.valid) return warn(el, "Nhập số đồng nguyên từ 1 đến 2.147.483.647.");
  }
  if (!buy.value && !sell.value && !old.buy && !old.sell) return;
  if (!buy.value) return warn(buy, "Nhập giá mua vào.");
  if (!sell.value) return warn(sell, "Nhập giá bán ra.");
  if (p.buy > p.sell) return warn(sell, "Giá bán thấp hơn giá mua " + money(p.buy-p.sell) + " đ. Kiểm tra lại hai giá.");
}
$("prices").oninput = ({ target: x }) => {
  const tr = x.closest("tr"),
    p = list[tr.sectionRowIndex];
  p[x.dataset.k] =
    x.type === "checkbox"
      ? x.checked
      : x.type === "number"
        ? Number(x.value)
        : x.value;
  tr.cells[3].textContent = spread(p);
  if (tr.querySelector("[aria-invalid]")) checkRow(tr,p);
};
function change() {
  dirty = true;
  $("info").style.color = "";
  $("info").textContent = "Có thay đổi chưa lưu";
  preview();
}
$("prices").onclick = ({ target: x }) => {
  if (!x.dataset.dir) return;
  const i = x.closest("tr").sectionRowIndex,
    j = i + Number(x.dataset.dir);
  if (list[j]) {
    [list[i], list[j]] = [list[j], list[i]];
    draw();
    change();
  }
};
function editor() {
  $("selected").replaceChildren(
    ...c.templates.map((t, i) => new Option(t.name, i)),
  );
  $("selected").value = c.selected;
  const t = c.templates[c.selected];
  $("editor").hidden = !t;
  if (t)
    for (const k of ["name", "html", "row", "css"]) {
      $(k).value = t[k];
      $(k).oninput = () => {
        t[k] = $(k).value;
        if (k === "name") $("selected").selectedOptions[0].text = t.name;
      };
    }
}
$("selected").oninput = () => {
  c.selected = Number($("selected").value);
  editor();
};
$("add").onclick = () => {
  if (c.templates.length >= 10) return alert("Tối đa 10 mẫu");
  c.selected =
    c.templates.push({
      name: "Mẫu " + (c.templates.length + 1),
      html: "<header>{{SHOP_NAME}}</header><table>{{PRICE_LIST}}</table>",
      row: "<tr><td>{{LOAI_VANG}}</td><td>{{GIA_MUA}}</td><td>{{GIA_BAN}}</td></tr>",
      css: "",
    }) - 1;
  $("theme").value = "custom";
  editor();
  change();
};
$("remove").onclick = () => {
  c.templates.splice(c.selected, 1);
  c.selected = 0;
  if (!c.templates.length) $("theme").value = "ruby";
  editor();
  change();
};
$("logo").onchange = () => {
  const f = $("logo").files[0];
  if (!f) return;
  if (f.size > 65000) return alert("Logo quá lớn");
  const r = new FileReader();
  r.onload = () => {
    c.logo = r.result;
    change();
  };
  r.readAsDataURL(f);
};
$("clearLogo").onclick = () => {
  c.logo = "";
  $("logo").value = "";
  change();
};
$("next").onclick = () => {
  page++;
  preview();
};
$("copy").onclick = run(async () => {
  if (!$("link").href) throw Error("Chưa phát bảng");
  try { await navigator.clipboard.writeText($("link").href); }
  catch {
    const range = document.createRange();
    range.selectNodeContents($("link"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("code").textContent = "Link đã được chọn. Hãy sao chép thủ công.";
    return;
  }
  $("code").textContent = "Đã sao chép";
});
$("pair").onclick = run(async () => {
  $("code").scrollIntoView({block:"center"});
  $("code").textContent =
    "Mở " +
    location.origin +
    "/gold-tv.html và nhập " +
    (await api.post(url, { action: "pair" })).code +
    " trong 5 phút";
});
async function save(rotate = false) {
  preview();
  $("info").style.color = "";
  const prices = [];
  let first;
  for (const [i,p] of list.entries()) {
    const old = b.prices.find(x => x.id === p.id);
    const tr = $("prices").rows[i];
    const changed = ["buy","sell"].some(k => {
      const el = tr.querySelector("[data-k="+k+"]");
      return el.validity.badInput || el.value !== String(old[k] || "");
    });
    const invalid = checkRow(tr,p);
    if (!changed) continue;
    if (invalid) first ||= invalid;
    else if (p.buy && p.sell) prices.push({id:p.id,buy:p.buy,sell:p.sell});
  }
  if (first) {
    first.focus({preventScroll:true});
    first.scrollIntoView({block:"center",inline:"nearest"});
    $("info").style.color = "#a11b28";
    $("info").textContent = "Chưa lưu. Kiểm tra " + list[first.closest("tr").sectionRowIndex].name + ".";
    return;
  }
  $("info").textContent = "Đang lưu…";
  $("board").inert = true;
  $("save").disabled = true;
  try {
    const r = await api.post(url, {
      version: b.version,
      config: c,
      slug: c.slug,
      prices,
      rotate,
    });
    dirty = false;
    try { await load(); } catch {
      throw Error("Đã lưu nhưng chưa tải lại được bảng giá. Hãy tải lại trang.");
    }
    $("info").textContent = r.changed ? "Đã lưu giá" : "Đã lưu cài đặt";
  } finally {
    $("board").inert = false;
    $("save").disabled = false;
  }
}
$("save").onclick = run(() => save());
$("rotate").onclick = run(
  () =>
    confirm("Lưu và đổi khóa? TV dùng khóa cũ sẽ ngừng phát sau đồng bộ.") &&
    save(true),
);
function status() {
  const waiting = b.pending || (b.version > 0 && b.version !== b.published_version);
  const live = !!(b.config?.enabled && b.token && b.version === b.published_version);
  $("sync").hidden = !waiting || !b.ready;
  $("notice").textContent = !b.ready ? "Dịch vụ lưu lịch sử hoặc phát TV chưa sẵn sàng."
    : waiting ? [b.pending && "Lịch sử chưa lưu xong.", b.version !== b.published_version && "TV có thể vẫn hiển thị bản cũ."].filter(Boolean).join(" ")
    : live ? "Ai có link đều xem được bảng giá đã phát." : "Bật “Phát lên TV” rồi lưu để nhận link.";
  for (const id of ["link","pair","copy"]) $(id).hidden = !live;
  if (live) $("link").href = location.origin + "/gold-tv.html?b=" + (b.slug || b.token);
  else $("link").removeAttribute("href");
  $("link").textContent = live ? $("link").href : "";
  $("code").textContent = "";
}
async function retry() {
  $("sync").hidden = true;
  $("notice").textContent = "Đang cập nhật…";
  try {
    await api.post(url, {action:"sync"});
    const latest = await api.get(url);
    if (latest.version !== b.version) {
      $("notice").textContent = "Bảng giá đã thay đổi ở nơi khác. Tải lại trước khi lưu.";
      return;
    }
    b = latest;
  } catch { /* Keep the last confirmed state and allow another attempt. */ }
  status();
}
$("sync").onclick = run(async () => {
  $("board").inert = true;
  try { await retry(); } finally { $("board").inert = false; }
});
let sourceConfig = {};
$("source").oninput = () => {
  sourceConfig = {};
};
$("ask").onclick = run(async () => {
  $("answer").textContent = (
    await api.post(url, { action: "chat", text: $("question").value })
  ).answer;
});
async function load() {
  b = await api.get(url);
  $("assistantBox").hidden = !b.chat;
  $("feeds").replaceChildren(
    ...(b.sources || []).map((name, index) => {
      const x = document.createElement("button");
      x.textContent = "Tải " + name;
      x.onclick = run(async () => {
        const { raw, config } = await api.post(url, { action: "feed", index });
        sourceConfig = config;
        $("source").value = raw;
        $("parse").click();
      });
      return x;
    }),
  );
  $("type").dispatchEvent(new Event("change"));
  c = {
    shop: b.tenant_name,
    theme: "ruby",
    unit: "chi",
    accent: "#ffd575",
    templates: [],
    selected: 0,
    items: [],
    ...structuredClone(b.config),
    slug: b.slug || "",
  };
  for (const k of fields) $(k).value = c[k] || "";
  for (const k of ["enabled", "world"]) $(k).checked = !!c[k];
  list = b.prices
    .map((p) => {
      const i = c.items.findIndex((x) => x.id === p.id);
      return {
        ...p,
        label: "",
        show: !b.version,
        ...c.items[i],
        index: i === -1 ? 999 : i,
      };
    })
    .sort((a, b) => a.index - b.index);
  $("code").textContent = "";
  status();
  if (!$("sync").hidden) {
    $("board").inert = true;
    try { await retry(); } finally { $("board").inert = false; }
  }
  for (const id of ["dest", "type"])
    $(id).replaceChildren(
      ...(id === "type" ? [new Option("Tất cả loại", "")] : []),
      ...list.map((p) => new Option(p.name, p.id)),
    );
  editor();
  draw();
  $("enabled").disabled = false;
  if ($("choose").open) showGallery();
  $("save").disabled = false;
}
window.onbeforeunload = (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
};
$("market").onclick = run(async () =>
  fillWorld(document, await api.get("/api/gold-tv?world")),
);
$("parse").onclick = run(() => {
  const s = $("source").value.trim(),
    p = list.find((p) => p.id === $("dest").value);
  const data = parseSource(s, sourceConfig);
  $("refs").replaceChildren();
  for (const d of data
    .filter(
      (d) =>
        d.name?.toLowerCase().includes($("filter").value.toLowerCase()) &&
        d.buy &&
        d.sell,
    )
    .slice(0, 100)) {
    const x = document.createElement("button");
    x.textContent =
      d.name +
      " · " +
      money(d.buy) +
      " / " +
      money(d.sell) +
      " · lệch bán " +
      money(d.sell - p.sell) +
      " → " +
      p.name;
    x.onclick = () => {
      p.buy = Number(d.buy);
      p.sell = Number(d.sell);
      change();
      draw();
      $("quotes").scrollIntoView({block:"center"});
    };
    $("refs").append(x);
  }
});
historyPanel($, api, url, run);
load()
  .then(() =>
    document.querySelectorAll("#board section").forEach((s, i) => {
      if (i < 2) s.oninput = change;
    }),
  )
  .catch((e) => ($("notice").textContent = e.message));

import { gallery } from "./gallery.js";
function showGallery() {
  if ($("gallery").childElementCount || !c) return;
  for (const template of gallery) {
    const card = document.createElement("button");
    const box = document.createElement("div");
    box.style.cssText = "position:relative;aspect-ratio:16/9;overflow:hidden;margin-bottom:6px";
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox","");
    frame.tabIndex = -1;
    frame.title = template.name;
    frame.style.cssText = "position:absolute;inset:0;width:600%;height:600%;transform:scale(.16666667);transform-origin:top left";
    frame.srcdoc = render({...c,theme:"custom",template,shop:c.shop || "Tiệm vàng",
      prices:["Vàng 9999","Vàng 24K","Vàng 18K","Vàng 14K"].map((name,i)=>({
        name,buy:10000000-i*900000,sell:10200000-i*900000
      }))});
    box.append(frame);
    card.append(box,template.name);
    card.onclick = () => {
      let index = c.templates.findIndex(t=>["html","css","row"].every(k=>t[k]===template[k]));
      if (index < 0) {
        if (c.templates.length >= 10) return alert("Đã đủ 10 mẫu riêng. Hãy xóa một mẫu trước khi thêm.");
        index = c.templates.push({...template}) - 1;
      }
      for (const other of $("gallery").children) other.setAttribute("aria-pressed", String(other === card));
      c.selected = index;
      $("theme").value = "custom";
      editor();
      change();
      $("preview").scrollIntoView({block:"center",behavior:"smooth"});
    };
    $("gallery").append(card);
  }
}
$("choose").ontoggle = () => { if ($("choose").open) showGallery(); };
$("enabled").oninput = change;
