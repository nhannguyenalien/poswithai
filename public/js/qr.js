// Vẽ mã QR lên canvas và in "phiếu QR" để dán ở quầy.
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(`Không tải được ${src}`));
    document.head.append(s);
  });
}

export async function drawQr(canvas, url, cssSize) {
  if (!window.qrcode) await loadScript("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js");
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount(), margin = 4;
  const cell = Math.max(2, Math.floor((cssSize * 2) / (count + margin * 2)));   // vẽ gấp đôi để in nét
  const size = cell * (count + margin * 2);
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#000";
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
  canvas.style.width = `${cssSize}px`; canvas.style.height = `${cssSize}px`;
}

export function printQrSheet(canvas, { title, subtitle, footer }) {
  const win = window.open("", "_blank");
  if (!win) return false;
  const d = win.document;
  d.title = "Mã QR gửi tài liệu";
  d.body.style.cssText = "font-family:system-ui,sans-serif;text-align:center;padding:40px";
  const line = (tag, text, css) => { const n = d.createElement(tag); n.textContent = text; if (css) n.style.cssText = css; d.body.append(n); };
  line("h1", title);
  const img = d.createElement("img"); img.src = canvas.toDataURL("image/png"); img.style.cssText = "width:360px;height:360px"; d.body.append(img);
  line("p", subtitle, "font-size:22px");
  if (footer) line("p", footer, "color:#555;word-break:break-all");
  img.onload = () => win.print();
  return true;
}
