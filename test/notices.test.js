import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNotice, parseYouTubeId } from "../functions/_notices.js";
import { excerpt, listPage, notFoundPage, noticePage, renderBody } from "../functions/_notice-page.js";
import { onRequest as noticeImage } from "../functions/notice-image/[[path]].js";
import { validateBackup } from "../functions/api/backup/import.js";
import { BACKUP_TABLES } from "../functions/api/backup/_tables.js";

const ID = "dQw4w9WgXcQ";
const key = `notices/shop-1/${crypto.randomUUID()}.jpg`;

test("reads the video id from common YouTube link shapes", () => {
  for (const link of [
    `https://www.youtube.com/watch?v=${ID}&t=10s`, `https://youtu.be/${ID}?si=abc`, `youtu.be/${ID}`,
    `https://m.youtube.com/shorts/${ID}`, `https://youtube.com/live/${ID}`, `https://www.youtube.com/embed/${ID}`,
  ]) assert.equal(parseYouTubeId(link), ID, link);
});

test("rejects look-alike hosts, bad ids and non-web schemes", () => {
  for (const link of [
    `https://youtube.com.evil.test/watch?v=${ID}`, `https://evil.test/?u=https://youtu.be/${ID}`,
    "https://youtu.be/short", `https://youtu.be/${ID}"><script>`, `javascript://youtu.be/${ID}`, "hello",
  ]) assert.equal(parseYouTubeId(link), null, link);
});

test("normalizes a notice and only accepts the shop's own images", () => {
  const ok = normalizeNotice({ title: "  Nghỉ   lễ ", body: "a\r\nb", images: [key, key], videos: [`https://youtu.be/${ID}`, ID, ""], status: "published" }, "shop-1");
  assert.deepEqual(ok.value, { title: "Nghỉ lễ", body: "a\nb", images: [key], videos: [ID], status: "published", pinned: false });
  assert.equal(normalizeNotice({ title: "x", images: [key] }, "shop-2").field, "images");
  assert.equal(normalizeNotice({ title: "x", images: [`notices/shop-1/../secret.jpg`] }, "shop-1").field, "images");
  assert.equal(normalizeNotice({ title: "x", images: Array.from({ length: 11 }, () => key) }, "shop-1").field, "images");
  assert.equal(normalizeNotice({ title: " " }, "shop-1").field, "title");
  assert.equal(normalizeNotice({ title: "x", videos: ["https://vimeo.com/1"] }, "shop-1").field, "videos");
});

test("empty notices can be drafted but not published", () => {
  assert.equal(normalizeNotice({ title: "x" }, "shop-1").value.status, "draft");
  assert.equal(normalizeNotice({ title: "x", status: "published" }, "shop-1").field, "body");
});

test("body renders paragraphs, links and standalone videos, escaping everything else", () => {
  const out = renderBody(`<img src=x onerror=alert(1)>\ndòng 2\n\nhttps://youtu.be/${ID}\nXem https://a.test/?q=1&b=2.`);
  assert.ok(out.includes("<p>&lt;img src=x onerror=alert(1)&gt;<br>dòng 2</p>"));
  assert.ok(out.includes(`youtube-nocookie.com/embed/${ID}`));
  assert.ok(out.includes('href="https://a.test/?q=1&amp;b=2"'));
  assert.ok(out.endsWith("</a>.</p>"));
  assert.ok(!renderBody('https://a.test/"onmouseover="x').includes('"onmouseover'));
});

test("public page escapes shop name and title", () => {
  const page = noticePage({
    origin: "https://pos.test", store: { name: "<b>Tiệm</b>", slug: "tiem" },
    notice: { id: "abcdefghjk", title: '"><script>x</script>', body: "", videos: [], published_at: new Date().toISOString() }, images: [],
  });
  assert.ok(!page.includes("<script"));
  assert.ok(!page.includes("<b>Tiệm"));
  assert.equal(excerpt(`https://youtu.be/${ID}\nnội dung`), "nội dung");
});

test("each shop's pages link only within that shop", () => {
  const list = listPage({
    origin: "https://pos.test", store: { name: "Tiệm A", slug: "tiem-a" }, page: 2, hasNext: true,
    items: [{ id: "abcdefghjk", title: "Tin", body: "", pinned: true, published_at: new Date().toISOString() }],
  });
  const links = [...list.matchAll(/href="([^"]+)"/g)].map(m => m[1]);
  assert.ok(links.every(link => link.includes("/notice/tiem-a")), links.join(" "));
  assert.ok(!notFoundPage().includes("href="));
});

test("the public image route only reads notice images from the document bucket", async t => {
  const env = { DOCUMENTS_BUCKET: "b", DOCUMENTS_REGION: "auto", DOCUMENTS_ACCESS_KEY_ID: "x", DOCUMENTS_SECRET_ACCESS_KEY: "x", DOCUMENTS_ENDPOINT: "https://storage.test" };
  const asked = [];
  t.mock.method(globalThis, "fetch", async url => { asked.push(url); return new Response("img"); });
  const get = (path, method = "GET") => noticeImage({ env, params: { path }, request: new Request("https://pos.test/notice-image", { method }) });
  const file = `${crypto.randomUUID()}.jpg`;
  const ok = await get(["shop-1", file]);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(asked, [`https://storage.test/b/notices/shop-1/${file}`]);
  for (const path of [[], [file], ["..", "documents", file], ["shop-1", "2026", file], ["shop-1", "secret.pdf"], ["shop-1", file.replace("jpg", "pdf")], [".." , file]]) {
    assert.equal((await get(path)).status, 404, path.join("/"));
  }
  assert.equal((await get(["shop-1", file], "DELETE")).status, 405);
  assert.equal(asked.length, 1);
});

test("backups made before notices existed still restore", () => {
  const tables = BACKUP_TABLES.filter(t => t.name !== "store_notices");
  const body = { version: 2, tenant_id: "shop", data: Object.fromEntries(tables.map(t => [t.name, []])), counts: Object.fromEntries(tables.map(t => [t.name, 0])) };
  assert.match(validateBackup(body, "shop", new Map())[0], /store_notices/);
});
