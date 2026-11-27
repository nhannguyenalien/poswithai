// Phát ảnh của thông báo: /notice-image/<tenant>/<uuid>.<ext>
// Ảnh nằm trong bucket văn bản (private). Route này CHỈ ghép được key dưới tiền tố notices/,
// nên không đọc được tài liệu nào khác trong bucket.
import { documentStorage } from "../_documents.js";
import { s3GetObject } from "../_s3.js";

const TENANT = /^[A-Za-z0-9_-]{1,100}$/;
const FILE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const fail = (status, text) => new Response(text, { status, headers: { "Cache-Control": "no-store" } });

export async function onRequest({ request, env, params }) {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "Method not allowed");
  const [tenant, file, ...extra] = [].concat(params.path || []);
  const type = FILE.exec(file || "")?.[1];
  if (extra.length || !TENANT.test(tenant || "") || !type) return fail(404, "Not found");
  const storage = documentStorage(env);
  if (!storage.ready) return fail(503, "Storage not configured");
  const res = await s3GetObject(storage.cfg, `notices/${tenant}/${file}`);
  if (!res.ok) return fail(res.status === 404 ? 404 : 502, "Image unavailable");
  return new Response(res.body, {
    headers: { "Content-Type": MIME[type], "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
