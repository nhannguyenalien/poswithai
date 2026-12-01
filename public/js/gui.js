// Trang công khai: khách điền thông tin, chọn file và gửi cho cửa hàng (không cần đăng nhập).
// Với link riêng của khách (#k.…) thì đã biết khách là ai: chỉ chọn file rồi gửi.
import { CATEGORY_LABELS, formatSize } from "./documents-format.js?v=20261126a";
import { compressImage, isCompressible } from "./image-compress.js?v=20261123d";

const $ = id => document.getElementById(id);
const slug = decodeURIComponent(location.hash.slice(1));
const CUSTOMER_CATEGORIES = ["invoice", "contract", "id_document", "form", "receipt", "other"];
const LABELS = { ...CATEGORY_LABELS, form: "Phiếu đã ký" };
let info = null;
let picked = [];          // { file, original }
let busy = 0;

function show(name) { for (const id of ["state-loading", "state-error", "state-ready"]) $(id).hidden = id !== `state-${name}`; }
function el(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
const api = `/api/public-upload/${encodeURIComponent(slug)}`;

async function load() {
  try {
    const res = await fetch(api);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { $("err-msg").textContent = res.status >= 500 ? "Hệ thống đang bận, vui lòng thử lại sau ít phút." : (data.message || "Link không hợp lệ."); show("error"); return; }
    info = data;
    $("shop").textContent = data.business_name || "";
    $("title").textContent = data.title;
    $("instructions").textContent = data.instructions || "";
    $("hint").textContent = `PDF, Word, Excel, ảnh • tối đa ${data.max_files} file`;
    $("files").accept = [...data.allowed_extensions, "heic", "heif"].map(e => `.${e}`).join(",");
    for (const key of CUSTOMER_CATEGORIES) if (data.categories.includes(key)) $("category").append(new Option(LABELS[key], key));
    $("camera-wrap").hidden = !matchMedia("(pointer: coarse)").matches;
    if (data.customer_name) {
      $("who").hidden = true;
      $("title").textContent = `Xin chào ${data.customer_name} 👋`;
      $("instructions").textContent = "Chọn file hoặc chụp ảnh giấy tờ, rồi bấm Gửi.";
      $("picked").after($("note-wrap"));            // chọn file là việc chính, ghi chú để sau
    } else {
      try { $("name").value = localStorage.getItem("gui_name") || ""; $("phone").value = localStorage.getItem("gui_phone") || ""; } catch { /* trình duyệt chặn storage */ }
    }
    show("ready");
    if (data.turnstile_site_key) startTurnstile(data.turnstile_site_key);
  } catch { $("err-msg").textContent = "Không kết nối được. Vui lòng kiểm tra mạng và tải lại trang."; show("error"); }
}

function renderPicked() {
  $("picked").hidden = !picked.length;
  $("picked").replaceChildren(...picked.map((item, index) => {
    const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2");
    const size = item.file.size < item.original ? `${formatSize(item.original)} → ${formatSize(item.file.size)}` : formatSize(item.file.size);
    li.append(el("span", "text-break", `${item.file.name} (${size})`));
    const remove = el("button", "btn btn-sm btn-ghost-danger", "Bỏ");
    remove.type = "button"; remove.onclick = () => { picked.splice(index, 1); renderPicked(); };
    li.append(remove);
    return li;
  }));
}

// Ảnh được nén ngay khi chọn (3–5 MB → ~300 KB) để gửi nhanh trên 4G.
async function addFiles(list) {
  const problems = [];
  busy++; $("submit").disabled = true; $("msg").textContent = "";
  for (let file of [...list]) {
    const original = file.size;
    if (picked.length >= info.max_files) { problems.push(`Mỗi lần gửi tối đa ${info.max_files} file`); break; }
    if (isCompressible(file)) {
      $("msg").textContent = `Đang xử lý ${file.name}…`;
      const result = await compressImage(file);
      if (result.error) { problems.push(`${file.name}: không đọc được ảnh này`); continue; }
      file = result.file;
    }
    const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
    if (!info.allowed_extensions.includes(ext)) problems.push(`${file.name}: loại file không được hỗ trợ`);
    else if (!file.size) problems.push(`${file.name}: file rỗng`);
    else if (file.size > info.max_file_mb * 1024 * 1024) problems.push(`${file.name}: lớn hơn ${info.max_file_mb} MB`);
    else picked.push({ file, original });
  }
  busy--; $("submit").disabled = busy > 0;
  $("msg").textContent = [...new Set(problems)].join("\n");
  renderPicked();
}

for (const id of ["files", "camera"]) $(id).addEventListener("change", e => { const files = [...e.target.files]; e.target.value = ""; addFiles(files); });
const drop = $("drop");
for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, e => { e.preventDefault(); drop.classList.add("over"); });
for (const type of ["dragleave", "drop"]) drop.addEventListener(type, e => { e.preventDefault(); drop.classList.remove("over"); });
drop.addEventListener("drop", e => addFiles(e.dataTransfer.files));

