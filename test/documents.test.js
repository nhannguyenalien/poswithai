import test from "node:test";
import assert from "node:assert/strict";
import { inspectUpload, cleanFileName, generateDossierCode, generateLinkToken, documentStorage, MAX_FILE_BYTES } from "../functions/_documents.js";

const bytes = (...values) => new Uint8Array([...values, ...new Array(16).fill(0)]).buffer;
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d);
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04);
const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

test("accepts supported types and ignores client-supplied MIME", () => {
  assert.deepEqual(inspectUpload("Hop dong.PDF", PDF), { ok: true, ext: "pdf", mime: "application/pdf", fileName: "Hop dong.PDF" });
  assert.equal(inspectUpload("a.docx", ZIP).mime, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(inspectUpload("a.xlsx", ZIP).ext, "xlsx");
  assert.equal(inspectUpload("a.doc", OLE).mime, "application/msword");
  assert.equal(inspectUpload("a.jpeg", bytes(0xff, 0xd8, 0xff)).ext, "jpg");
  assert.equal(inspectUpload("scan.png", PNG).mime, "image/png");
});

test("rejects executables, macro files and scripts regardless of content", () => {
  for (const name of ["x.exe", "x.html", "x.svg", "x.docm", "x.js", "noext"]) {
    const result = inspectUpload(name, PDF);
    assert.equal(result.ok, false, name);
    assert.equal(result.code, "UNSUPPORTED_FILE_TYPE");
  }
});

test("rejects content that does not match the extension", () => {
  assert.equal(inspectUpload("fake.pdf", ZIP).code, "INVALID_FILE_CONTENT");
  assert.equal(inspectUpload("fake.docx", PDF).code, "INVALID_FILE_CONTENT");
  assert.equal(inspectUpload("fake.png", PDF).code, "INVALID_FILE_CONTENT");
});

test("rejects empty and oversized files", () => {
  assert.equal(inspectUpload("a.pdf", new ArrayBuffer(0)).code, "EMPTY_FILE");
  const big = new Uint8Array(MAX_FILE_BYTES + 1); big.set([0x25, 0x50, 0x44, 0x46]);
  assert.equal(inspectUpload("a.pdf", big.buffer).code, "FILE_TOO_LARGE");
});

test("file names are stripped of paths and control characters", () => {
  assert.equal(cleanFileName("../../etc/passwd.pdf"), "passwd.pdf");
  assert.equal(cleanFileName("C:\\x\\bản scan.pdf"), "bản scan.pdf");
  assert.equal(cleanFileName('a"b<c>.pdf'), "abc.pdf");
  assert.equal(cleanFileName(""), "tai-lieu");
});

test("link tokens are high-entropy, prefixed and only the hash is derivable", async () => {
  const a = await generateLinkToken();
  const b = await generateLinkToken();
  assert.match(a.token, /^dl_[0-9a-f]{48}$/);
  assert.notEqual(a.token, b.token);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  assert.ok(!a.prefix.includes(a.token.slice(12)));
});

test("dossier codes are dated and unambiguous", () => {
  assert.match(generateDossierCode(new Date("2026-11-23T10:00:00Z")), /^HS-20261123-[A-HJ-NP-Z2-9]{4}$/);
});

test("storage readiness requires all credentials and supports fallback S3_* vars", () => {
  assert.equal(documentStorage({}).ready, false);
  assert.equal(documentStorage({ DOCUMENTS_BUCKET: "b" }).ready, false);
  assert.equal(documentStorage({ DOCUMENTS_BUCKET: "b", S3_REGION: "r", S3_ACCESS_KEY_ID: "k", S3_SECRET_ACCESS_KEY: "s" }).ready, true);
});

import { normalizeSlots, slotProgress, DEFAULT_TEMPLATES, REF_TYPES } from "../functions/_documents.js";

test("every transaction type has a default checklist with unique keys", () => {
  for (const type of REF_TYPES) {
    const slots = DEFAULT_TEMPLATES[type];
    assert.ok(Array.isArray(slots), type);
    assert.equal(new Set(slots.map(s => s.key)).size, slots.length, type);
  }
  assert.equal(DEFAULT_TEMPLATES.gold_order.filter(s => s.required).length, 5);   // ô thanh toán là tuỳ chọn
});

test("custom template lines become unique, Vietnamese-safe keys", () => {
  const { slots } = normalizeSlots([{ label: "Phiếu cân", required: true }, { label: "Phiếu cân" }, { label: "  " }, { label: "Đơn đặt hàng" }, { label: "other" }]);
  assert.deepEqual(slots.map(s => s.key), ["phieu_can", "phieu_can_2", "don_dat_hang", "other_doc"]);
  assert.equal(slots[0].required, true);
  assert.ok(normalizeSlots("x").error);
  assert.ok(normalizeSlots(Array.from({ length: 13 }, (_, i) => ({ label: `g${i}` }))).error);
});

test("slot progress prefers approved, then pending, then rejected with the latest note", () => {
  const slots = [{ key: "a", label: "A", required: true }, { key: "b", label: "B" }, { key: "c", label: "C" }, { key: "d", label: "D" }];
  const docs = [
    { slot_key: "a", status: "rejected", review_note: "mờ", created_at: "2026-01-01" },
    { slot_key: "a", status: "approved", created_at: "2026-01-02" },
    { slot_key: "b", status: "pending", created_at: "2026-01-02" },
    { slot_key: "c", status: "rejected", review_note: "cũ", created_at: "2026-01-01" },
    { slot_key: "c", status: "rejected", review_note: "mới", created_at: "2026-01-03" },
  ];
  const result = Object.fromEntries(slotProgress(slots, docs).map(s => [s.key, s]));
  assert.equal(result.a.status, "approved");
  assert.equal(result.a.reject_note, null);
  assert.equal(result.b.status, "pending");
  assert.equal(result.c.status, "rejected");
  assert.equal(result.c.reject_note, "mới");
  assert.equal(result.d.status, "missing");
});

import { guessSlot } from "../functions/_documents.js";
test("slot is guessed from Vietnamese file names, only among the dossier's own slots", () => {
  const slots = DEFAULT_TEMPLATES.gold_order;
  assert.equal(guessSlot("CCCD mặt trước.jpg", slots).key, "id_document");
  assert.equal(guessSlot("Hợp đồng gia công ký.pdf", slots).key, "contract");
  assert.equal(guessSlot("phieu-can-vang.png", slots).key, "weighing");
  assert.equal(guessSlot("Biên bản giao nhận.docx", slots).key, "delivery");
  assert.equal(guessSlot("IMG_2031.jpg", slots), null);
  assert.equal(guessSlot("chuyen khoan.png", DEFAULT_TEMPLATES.legacy_invoice), null);
});

import { moneyWords, goldWeightWords, numberWords } from "../public/js/vi-words.js";
import { formatFormNumber, hasDigitalSignature, FORM_TYPES } from "../functions/_documents.js";
test("money and gold weight are written like the shop's printed forms", () => {
  assert.equal(moneyWords(510000), "Năm trăm mười nghìn đồng y");
  assert.equal(moneyWords(1250000), "Một triệu hai trăm năm mươi nghìn đồng y");
  assert.equal(moneyWords(2001005), "Hai triệu không trăm lẻ một nghìn không trăm lẻ năm đồng y");
  assert.equal(numberWords(0), "không");
  assert.equal(goldWeightWords(3), "Ba chỉ y");
  assert.equal(goldWeightWords(2.15), "Hai chỉ một phân năm ly y");
  assert.equal(goldWeightWords(0.5), "Năm phân y");
  assert.equal(goldWeightWords(12), "Mười hai chỉ y");
});
test("form numbers follow seq-month/suffix and PDFs with a signature dictionary are detected", () => {
  assert.equal(formatFormNumber(1, "goods_in", "2026-07-01"), "01-07/ĐĐHPNKGC");
  assert.equal(formatFormNumber(5, "goods_out", "2026-08-05"), "05-08/ĐĐHPXKGC");
  assert.equal(Object.keys(FORM_TYPES).length, 4);
  const signed = new TextEncoder().encode("<< /Type /Sig /SubFilter /adbe.pkcs7.detached /ByteRange [0 10 20 30] /Contents <00> >>");
  assert.equal(hasDigitalSignature(signed), true);
  assert.equal(hasDigitalSignature(new TextEncoder().encode("%PDF-1.4 plain")), false);
});

import { formSlotFor } from "../functions/_documents.js";
test("signed vouchers map to the matching checklist slot only when the dossier has it", () => {
  const goldOrder = DEFAULT_TEMPLATES.gold_order;
  assert.equal(formSlotFor("goods_out", goldOrder), "delivery");
  assert.equal(formSlotFor("order", goldOrder), "contract");
  assert.equal(formSlotFor("goods_in", goldOrder), "weighing");
  assert.equal(formSlotFor("receipt", goldOrder), "payment");
  assert.equal(formSlotFor("receipt", DEFAULT_TEMPLATES.order), "payment");
  assert.equal(formSlotFor("goods_out", []), null);
});

import { normalizeFields, DEFAULT_FIELDS, FIELD_TYPES } from "../functions/_documents.js";
test("custom dossier fields are unique and safe, and never lose what the user typed", () => {
  const { fields } = normalizeFields([
    { label: "Ngày hẹn giao", type: "date", value: "2026-12-01" }, { label: "Ngày hẹn giao", value: "x" },
    { label: "Giá", type: "money", value: "1500000" }, { label: "N", type: "number", value: "abc" },
    { label: "Ghi chú", type: "note", value: "a".repeat(5000) }, { label: "Sai kiểu", type: "script", value: "<b>" }, { label: " " },
  ]);
  assert.deepEqual(fields.map(f => f.key), ["ngay_hen_giao", "ngay_hen_giao_2", "gia", "n", "ghi_chu", "sai_kieu"]);
  assert.equal(fields[2].value, 1500000);
  assert.equal(fields[3].value, "abc");                 // không phải số vẫn giữ nguyên chữ đã gõ
  assert.equal(fields[4].value.length, 2000);
  assert.equal(fields[5].type, "text");
  assert.equal(normalizeFields([{ label: "A", type: "date", value: "sáng mai" }]).fields[0].value, "sáng mai");
  assert.equal(normalizeFields([{ label: "A", type: "date", value: "01/12/2026" }]).fields[0].value, "01/12/2026");
  assert.equal(normalizeFields([{ label: "A", type: "money", value: "1,5 triệu" }]).fields[0].value, "1,5 triệu");
  assert.equal(normalizeFields([{ label: "A", type: "money", value: "" }]).fields[0].value, null);
  assert.ok(normalizeFields("x").error);
  assert.ok(normalizeFields(Array.from({ length: 31 }, (_, i) => ({ label: `f${i}` }))).error);
  assert.deepEqual(FIELD_TYPES, ["text", "number", "money", "date", "note"]);
  for (const list of Object.values(DEFAULT_FIELDS)) assert.equal(new Set(list.map(f => f.key)).size, list.length);
});
test("saved field keys survive a rename so values are never lost", () => {
  const first = normalizeFields([{ label: "Số HĐ", value: "12" }]).fields;
  const renamed = normalizeFields([{ ...first[0], label: "Số hợp đồng" }]).fields;
  assert.equal(renamed[0].key, first[0].key);
  assert.equal(renamed[0].value, "12");
});

import { normalizePhone, submissionCode, randomCode } from "../functions/_documents.js";
test("public upload: Vietnamese phone numbers are normalised for customer matching", () => {
  assert.equal(normalizePhone("0901 234 567"), "0901234567");
  assert.equal(normalizePhone("+84 901-234-567"), "0901234567");
  assert.equal(normalizePhone("84901234567"), "0901234567");
  assert.equal(normalizePhone("123"), null);
  assert.equal(normalizePhone("abc"), null);
  assert.equal(normalizePhone("1".repeat(20)), null);
});
test("public upload: slugs and receipt codes are random and well formed", () => {
  assert.match(randomCode(14), /^[a-z2-9]{14}$/);
  assert.notEqual(randomCode(14), randomCode(14));
  assert.match(submissionCode(), /^GUI-[A-HJ-NP-Z2-9]{6}$/);
});
