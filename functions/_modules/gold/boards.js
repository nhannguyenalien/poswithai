import { json } from "../../_db.js";
export const reply = (body, status = 200) =>
  json(body, status, { "Cache-Control": "private,no-store" });
export const keyPattern = /^[a-f0-9]{32}$/;
export const slugPattern = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const randomKey = () => crypto.randomUUID().replaceAll("-", "");
export function configOf(c) {
  if (!c || typeof c !== "object") throw Error();
  const str = (s, n) => {
    if (typeof s !== "string" || s.length > n) throw Error();
    return s.trim();
  };
  const list = (a, n) => {
    if (!Array.isArray(a) || a.length > n) throw Error();
    return a;
  };
  const theme = str(c.theme, 16);
  if (!["ruby", "ink", "jade", "custom"].includes(theme)) throw Error();
  const templates = list(c.templates, 10).map((t) => ({
    name: str(t.name, 60),
    html: str(t.html, 20000),
    row: str(t.row, 4000),
    css: str(t.css, 12000),
  }));
  const selected = Number(c.selected || 0);
  if (
    theme === "custom" &&
    (!Number.isInteger(selected) ||
      !templates[selected]?.html.includes("{{PRICE_LIST}}") ||
      !templates[selected].row)
  )
    throw Error();
  const items = list(c.items, 100).map((i) => ({
    id: str(i.id, 80),
    label: str(i.label, 60),
    show: i.show === true,
  }));
  if (new Set(items.map((i) => i.id)).size !== items.length) throw Error();
  const shop = str(c.shop, 90);
  if (!shop || !/^#[a-f0-9]{6}$/i.test(c.accent)) throw Error();
  const logo = str(c.logo || "", 90000);
  if (
    logo &&
    !/^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo)
  )
    throw Error();
  return {
    shop,
    phone: str(c.phone, 60),
    address: str(c.address, 160),
    message: str(c.message, 500),
    enabled: c.enabled === true,
    world: c.world === true,
    unit: c.unit === "luong" ? "luong" : "chi",
    items,
    templates,
    selected,
    theme,
    accent: c.accent,
    logo,
  };
}
export function validPrices(a) {
  return (
    Array.isArray(a) &&
    a.length <= 100 &&
    new Set(a.map((i) => i?.id)).size === a.length &&
    a.every(
      (i) =>
        typeof i?.id === "string" &&
        [i.buy, i.sell].every(
          (n) => Number.isInteger(n) && n > 0 && n <= 2147483647,
        ) &&
        i.buy <= i.sell,
    )
  );
}
export async function state(sql, tenant) {
  const [b] =
    await sql`SELECT b.*, t.name AS tenant_name FROM tenants t LEFT JOIN gold_boards b ON t.id=b.tenant_id WHERE t.id=${tenant}`;
  if (!b) return null;
  const prices =
    await sql`SELECT g.*,p.id AS price_id,p.buy_price AS buy,p.sell_price AS sell,p.effective_at AS at
 FROM gold_types g LEFT JOIN LATERAL (SELECT * FROM gold_price_history h WHERE h.gold_type_id=g.id AND h.tenant_id=g.tenant_id AND effective_at<=${new Date().toISOString()} ORDER BY effective_at DESC,created_at DESC,id DESC LIMIT 1) p ON true
 WHERE g.tenant_id=${tenant} ORDER BY g.name`;
  for (const p of prices) {
    const current = b.current_prices?.[p.id];
    if (current && (!p.at || p.at <= current.at)) Object.assign(p, current);
  }
  return { ...b, version: b.version || 0, prices };
}
export function snapshot(b) {
  const { items, templates, selected, ...cfg } = b.config;
  if (!cfg.enabled) return { enabled: false, version: b.version };
  const prices = items
    .filter((x) => x.show)
    .flatMap((x) => {
      const p = b.prices.find((y) => y.id === x.id);
      return p?.sell
        ? [{ name: x.label || p.name, buy: p.buy, sell: p.sell, at: p.at }]
        : [];
    });
  return {
    ...cfg,
    slug: b.slug,
    template: cfg.theme === "custom" ? templates[selected] : undefined,
    prices,
    version: b.version,
    updated: b.updated_at,
  };
}
export async function publish(sql, env, t) {
  const bucket = env.GOLD_TV;
  if (!bucket) return false;
  try {
    const b = await state(sql, t);
    if (!b?.token) return false;
    for (const token of b.revoked) {
      await bucket.put("boards/" + token + ".json", '{"enabled":false}', {
        customMetadata: { version: "Infinity" },
      });
    }
    const key = "boards/" + b.token + ".json";
    const prior = await bucket.head(key);
    if (Number(prior?.customMetadata?.version) > b.version) return false;
    const written = await bucket.put(key, JSON.stringify(snapshot(b)), {
      onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
      customMetadata: { version: String(b.version) },
      httpMetadata: {
        contentType: "application/json",
        cacheControl: "no-store",
      },
    });
    if (!written) return false;
    if (b.slug)
      await bucket.put("links/" + b.slug, b.token, {
        httpMetadata: { cacheControl: "no-store" },
      });
    const rows =
      await sql`UPDATE gold_boards SET revoked='[]',published_version=version WHERE tenant_id=${t} AND version=${b.version} RETURNING version`;
    return !!rows.length;
  } catch {
    return false;
  }
}
