export const vnDay = (at) =>
  new Date(+new Date(at) + 7 * 3600000).toISOString().slice(0, 10);
const prefix = (t) => "history/" + encodeURIComponent(t) + "/";
const order = (a, b) =>
  a.at.localeCompare(b.at) || (a.version || 0) - (b.version || 0);
export async function flush(sql, env, b) {
  if (!b.pending) return true;
  const { tenant_id: t, pending } = b;
  const store = env.GOLD_HISTORY;
  if (!store) return false;
  const key = prefix(t) + vnDay(pending[0].at).slice(0, 7) + ".json";
  try {
    const file = await store.get(key);
    const rows = file ? await file.json() : [];
    if (!rows.some((r) => r.batch === pending[0].batch)) {
      const ok = await store.put(key, JSON.stringify(rows.concat(pending)), {
        onlyIf: file ? { etagMatches: file.etag } : { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/json" },
      });
      if (!ok) return false;
    }
    await sql`UPDATE gold_boards SET pending=null WHERE tenant_id=${t} AND version=${b.version}`;
    return true;
  } catch {
    return false;
  }
}
export async function readHistory(
  sql,
  env,
  t,
  from,
  to,
  type = "",
  seed = true,
) {
  const start = new Date(from + "T00:00:00+07:00"),
    end = new Date(to + "T00:00:00+07:00");
  if (
    vnDay(start) !== from ||
    vnDay(end) !== to ||
    !(end >= start && end - start <= 365 * 86400000)
  )
    throw new RangeError("Chọn tối đa 366 ngày");
  const a = start.toISOString(),
    z = new Date(+end + 86400000).toISOString();
  const rows = await sql`WITH previous AS (
 SELECT DISTINCT ON (gold_type_id) * FROM gold_price_history WHERE tenant_id=${t} AND effective_at<${a} AND (${type}::text='' OR gold_type_id=${type}) ORDER BY gold_type_id,effective_at DESC,created_at DESC,id DESC
 ), all_rows AS (SELECT * FROM previous UNION ALL SELECT * FROM gold_price_history WHERE tenant_id=${t} AND effective_at>=${a} AND effective_at<${z} AND (${type}::text='' OR gold_type_id=${type}))
 SELECT g.id,g.name,h.id AS price_id,h.buy_price AS buy,h.sell_price AS sell,h.effective_at AS at
 FROM all_rows h JOIN gold_types g ON h.gold_type_id=g.id AND g.tenant_id=h.tenant_id ORDER BY h.effective_at,h.created_at,h.id LIMIT 20001`;
  const [b] =
    await sql`SELECT pending,months FROM gold_boards WHERE tenant_id=${t}`;
  const seen = new Set(),
    prior = new Map(),
    out = [];
  function add(r) {
    if ((type && type !== r.id) || r.at >= z) return;
    if (r.batch) {
      const key = r.batch + ":" + r.id;
      if (seen.has(key)) return;
      seen.add(key);
    }
    if (r.at < a) {
      if (seed && (!prior.has(r.id) || order(prior.get(r.id), r) < 0))
        prior.set(r.id, { ...r, seed: true });
    } else out.push(r);
    if (out.length > 20000)
      throw new RangeError("Quá 20.000 dòng. Hãy thu hẹp khoảng ngày.");
  }
  if (rows.length >= 20001) throw new RangeError();
  rows.forEach(add);
  b?.pending?.forEach(add);
  // Only read the latest preceding month for each selected type.
  const months = Object.entries(b?.months || {}).sort(([x], [y]) =>
    y.localeCompare(x),
  );
  const covered = new Set();
  for (const [month, ids] of months) {
    if (month > to.slice(0, 7) || (type && !ids.includes(type))) continue;
    const earlier = month < from.slice(0, 7);
    if (
      earlier &&
      (!seed || ids.every((id) => covered.has(id) || (type && id !== type)))
    )
      continue;
    const file = await env.GOLD_HISTORY.get(prefix(t) + month + ".json");
    if (!file) {
      if (b.pending && vnDay(b.pending[0].at).startsWith(month)) continue;
      throw Error("Thiếu tệp lịch sử");
    }
    const data = await file.json();
    data.forEach(add);
    if (earlier) ids.forEach((id) => covered.add(id));
  }
  return [...prior.values(), ...out].sort(order);
}
