import { fetchWorld } from "../_modules/gold/world.js";
const respond = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function onRequest({ request, env }) {
  const q = new URL(request.url).searchParams;
  if (request.method === "POST") {
    const code = (await request.json().catch(() => null))?.code;
    if (!/^\d{8}$/.test(code)) return respond({}, 400);
    const key = "pair/" + code;
    const pair = await (await env.GOLD_HISTORY.get(key))?.json();
    if (!pair || pair.expires < Date.now()) return respond({}, 404);
    await env.GOLD_HISTORY.delete(key);
    return respond({ token: pair.token });
  }
  if (request.method !== "GET") return respond({}, 405);
  if (q.has("world")) {
    const key = new Request(new URL("/api/gold-tv?world", request.url));
    const hit = await caches.default.match(key);
    if (hit) return hit;
    const result = Response.json(await fetchWorld(), {
      headers: { "Cache-Control": "public,max-age=120" },
    });
    await caches.default.put(key, result.clone());
    return result;
  }
  const b = q.get("b") || "";
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(b)) return respond({}, 400);
  const slug = b.length !== 32;
  const token = slug ? await (await env.GOLD_TV.get("links/" + b))?.text() : b;
  const data =
    token &&
    (await (await env.GOLD_TV.get("boards/" + token + ".json"))?.json());
  if (!data?.enabled || (slug && data.slug !== b)) return respond({}, 404);
  return respond(data);
}
