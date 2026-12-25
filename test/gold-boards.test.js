import test from "node:test";
import assert from "node:assert/strict";
import { validPrices, snapshot } from "../functions/_modules/gold/boards.js";
import { flush, vnDay } from "../functions/_modules/gold/archive.js";
import { summarize } from "../public/js/modules/gold/history.js";
import { parseSource } from "../public/js/modules/gold/sources.js";
import { onRequest } from "../functions/api/gold-tv.js";

const price = {
  id: "a",
  name: "9999",
  buy: 10,
  sell: 12,
  at: "2026-03-31T17:00:00.000Z",
  batch: "private",
};
test("Gold board validates entries and only publishes selected values", () => {
  assert(validPrices([price]));
  assert(!validPrices([price, price]));
  assert(!validPrices([{ ...price, sell: 2 }]));
  const view = snapshot({
    version: 1,
    config: {
      enabled: true,
      items: [
        { id: "a", show: true },
        { id: "b", show: false },
      ],
      templates: [{ name: "private" }],
    },
    prices: [price, { ...price, id: "b" }],
  });
  assert.equal(view.prices.length, 1);
  assert(!JSON.stringify(view).includes("private"));
});
test("VN boundary, daily carry, no synthetic changes in storage", () => {
  assert.equal(vnDay(price.at), "2026-04-01");
  const data = summarize(
    [price, { ...price, buy: 9, sell: 14 }],
    "2026-04-01",
    "2026-04-02",
  );
  assert.deepEqual(data[0].slice(2), [10, 9, 10, 9, 12, 12, 14, 14, 2]);
  assert.equal(data[1].at(-1), "Chuyển tiếp");
});
test("Archive retries do not duplicate a batch after SQL outage", async () => {
  let rows,
    writes = 0,
    cleared = 0;
  const store = {
    get: () => (rows ? { json: () => rows } : null),
    put: (key, body) => {
      assert.equal(key, "history/shop/2026-04.json");
      writes++;
      rows = JSON.parse(body);
      return true;
    },
  };
  const retry = () =>
    flush(
      () => {
        if (!cleared++) throw Error();
      },
      { GOLD_HISTORY: store },
      { tenant_id: "shop", pending: [price], version: 1 },
    );
  assert.equal(await retry(), false);
  assert.equal(await retry(), true);
  assert.equal(writes, 1);
});
test("Public TV rejects stale slug and does not touch Neon", async () => {
  const env = {
    GOLD_TV: {
      get: () => ({
        text: () => "token",
        json: () => ({ enabled: true, slug: "new" }),
      }),
    },
  };
  for (const [key, status] of [
    ["old", 404],
    ["new", 200],
    ["../", 400],
  ]) {
    const res = await onRequest({
      env,
      request: new Request("https://pos.test/api/gold-tv?b=" + key),
    });
    assert.equal(res.status, status);
  }
});
test("Reference mapping and unit conversion", () => {
  assert.deepEqual(
    parseSource('{"data":[{"label":"A","m":"1.234","b":"1.300"}]}', {
      mapping: { name: "label", buy: "m", sell: "b" },
      data_path: "data",
      unit: "x1000",
    }),
    [{ name: "A", buy: 1234000, sell: 1300000 }],
  );
});

test("Excel export keeps window.exports free for SheetJS browser detection", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../public/gold-boards.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /\bid=["']exports["']/i);
  assert.match(html, /id="historyExports"/);
});