function problem(message, field) { $("msg").textContent = message; if (field) $(field).focus(); }

// ── Chống spam chính: Cloudflare Turnstile (thường khách không phải bấm gì) ────
// "off" = chưa bật; "failed" = không tải / không chạy được → chuyển sang bấm hình.
// "rejected" = server đã từ chối token: KHÔNG được quay lại Turnstile trong lần mở trang này, kẻo khách kẹt vòng lặp
// (widget vẫn cấp token mới ngay cả khi secret ở server bị sai).
const guard = { state: "off", token: "", widget: null, interactive: false, rejected: false };
function startTurnstile(siteKey) {
  guard.state = "loading";
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true; script.defer = true;
  script.onerror = () => { guard.state = "failed"; };
  script.onload = () => {
    try {
      guard.widget = window.turnstile.render("#turnstile", {
        sitekey: siteKey, action: "public_upload", language: "vi", size: "flexible",
        appearance: "interaction-only",                    // chỉ hiện ô khi cần khách bấm
        callback: token => { guard.token = token; guard.state = "ready"; guard.interactive = false; },
        "before-interactive-callback": () => { guard.interactive = true; },
        "expired-callback": () => { guard.token = ""; },
        "timeout-callback": () => { guard.token = ""; },
        "error-callback": () => { guard.token = ""; guard.state = "failed"; return true; },
      });
    } catch { guard.state = "failed"; }
  };
  document.head.append(script);
}
/** Chờ tối đa 8 giây để Turnstile cấp token. null = không có token. */
async function turnstileToken() {
  if (guard.state === "off" || guard.rejected) return null;
  for (let i = 0; i < 16 && !guard.token && guard.state !== "failed" && !guard.interactive; i++) await new Promise(r => setTimeout(r, 500));
  return guard.token || null;
}
/** Token chỉ dùng một lần: lấy token mới cho lần gửi sau. */
function renewTurnstile() {
  guard.token = "";
  if (guard.widget !== null) window.turnstile?.reset(guard.widget);
}

// ── Chống spam dự phòng: "Bấm vào hình ___" — một lần chạm, không phải gõ chữ ──────────
// Trả về "vé" khi bấm đúng, null nếu khách đóng hộp.
function askCaptcha() {
  return new Promise(resolve => {
    const dlg = $("captcha");
    let finished = false, question = "";
    const finish = value => { if (finished) return; finished = true; window.speechSynthesis?.cancel(); if (dlg.open) dlg.close(); resolve(value); };
    async function next(message = "") {
      $("c-options").replaceChildren(); $("c-question").textContent = "Đang tải…"; $("c-msg").textContent = message;
      try {
        const res = await fetch(`${api}/captcha`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || `Lỗi ${res.status}`);
        question = data.question;
        $("c-question").textContent = question.toUpperCase();
        $("c-options").replaceChildren(...data.options.map((option, index) => {
          const button = el("button", "", option.emoji);
          button.type = "button"; button.setAttribute("aria-label", `Hình số ${index + 1}: ${option.emoji}`);
          button.onclick = () => answer(data.token, option.id);
          return button;
        }));
      } catch { $("c-question").textContent = ""; $("c-msg").textContent = "Không tải được hình. Kiểm tra mạng rồi bấm “Đổi hình khác”."; }
    }
    async function answer(token, id) {
      for (const b of $("c-options").children) b.disabled = true;
      try {
        const res = await fetch(`${api}/captcha`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, answer: id }) });
        const data = await res.json();
        if (res.ok) return finish(data.pass);
        if (res.status === 429) { $("c-msg").textContent = data.message; $("c-options").replaceChildren(); return; }
        await next(data.message || "Chưa đúng, mời bấm lại");
      } catch { await next("Mất kết nối, mời bấm lại"); }
    }
    $("c-speak").hidden = !window.speechSynthesis;
    $("c-speak").onclick = () => {
      window.speechSynthesis.cancel();
      const speech = new SpeechSynthesisUtterance(`Bấm vào hình ${question}`);
      speech.lang = "vi-VN"; speech.rate = 0.85;
      window.speechSynthesis.speak(speech);
    };
    $("c-again").onclick = () => next();
    $("c-cancel").onclick = () => finish(null);
    dlg.onclose = () => finish(null);
    dlg.showModal();
    next();
  });
}

