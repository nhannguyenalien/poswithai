import { getDb, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { state, reply } from "../../_modules/gold/boards.js";
import { update } from "../../_modules/gold/update.js";
import { vnDay, readHistory } from "../../_modules/gold/archive.js";
export async function onRequest(ctx) {
  const { request, env } = ctx,
    auth = handleOptions(request) || (await requireAuth(ctx));
  if (auth instanceof Response) return auth;
  const sql = getDb(env),
    t = auth.tenantId;
  if (request.method === "POST") {
    const allowed = await requirePermission(ctx, auth, "products.write");
    if (allowed instanceof Response) return allowed;
    const body = await request.json().catch(() => null);
    return body
      ? update(sql, env, auth, body, true)
      : errorJson("Dữ liệu lỗi", 400);
  }
  if (request.method !== "GET") return errorJson("Method", 405);
  const date = new URL(request.url).searchParams.get("date");
  if (date && !Number.isFinite(Date.parse(date)))
    return errorJson("Ngày không hợp lệ", 422);
  const as_of = date ? new Date(date).toISOString() : new Date().toISOString();
  const { prices } = await state(sql, t);
  const lookup = new Map();
  if (date)
    for (const r of await readHistory(sql, env, t, vnDay(as_of), vnDay(as_of)))
      if (r.at <= as_of) lookup.set(r.id, r);
  return reply({
    as_of,
    prices: prices.map((p) => {
      const r = date ? lookup.get(p.id) : p;
      return {
        gold_type_id: p.id,
        name: p.name,
        purity: p.purity,
        price_id: r?.batch || r?.price_id || null,
        buy_price: r?.buy ?? null,
        sell_price: r?.sell ?? null,
        effective_at: r?.at ?? null,
      };
    }),
  });
}
