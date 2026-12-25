import { esc, money, stamp } from "./display.js";
const day = (t) => new Date(+new Date(t) + 25200000).toISOString().slice(0, 10);
export function summarize(rows, from, to) {
  const out = [],
    last = new Map();
  let i = 0;
  for (
    let t = Date.parse(from);
    t <= Date.parse(to) && t <= Date.now() + 25200000;
    t += 86400000
  ) {
    const d = day(t),
      groups = new Map();
    while (i < rows.length && day(rows[i].at) <= d) {
      const r = rows[i++];
      last.set(r.id, r);
      if (!r.seed) {
        if (!groups.has(r.id)) groups.set(r.id, []);
        groups.get(r.id).push(r);
      }
    }
    for (const [id, r] of last) {
      const a = groups.get(id) || [];
      const stats = (k) => {
        const values = a.length ? a.map((x) => x[k]) : [r[k]];
        return [values[0], Math.min(...values), Math.max(...values), r[k]];
      };
      out.push([
        d,
        r.name,
        ...stats("buy"),
        ...stats("sell"),
        a.length || "Chuyển tiếp",
      ]);
    }
  }
  return out;
}
export function historyPanel($, api, url, run) {
  $("from").value = day(Date.now() - 6 * 86400000);
  $("to").value = day(Date.now());
  let table,
    file,
    seq = 0;
  function clear() {
    seq++;
    $("result").replaceChildren();
    $("chart").replaceChildren();
    $("caption").textContent = "";
    $("historyExports").hidden = true;
  }
  for (const id of ["type", "from", "to", "mode"]) $(id).onchange = clear;
  $("load").onclick = run(async () => {
    clear();
    const n = seq,
      [from, to, type, mode] = ["from", "to", "type", "mode"].map(
        (k) => $(k).value,
      );
    const { rows } = await api.get(
      url + "?" + new URLSearchParams({ from, to, type }),
    );
    if (n !== seq) return;
    const daily = mode === "daily";
    const data = daily
      ? summarize(rows, from, to)
      : rows
          .filter((r) => !r.seed)
          .map((r) => [stamp(r.at), r.name, r.buy, r.sell]);
    const head = daily
      ? [
          "Ngày",
          "Loại",
          ...["Mua", "Bán"].flatMap((k) =>
            ["đầu", "thấp", "cao", "cuối"].map((i) => k + " " + i),
          ),
          "Số lần",
        ]
      : ["Giờ Việt Nam", "Loại", "Mua", "Bán"];
    file = "gia-vang-" + from + "-" + to;
    table = [head, ...data];
    $("caption").textContent =
      $("shop").value +
      " · " +
      from +
      " — " +
      to +
      " · " +
      data.length +
      " dòng";
    if (!data.length) return;
    $("historyExports").hidden = false;
    $("result").innerHTML =
      "<table><thead><tr>" +
      head.map((h) => "<th>" + h + "</th>").join("") +
      "</tr></thead><tbody>" +
      data
        .map(
          (a) =>
            "<tr>" +
            a
              .map(
                (x) =>
                  "<td>" +
                  (typeof x === "number" ? money(x) : esc(x)) +
                  "</td>",
              )
              .join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table>";
    if (type && data.length > 1) {
      const series = [daily ? 5 : 2, daily ? 9 : 3].map((k) =>
        data.map((a) => a[k]),
      );
      const min = Math.min(...series.flat()),
        max = Math.max(...series.flat());
      $("chart").innerHTML =
        "Mua (xanh) · Bán (đỏ) · " +
        money(min) +
        " — " +
        money(max) +
        '<svg viewBox="0 0 800 130">' +
        series
          .map(
            (a, j) =>
              '<polyline fill="none" stroke="' +
              (j ? "#ac334a" : "#00776c") +
              '" stroke-width="2" points="' +
              a
                .map(
                  (v, i) =>
                    (i * 800) / (a.length - 1) +
                    "," +
                    (120 - (110 * (v - min)) / (max - min || 1)),
                )
                .join(" ") +
              '"/>',
          )
          .join("") +
        "</svg>";
    }
  });
  $("historyExports").onclick = async (e) => {
    const kind = e.target.textContent;
    if (kind === "In / PDF") return window.print();
    if (kind === "Excel") {
      if (!window.XLSX) {
        const s = document.createElement("script");
        s.src =
          "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
        s.onload = () => e.target.click();
        s.onerror = () => alert("Không tải được Excel. Có thể xuất CSV.");
        document.head.append(s);
        return;
      }
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet(table),
        "Giá vàng",
      );
      return XLSX.writeFile(book, file + ".xlsx");
    }
    const csv = kind === "CSV";
    const value = csv
      ? "\ufeff" +
        table
          .map((row) =>
            row
              .map(
                (x) =>
                  '"' +
                  String(x)
                    .replace(/^\s*[=+@-]/, "'$&")
                    .replaceAll('"', '""') +
                  '"',
              )
              .join(","),
          )
          .join("\r\n")
      : JSON.stringify(table);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([value], { type: csv ? "text/csv" : "application/json" }),
    );
    a.download = file + (csv ? ".csv" : ".json");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
