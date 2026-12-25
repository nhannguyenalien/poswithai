// Vẽ biểu đồ vàng thế giới (#world-chart) và dải giá chạy (#world-ticker) bằng HTML/SVG thuần,
// đủ nhẹ cho box Android yếu (thay cho khung nhúng goldbroker / TradingView).

const STALE_MS = 10 * 60 * 1000;
const UP = "#35c46a";
const DOWN = "#ff5c5c";

const CSS =
  "#world-chart{position:relative;width:100%;height:200px;overflow:hidden;background:#111c2e;font-family:Arial,sans-serif;text-align:left}" +
  "#world-chart svg{display:block;width:100%;height:200px}" +
  "#world-chart .wc-info{position:absolute;left:16px;top:10px;color:#fff;text-shadow:0 0 6px #111c2e,0 0 6px #111c2e}" +
  "#world-chart .wc-title{font-size:18px;color:#e6c173;font-weight:bold}" +
  "#world-chart .wc-price{font-size:40px;font-weight:bold;line-height:1.2}" +
  "#world-chart .wc-price span{font-size:20px;margin-left:12px}" +
  "#world-chart .wc-time{font-size:13px;color:#aab4c4}" +
  "#world-ticker{width:100%;overflow:hidden;white-space:nowrap;font-family:Arial,sans-serif;font-size:26px;color:#fff}" +
  "#world-ticker .wt-track{display:inline-block;white-space:nowrap;animation:wt-run 40s linear infinite}" +
  "#world-ticker .wt-item{display:inline-block;margin-right:56px}" +
  "#world-ticker .wt-item b{margin:0 10px}" +
  "@keyframes wt-run{from{transform:translateX(0)}to{transform:translateX(-50%)}}" +
  ".footer-flex .ticker-wrap{min-width:0;overflow:hidden}";

export const formatPrice = (value, decimals) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export const formatChange = (change) =>
  change === null || change === undefined
    ? ""
    : `${change >= 0 ? "▲ +" : "▼ "}${change.toFixed(2)}%`;

const timeText = (ts, now) => {
  const d = new Date(ts);
  const two = (n) => (n < 10 ? `0${n}` : `${n}`);
  const text = `Cập nhật ${two(d.getHours())}:${two(d.getMinutes())} ${d.getDate()}/${d.getMonth() + 1}`;
  return now - ts > STALE_MS ? `${text} — giá cũ, đang chờ nguồn` : text;
};

export const chartHtml = (data, now = Date.now()) => {
  const gold = data.items.find((i) => i.key === "xau");
  if (!gold) return "";
  let svg = "";
  const p = data.points || [];
  if (p.length > 1) {
    const min = Math.min(...p);
    const span = Math.max(...p) - min || 1;
    // Đường giá nằm ở nửa dưới (y 95..190) để không đè lên chữ.
    const line = p
      .map(
        (v, i) =>
          `${((i / (p.length - 1)) * 1000).toFixed(1)},${(190 - ((v - min) / span) * 95).toFixed(1)}`,
      )
      .join(" ");
    svg =
      '<svg viewBox="0 0 1000 200" preserveAspectRatio="none">' +
      `<polygon points="0,200 ${line} 1000,200" fill="#e6c173" fill-opacity="0.15"/>` +
      `<polyline points="${line}" fill="none" stroke="#e6c173" stroke-width="2" vector-effect="non-scaling-stroke"/>` +
      "</svg>";
  }
  const color = gold.change >= 0 ? UP : DOWN;
  return (
    svg +
    '<div class="wc-info">' +
    '<div class="wc-title">VÀNG THẾ GIỚI (USD/oz)</div>' +
    `<div class="wc-price">$${formatPrice(gold.price, gold.decimals)}<span style="color:${color}">${formatChange(gold.change)}</span></div>` +
    `<div class="wc-time">${timeText(data.updatedAt, now)}</div>` +
    "</div>"
  );
};

const tickerItem = (i) =>
  `<span class="wt-item">${i.label.replace(/&/g, "&amp;")}<b data-price="${i.key}"></b><span data-change="${i.key}"></span></span>`;

const fillTicker = (el, data) => {
  const keys = data.items.map((i) => i.key).join(",");
  // Chỉ dựng lại khi danh sách đổi; cập nhật giá tại chỗ để chữ chạy không bị giật về đầu.
  if (el.getAttribute("data-keys") !== keys || !el.querySelector(".wt-track")) {
    const half = data.items.concat(data.items).map(tickerItem).join("");
    el.innerHTML = `<div class="wt-track">${half}${half}</div>`;
    el.setAttribute("data-keys", keys);
  }
  data.items.forEach((i) => {
    el.querySelectorAll(`[data-price="${i.key}"]`).forEach((n) => {
      n.textContent = formatPrice(i.price, i.decimals);
    });
    el.querySelectorAll(`[data-change="${i.key}"]`).forEach((n) => {
      n.textContent = formatChange(i.change);
      n.style.color = i.change >= 0 ? UP : DOWN;
    });
  });
};

// Gọi lặp lại được: chỉ vẽ khi có dữ liệu mới, hoặc khi bảng giá vừa được vẽ lại (ô còn trống).
export const fillWorld = (doc, data, now = Date.now()) => {
  const chart = doc.getElementById("world-chart");
  const ticker = doc.getElementById("world-ticker");
  if (!data || !data.items || !data.items.length || (!chart && !ticker)) return;
  if (!doc.getElementById("tv-world-style")) {
    const style = doc.createElement("style");
    style.id = "tv-world-style";
    style.textContent = CSS;
    doc.head.appendChild(style);
  }
  const stamp = `${data.updatedAt}_${now - data.updatedAt > STALE_MS}`;
  if (
    chart &&
    (chart.getAttribute("data-stamp") !== stamp || !chart.firstChild)
  ) {
    chart.innerHTML = chartHtml(data, now);
    chart.setAttribute("data-stamp", stamp);
  }
  if (
    ticker &&
    (ticker.getAttribute("data-stamp") !== stamp || !ticker.firstChild)
  ) {
    fillTicker(ticker, data);
    ticker.setAttribute("data-stamp", stamp);
  }
};
