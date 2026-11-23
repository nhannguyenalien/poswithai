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
