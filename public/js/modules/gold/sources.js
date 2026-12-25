export function parsePrice(raw, transform = {}) {
  if (raw === null || raw === undefined) return NaN;
  let s = String(raw).trim();
  if (typeof raw === "number" && !Number.isInteger(raw))
    s = String(Math.round(raw));
  // bỏ phần thập phân kiểu "14250.00" (chỉ khi đúng 1-2 chữ số sau dấu chấm cuối và không phải nhóm nghìn)
  s = s.replace(/[.,]\d{1,2}$/, "");
  const digits = s.replace(/\D/g, "");
  if (!digits) return NaN;
  let n = parseInt(digits, 10);
  const unit = String(transform.unit || "");
  const m = unit.match(/^x(\d+)$/i);
  if (m) n *= parseInt(m[1], 10);
  return n;
}

const getPath = (obj, path) => {
  if (!path) return obj;
  return String(path)
    .split(".")
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
};

export function parseSource(s, cfg = {}) {
  let rows;
  if (s.startsWith("<")) {
    const root = document.createElement("template");
    root.innerHTML = s;
    rows = [...root.content.querySelectorAll(cfg.row_selector || "tr")].map(
      (tr) =>
        ["name", "buy", "sell"].map((k, i) =>
          tr
            .querySelector(
              cfg[k + "_selector"] || "td:nth-child(" + (i + 1) + ")",
            )
            ?.textContent.trim(),
        ),
    );
  } else {
    rows = getPath(JSON.parse(s), cfg.data_path).map((obj) =>
      ["name", "buy", "sell"].map((k) => getPath(obj, cfg.mapping?.[k] || k)),
    );
  }
  const inc = cfg.include && new RegExp(cfg.include, "i"),
    exc = cfg.exclude && new RegExp(cfg.exclude, "i");
  const price = (x) => parsePrice(x, cfg.transform || { unit: cfg.unit });
  return rows
    .filter(([name]) => (!inc || inc.test(name)) && !exc?.test(name))
    .map(([name, buy, sell]) => ({
      name: String(name || ""),
      buy: price(buy),
      sell: price(sell),
    }));
}
