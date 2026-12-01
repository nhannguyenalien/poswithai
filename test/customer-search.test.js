import test from "node:test";
import assert from "node:assert/strict";
import { cleanName, phoneDigits, searchCustomers, withNameCounts } from "../functions/_customers.js";

const c = (id, name, extra = {}) => ({ id, name, phone: null, activity: 0, ...extra });
const ids = (rows, search) => searchCustomers(rows, search).map(r => r.id);

test("full names are found despite extra spaces and punctuation in stored data", () => {
  const rows = [c("a", "Chị  Linh  "), c("b", " Chị Như  Nguyễn "), c("d", "Thủy ( Tân Tiến )"), c("e", "Vân(Dũng)")];
  for (const [search, id] of [["Chị Linh", "a"], ["chi linh ", "a"], ["Chị Như Nguyễn", "b"], ["Thủy (Tân Tiến)", "d"], ["thuy tan tien", "d"], ["Vân (Dũng)", "e"], ["Nguyễn Như", "b"]]) {
    assert.deepEqual(ids(rows, search), [id], search);
  }
});

test("an exact name beats newer partial matches, so a page limit cannot hide it", () => {
  const rows = [...Array.from({ length: 40 }, (_, i) => c(`n${i}`, `Hà Phương ${i}`)), c("old", " Hà  ")];
  assert.equal(ids(rows, "Hà")[0], "old");
});

test("matching accents come first, then the customer with activity", () => {
  const rows = [c("ha-nang", "Hạ"), c("empty", "Hà"), c("used", "Hà", { activity: 3 })];
  assert.deepEqual(ids(rows, "Hà"), ["used", "empty", "ha-nang"]);
  assert.equal(ids(rows, "ha").length, 3);
});

test("phone numbers match in any format, alone or with a name", () => {
  const rows = [c("a", "Lan", { phone: "0905 123 456" }), c("b", "Lan", { phone: "0911000222" }), c("d", "Ngọc Minh 2")];
  for (const search of ["0905123456", "0905.123.456", "+84 905 123 456", "123456", "Lan 0905", "Lan — 0905 123 456"]) {
    assert.deepEqual(ids(rows, search), ["a"], search);
  }
  assert.deepEqual(ids(rows, "Ngọc Minh 2"), ["d"]);
  assert.deepEqual(ids(rows, "không có ai"), []);
  assert.deepEqual(ids(rows, "()"), []);
  assert.equal(ids(rows, "").length, 3);
});

test("name cleanup, phone digits and duplicate counting", () => {
  assert.equal(cleanName("  Cô   Kim "), "Cô Kim");
  assert.equal(phoneDigits("+84 905-123-456"), "0905123456");
  assert.deepEqual(withNameCounts([c("a", "Cô Kim"), c("b", " cô  kim "), c("d", "Cô Liễu")]).map(r => r.same_name_count), [2, 2, 1]);
});
