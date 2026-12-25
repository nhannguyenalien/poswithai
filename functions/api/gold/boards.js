import { feeds, reference } from "../../_modules/gold/reference.js";
import { getDb, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { state, reply, publish } from "../../_modules/gold/boards.js";
import { update } from "../../_modules/gold/update.js";
import { flush, readHistory } from "../../_modules/gold/archive.js";
export async function onRequest(ctx) {
  const { request, env } = ctx,
    auth = handleOptions(request) || (await requireAuth(ctx));
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(ctx, auth, "products.write");
  if (allowed instanceof Response) return allowed;
  const sql = getDb(env),
    t = auth.tenantId,
    q = new URL(request.url).searchParams;
  if (request.method === "GET") {
    if (q.has("from")) {
      try {
        return reply({
          rows: await readHistory(
            sql,
            env,
            t,
            q.get("from"),
            q.get("to"),
            q.get("type") || "",
          ),
        });
      } catch (e) {
        return errorJson(
          e instanceof RangeError
            ? "Kiểm tra khoảng ngày (tối đa 366 ngày, 20.000 dòng)"
            : "Không đọc đủ lịch sử R2",
          e instanceof RangeError ? 422 : 503,
        );
      }
    }
    const {
      prices,
      config,
      token,
      slug,
      version,
      published_version,
      pending,
      tenant_name,
    } = await state(sql, t);
    return reply({
      sources: feeds(env).map((x) => x.name),
      chat: !!env.GOLD_CHAT_URL,
      prices,
      config,
      token,
      slug,
      version,
      published_version,
      pending: !!pending,
      tenant_name,
      ready: !!env.GOLD_HISTORY && !!env.GOLD_TV,
    });
  }
  if (request.method !== "POST") return errorJson("Method", 405);
  const body = await request.json().catch(() => null);
  if (!body) return errorJson("Dữ liệu lỗi", 400);
  if (["chat", "feed"].includes(body.action)) return reference(env, auth, body);
  if (body.action === "sync") {
    const archived = await flush(sql, env, await state(sql, t));
    return reply({ archived, published: await publish(sql, env, t) });
  }
  if (body.action === "pair") {
    const b = await state(sql, t);
    if (
      !env.GOLD_HISTORY ||
      !b.config?.enabled ||
      b.version !== b.published_version
    )
      return errorJson("Hãy phát bảng giá trước", 409);
    const code = String(
      10000000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90000000),
    );
    const ok = await env.GOLD_HISTORY.put(
      "pair/" + code,
      JSON.stringify({ token: b.token, expires: Date.now() + 300000 }),
      { onlyIf: { etagDoesNotMatch: "*" } },
    );
    return ok ? reply({ code }) : errorJson("Thử tạo mã lại", 409);
  }
  return update(sql, env, auth, body);
}