$("form").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  const personal = !!info.customer_name;
  const name = $("name").value.trim(), phone = $("phone").value.trim();
  if (!personal && name.length < 2) return problem("Vui lòng nhập họ tên", "name");
  if (!personal && phone.replace(/\D/g, "").length < 9) return problem("Vui lòng nhập số điện thoại hợp lệ", "phone");
  if (!picked.length) return problem("Vui lòng chọn ít nhất 1 file");
  if (picked.reduce((sum, p) => sum + p.file.size, 0) > info.max_total_mb * 1024 * 1024) return problem(`Tổng dung lượng tối đa ${info.max_total_mb} MB. Hãy gửi thành nhiều lần.`);
  busy++; $("submit").disabled = true;          // không cho bấm Gửi hai lần trong lúc chọn hình
  $("msg").textContent = guard.state === "off" || guard.rejected ? "" : "Đang kiểm tra an toàn…";
  const token = personal ? null : await turnstileToken();
  $("msg").textContent = "";
  let pass = null;
  if (!token && !personal) {
    // Turnstile đang chờ khách đánh dấu vào ô thì nhắc khách; chỉ khi nó hỏng / quá lâu mới chuyển sang bấm hình.
    if (guard.interactive && guard.state !== "failed" && !guard.rejected) {
      busy--; $("submit").disabled = false;
      $("turnstile").scrollIntoView({ block: "center" });
      return problem("Mời đánh dấu vào ô xác minh rồi bấm Gửi lần nữa");
    }
    pass = await askCaptcha();
  }
  busy--; $("submit").disabled = false;
  if (!token && !pass && !personal) return;
  const body = new FormData();
  if (token) body.set("cf-turnstile-response", token); else if (pass) body.set("captcha", pass);
  if (!personal) { body.set("name", name); body.set("phone", phone); body.set("category", $("category").value); }
  body.set("note", $("note").value);
  body.set("website", $("website").value);
  for (const item of picked) body.append("file", item.file);
  if (!personal) try { localStorage.setItem("gui_name", name); localStorage.setItem("gui_phone", phone); } catch { /* bỏ qua */ }
  $("submit").disabled = true; $("submit").textContent = "Đang gửi…"; $("msg").textContent = "";
  try {
    const res = await fetch(api, { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    if (data.code === "TURNSTILE_FAILED") { guard.rejected = true; $("turnstile").hidden = true; }   // lần bấm sau chuyển sang bấm hình
    if (!res.ok) throw new Error(data.details?.[0]?.message || data.message || `Lỗi ${res.status}`);
    const failed = (data.rejected || []).map(r => `${r.file_name}: ${r.message}`);
    $("done-code").textContent = data.code;
    $("done-detail").textContent = `Đã nhận ${data.accepted.length} file. Cửa hàng sẽ liên hệ nếu cần bổ sung.${failed.length ? `\nChưa nhận được: ${failed.join("; ")}` : ""}`;
    picked = []; renderPicked(); $("note").value = "";
    $("form").hidden = true; $("done").hidden = false;
    window.scrollTo({ top: 0 });
  } catch (error) {
    problem(error.message === "Failed to fetch" ? "Mất kết nối, vui lòng thử lại (file vẫn còn đây)" : error.message);
  } finally {
    if (token && !guard.rejected) renewTurnstile();
    $("submit").disabled = false; $("submit").textContent = "Gửi cho cửa hàng";
  }
});
$("again").onclick = () => { $("done").hidden = true; $("form").hidden = false; };
window.addEventListener("beforeunload", e => { if (picked.length) { e.preventDefault(); e.returnValue = ""; } });

load();
