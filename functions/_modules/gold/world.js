// Giá thế giới cho bảng giá tivi (chạy phía máy chủ).
// Giá giao ngay vàng/bạc/EUR: Swissquote. Biểu đồ, % thay đổi, S&P 500: Yahoo Finance.
// Một nguồn lỗi thì phần còn lại vẫn trả về.

const YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/";
const SWISS =
  "https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/";

const getJson = async (url, fetchImpl) => {
  const r = await fetchImpl(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

const positive = (n) =>
  typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;

// Giá giữa (mua+bán)/2 của báo giá đầu tiên.
export const parseSwiss = (json) => {
  const q =
    json &&
    json[0] &&
    json[0].spreadProfilePrices &&
    json[0].spreadProfilePrices[0];
  return q && positive(q.bid) && positive(q.ask) ? (q.bid + q.ask) / 2 : null;
};

export const parseYahoo = (json) => {
  const r = json && json.chart && json.chart.result && json.chart.result[0];
  if (!r) return null;
  const price = positive(r.meta.regularMarketPrice);
  const prev =
    positive(r.meta.previousClose) || positive(r.meta.chartPreviousClose);
  const closes = (r.indicators.quote[0].close || []).filter((v) => positive(v));
  return {
    price,
    change: price && prev ? ((price - prev) / prev) * 100 : null,
    closes,
  };
};

export async function fetchWorld(fetchImpl = fetch) {
  const safe = (p) => p.catch(() => null);
  const swiss = (pair) =>
    safe(getJson(SWISS + pair, fetchImpl).then(parseSwiss));
  const yahoo = (symbol, query = "interval=5m&range=1d") =>
    safe(
      getJson(`${YAHOO}${encodeURIComponent(symbol)}?${query}`, fetchImpl).then(
        parseYahoo,
      ),
    );

  const [xau, xag, eur, gold, silver, eurY, spx] = await Promise.all([
    swiss("XAU/USD"),
    swiss("XAG/USD"),
    swiss("EUR/USD"),
    yahoo("GC=F", "interval=15m&range=2d"),
    yahoo("SI=F"),
    yahoo("EURUSD=X"),
    yahoo("^GSPC"),
  ]);

  const item = (key, label, spot, y, decimals) => ({
    key,
    label,
    price: spot || (y && y.price) || null,
    change: y ? y.change : null,
    decimals,
  });

  const items = [
    item("spx", "S&P 500", null, spx, 2),
    item("eur", "EUR/USD", eur, eurY, 4),
    item("xau", "Vàng", xau, gold, 2),
    item("xag", "Bạc", xag, silver, 2),
  ].filter((i) => i.price);

  // Biểu đồ lấy từ hợp đồng tương lai GC=F, dịch về cùng mức với giá giao ngay đang hiển thị.
  let points = [];
  if (gold && gold.closes.length > 1) {
    const offset = xau && gold.price ? xau - gold.price : 0;
    points = gold.closes.map((v) => Math.round((v + offset) * 100) / 100);
  }

  return { updatedAt: Date.now(), items, points };
}
