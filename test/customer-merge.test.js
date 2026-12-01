import test from "node:test";
import assert from "node:assert/strict";
import { groupDuplicates, mergeConflicts } from "../functions/_customer-merge.js";

const m = (id, name, phone = null, links = 0, created_at = "2026-01-01") => ({ id, name, phone, links, created_at });

test("groups by cleaned name, classifies by phone and suggests the record to keep", () => {
  const groups = groupDuplicates([
    m("a1", "Cô  Kim ", "0905 111 222"), m("a2", "cô kim", "+84905111222", 3), m("a3", "Cô Kim"),
    m("b1", "Phúc Huy", null, 1, "2026-02-01"), m("b2", "Phúc Huy", null, 1, "2026-01-01"),
    m("c1", "Hà", "0900000001"), m("c2", "Hà", "0900000002"),
    m("d1", "Hạ"), m("e1", "Một mình"),
  ]);
  assert.deepEqual(groups.map(g => [g.name, g.kind, g.members.map(x => x.id)]), [
    ["cô kim", "same_phone", ["a2", "a1", "a3"]],
    ["Phúc Huy", "no_phone", ["b2", "b1"]],
    ["Hà", "diff_phone", ["c1", "c2"]],
  ]);
});

test("reports conflicts that suggest two different people", () => {
  assert.deepEqual(mergeConflicts([m("a", "An", "0905111222"), { ...m("b", " an "), tax_code: "" }]), []);
  assert.deepEqual(mergeConflicts([{ ...m("a", "An", "0905111222"), tax_code: "1", id_card: "9" }, { ...m("b", "Bình", "0911"), tax_code: "2", id_card: "8" }]),
    ["tên khác nhau", "số điện thoại khác nhau", "mã số thuế khác nhau", "số CCCD khác nhau"]);
});
