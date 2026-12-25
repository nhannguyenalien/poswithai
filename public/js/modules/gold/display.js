export const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const money = (n) => Number(n).toLocaleString("vi-VN");
export const stamp = (t) =>
  new Date(t).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
export function render(c, page = 0) {
  const pages = Math.max(1, Math.ceil(c.prices.length / 8)),
    i = page % pages;
  const factor = c.unit === "luong" ? 10 : 1;
  const tpl = c.theme === "custom" ? c.template : null;
  const replace = (s, v) =>
    s.replace(/{{(\w+)}}/g, (_, k) => (Object.hasOwn(v, k) ? v[k] : ""));
  const rows = c.prices
    .slice(i * 8, i * 8 + 8)
    .map((p) =>
      replace(
        tpl?.row ||
          "<tr><td>{{LOAI_VANG}}</td><td>{{GIA_MUA}}</td><td>{{GIA_BAN}}</td></tr>",
        {
          LOAI_VANG: esc(p.name),
          GIA_MUA: money(p.buy * factor),
          GIA_BAN: money(p.sell * factor),
        },
      ),
    )
    .join("");
  const bg =
    { ruby: "#610e24", jade: "#053931", ink: "#0b172a" }[c.theme] || "#101725";
  const html = replace(
    tpl?.html ||
      `<header>${c.logo ? '<img src="' + esc(c.logo) + '">' : ""}<div><b>{{SHOP_NAME}}</b><small>{{SHOP_ADDRESS}} · {{SHOP_PHONE}}</small></div><aside>{{CURRENT_DATE}}<small>VNĐ / ${factor === 10 ? "lượng" : "chỉ"} · ${i + 1}/${pages}</small></aside></header><table><thead><tr><th>Loại vàng</th><th>Mua vào</th><th>Bán ra</th></tr></thead><tbody>{{PRICE_LIST}}</tbody></table><footer><span>{{MARQUEE_TEXT}}</span></footer>`,
    {
      SHOP_NAME: esc(c.shop),
      SHOP_ADDRESS: esc(c.address),
      SHOP_PHONE: esc(c.phone),
      CURRENT_DATE: tpl ? new Date().toLocaleDateString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"}) : stamp(new Date()),
      CLOCK: new Date().toLocaleTimeString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"}),
      UNIT: factor === 10 ? "VNĐ/LƯỢNG" : "VNĐ/CHỈ",
      MARQUEE_TEXT: esc(c.message),
      PRICE_LIST: rows,
    },
  );
  if (tpl && /body\s*\{/.test(tpl.css)) {
    return `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>
      html{font-size:min(.95vw,1.65vh)}body{margin:0;overflow:hidden;background:#111}
      *{box-sizing:border-box}${tpl.css}</style>${html}`;
  }
  return `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>
*{box-sizing:border-box}body{margin:0;background:linear-gradient(120deg,${bg},#070d18);color:white;font: bold min(4vw,7vh) Arial;display:flex;flex-direction:column;height:100vh;padding:2vh 3vw;gap:2vh;overflow:hidden}
header{display:flex;align-items:center;gap:2vw;font-size:min(3vw,6vh)}header img{height:10vh}small,aside,th,footer{font-size:min(2vw,4vh)}small{display:block;font-weight:400;margin-top:1vh}aside{margin-left:auto;text-align:right}table{width:100%;flex:1;border-collapse:collapse;table-layout:fixed}th,td{padding:1vh 2vw;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}th{background:${esc(c.accent)};color:#101725}td:last-child,b,footer{color:${esc(c.accent)}}tr:nth-child(even){background:#ffffff0d}td:first-child,th:first-child{text-align:left}td:first-child{font-size:.78em}footer{overflow:hidden;white-space:nowrap}span{display:inline-block;padding-left:100%;animation:run 28s linear infinite}@keyframes run{to{transform:translateX(-100%)}}${tpl?.css || ""}</style>${html}`;
}
