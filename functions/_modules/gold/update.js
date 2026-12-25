import {
  state,
  randomKey,
  publish,
  configOf,
  validPrices,
  slugPattern,
  reply,
} from "./boards.js";
import { flush, vnDay } from "./archive.js";
import { errorJson } from "../../_db.js";
export async function update(sql, env, auth, body, legacy = false) {
  const t = auth.tenantId,
    b = await state(sql, t);
  if (!b) return errorJson("Không tìm thấy cửa hàng", 404);
  if (!legacy && body.version !== b.version)
    return errorJson("Giá đã thay đổi. Hãy tải lại trước khi lưu.", 409);
  if (!(await flush(sql, env, b)))
    return errorJson("Còn lịch sử chưa ghi được lên R2. Thử đồng bộ lại.", 503);
  const input = legacy
    ? [
        {
          id: body.gold_type_id,
          buy: body.buy_price || body.sell_price,
          sell: body.sell_price,
        },
      ]
    : body.prices;
  if (
    !validPrices(input) ||
    input.some((i) => !b.prices.some((p) => p.id === i.id))
  )
    return errorJson(
      "Kiểm tra loại vàng và giá. Giá mua phải dương và không vượt giá bán.",
      422,
    );
  let c = b.config || {},
    slug = b.slug || null;
  if (!legacy) {
    try {
      c = configOf(body.config);
    } catch {
      return errorJson("Kiểm tra tên tiệm, mẫu và các dòng hiển thị.", 422);
    }
    if (c.items.some((i) => !b.prices.some((p) => p.id === i.id)))
      return errorJson("Loại vàng không hợp lệ", 422);
    slug = body.slug || null;
    if (
      slug &&
      (typeof slug !== "string" ||
        /^\d{8}$/.test(slug) ||
        !slugPattern.test(slug) ||
        slug.length === 32)
    )
      return errorJson("Tên ngắn chưa hợp lệ", 422);
  }
  if ((c.enabled || b.config?.enabled) && !env.GOLD_TV)
    return errorJson("Chưa kết nối R2 GOLD_TV", 503);
  const date = new Date((legacy && body.effective_at) || Date.now());
  if (!Number.isFinite(+date) || +date > Date.now() + 1000)
    return errorJson("Chỉ nhận giá có hiệu lực ngay hoặc trong quá khứ", 422);
  const at = date.toISOString(),
    month = vnDay(at).slice(0, 7),
    batch = randomKey();
  const current = b.current_prices || {},
    months = b.months || {},
    pending = [];
  for (const i of input) {
    const p = b.prices.find((p) => p.id === i.id);
    const old = p.at && p.at > at;
    if (!old && i.buy === p.buy && i.sell === p.sell) continue;
    const record = {
      id: p.id,
      buy: i.buy,
      sell: i.sell,
      at,
      batch,
      version: b.version + 1,
    };
    if (!old) current[p.id] = { buy: i.buy, sell: i.sell, at, price_id: batch };
    pending.push({ ...record, name: p.name, actor: auth.userId || null });
  }
  if (pending.length) {
    if (!env.GOLD_HISTORY)
      return errorJson("Chưa kết nối R2 riêng tư GOLD_HISTORY", 503);
    months[month] = [
      ...new Set([...(months[month] || []), ...pending.map((i) => i.id)]),
    ];
  }
  if (
    !legacy &&
    c.enabled &&
    !c.items.some(
      (i) =>
        i.show &&
        (current[i.id]?.sell || b.prices.find((p) => p.id === i.id)?.sell),
    )
  )
    return errorJson("Chọn ít nhất một dòng có giá để bật TV", 422);
  const rotate = !legacy && body.rotate === true;
  const token = rotate || !b.token ? randomKey() : b.token;
  const revoked = [...(b.revoked || [])];
  if (rotate && b.token) revoked.push(b.token);
  if ((rotate || (slug !== b.slug && b.slug)) && !env.GOLD_TV)
    return errorJson("Cần R2 để thu hồi liên kết cũ", 503);
  let saved;
  try {
    [saved] =
      await sql`INSERT INTO gold_boards AS gb(revoked,tenant_id,token,slug,config,current_prices,months,pending,version)
 VALUES(${JSON.stringify(revoked)}::jsonb,${t},${token},${slug},${JSON.stringify(c)}::jsonb,${JSON.stringify(current)}::jsonb,${JSON.stringify(months)}::jsonb,${pending.length ? JSON.stringify(pending) : null}::jsonb,1)
 ON CONFLICT(tenant_id) DO UPDATE SET revoked=excluded.revoked,token=excluded.token,slug=excluded.slug,config=excluded.config,current_prices=excluded.current_prices,months=excluded.months,pending=excluded.pending,version=gb.version+1,updated_at=now()
 WHERE gb.version=${b.version} AND gb.pending IS NULL RETURNING *`;
  } catch (e) {
    if (e.code === "23505")
      return errorJson("Tên ngắn đã có tiệm sử dụng", 409);
    throw e;
  }
  if (!saved) return errorJson("Có thay đổi mới. Vui lòng tải lại.", 409);
  const archived = await flush(sql, env, saved);
  const published = await publish(sql, env, t);
  const result = {
    archived,
    published,
    changed: pending.length,
    version: saved.version,
  };
  return legacy
    ? reply(
        {
          ...result,
          id: batch,
          tenant_id: t,
          gold_type_id: input[0].id,
          buy_price: input[0].buy,
          sell_price: input[0].sell,
          effective_at: at,
          created_at: new Date().toISOString(),
        },
        201,
      )
    : reply(result);
}
