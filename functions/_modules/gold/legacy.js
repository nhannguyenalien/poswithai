import { configOf, randomKey } from "./boards.js";

export async function restoreGold(sql, env, profile, users) {
  const existing = users[0];
  if (!profile.verified_email || !/^\d+$/.test(profile.id) || !env.GOLD_HISTORY) return false;
  if (existing && (existing.status !== "active" || existing.tenant_id !== "e349bdb0-e2af-4c94-a1aa-126635185c63" ||
      (existing.google_id && existing.google_id !== profile.id))) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(profile.id));
  const key = Array.from(new Uint8Array(digest).slice(0,16), b=>b.toString(16).padStart(2,"0")).join("");
  const obj = await env.GOLD_HISTORY.get("migration/v1/google/"+key+".json");
  if (!obj) return false;
  const data = await obj.json();
  const tenantId = data.tenant;
  const config = configOf(data.config);
  if (existing) {
    if (!data.known || existing.tenant_id !== tenantId) return false;
    const changed = await sql`UPDATE gold_boards SET config=${JSON.stringify(config)}::jsonb,
      current_prices=${JSON.stringify(data.prices)}::jsonb, version=2, updated_at=now()
      WHERE tenant_id=${tenantId} AND version=1 AND current_prices='{}'::jsonb AND published_version=0
      AND EXISTS (SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=${existing.id}
        AND u.tenant_id=${tenantId} AND r.tenant_id=u.tenant_id AND r.name='owner')
      AND NOT EXISTS (SELECT 1 FROM gold_price_history WHERE tenant_id=${tenantId}) RETURNING version`;
    return !!changed.length;
  }
  if (data.known) throw Error("Owner mismatch");
  const payload = {...profile, googleId:profile.id, avatar:profile.picture};
  const tenant_name=config.shop, tenant_slug="gold-"+tenantId.slice(0,16);
  const now=new Date().toISOString(), roleId=crypto.randomUUID(), userId=crypto.randomUUID(), pwHash=null;

  const defaultCategories = ["Nhẫn", "Dây chuyền", "Lắc tay", "Bông tai", "Mặt dây chuyền", "Khác"];
  const defaultSettings = [
    ["shop_name",           tenant_name],
    ["low_stock_threshold", "5"],
    ["currency",            "VND"],
  ];

    await sql.transaction([
      sql`
        INSERT INTO tenants (id, name, slug, status, created_at, updated_at)
        VALUES (${tenantId}, ${tenant_name}, ${tenant_slug}, 'active', ${now}, ${now})
      `,
      sql`
        INSERT INTO roles (id, tenant_id, name, permissions, created_at)
        VALUES (${roleId}, ${tenantId}, 'owner', '["*"]', ${now})
      `,
      sql`
        INSERT INTO users (id, tenant_id, role_id, name, email, google_id, avatar_url,
                           password_hash, status, created_at, updated_at)
        VALUES (${userId}, ${tenantId}, ${roleId},
                ${payload.name || payload.email}, ${payload.email},
                ${payload.googleId}, ${payload.avatar || null},
                ${pwHash}, 'active', ${now}, ${now})
      `,
      ...defaultCategories.map(name => sql`
        INSERT INTO categories (id, tenant_id, name, created_at)
        VALUES (${crypto.randomUUID()}, ${tenantId}, ${name}, ${now})
      `),
      sql`
        INSERT INTO channels (id, tenant_id, name, type, status, created_at)
        VALUES (${crypto.randomUUID()}, ${tenantId}, 'Cửa hàng', 'pos', 'active', ${now})
      `,
      ...defaultSettings.map(([key, value]) => sql`
        INSERT INTO settings (id, tenant_id, key, value, updated_at)
        VALUES (${crypto.randomUUID()}, ${tenantId}, ${key}, ${value}, ${now})
      `),
      ...data.types.map(({id,name})=>sql`INSERT INTO gold_types(id,tenant_id,name,created_at)
        VALUES (${id},${tenantId},${name},${now})`),
      sql`INSERT INTO gold_boards(tenant_id,token,config,current_prices,months,version)
        VALUES (${tenantId},${randomKey()},${JSON.stringify(config)}::jsonb,
          ${JSON.stringify(data.prices)}::jsonb,${JSON.stringify(data.months)}::jsonb,1)`
    ]);
  users.push({id:userId,tenant_id:tenantId,email:profile.email,name:profile.name||profile.email,google_id:profile.id,status:"active"});
  return true;
}
