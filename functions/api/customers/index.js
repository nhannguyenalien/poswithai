import { getDb, json, errorJson, handleOptions } from "../../_db.js";
import { requireAuth, requirePermission } from "../../_auth.js";
import { parsePagination, pageMeta } from "../../_validation.js";
import { ensureCustomerSupportLink } from "../../_support-chat.js";
import { cleanName, phoneDigits, searchCustomers, withNameCounts } from "../../_customers.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;

  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, context.request.method === "GET" ? "customers.read" : "customers.write");
  if (allowed instanceof Response) return allowed;

  if (context.request.method === "GET") return getCustomers(context, auth);
  if (context.request.method === "POST") return createCustomer(context, auth);
  return errorJson("Method not allowed", 405);
}

async function getCustomers({ request, env }, { tenantId }) {
  const url = new URL(request.url);
  const search = url.searchParams.get("search") || "";
  const pagination = parsePagination(url);
  if (pagination.errors.length) return errorJson("Phân trang không hợp lệ", 422, "VALIDATION_ERROR", pagination.errors);
  const { limit, offset } = pagination;
  const sql = getDb(env);

  // activity = số lần giao dịch (đơn chưa huỷ, đơn gia công, bút toán nợ): dùng để đưa đúng
  // khách "đang dùng" lên trước khi nhiều khách trùng tên.
  const rows = await sql`
    SELECT c.id, c.name, c.phone, c.email, c.id_card, c.address, c.is_business, c.tax_code,
           c.dob, c.id_issue_date, c.bank_name, c.bank_account,
           c.support_chat_url, c.support_chat_session, c.created_at,
           COUNT(o.id) FILTER (WHERE o.status = 'completed') AS total_orders,
           (COUNT(o.id) FILTER (WHERE o.status <> 'cancelled')
             + (SELECT COUNT(*) FROM gold_orders g WHERE g.customer_id = c.id)
             + (SELECT COUNT(*) FROM customer_debt_adjustments d WHERE d.customer_id = c.id))::int AS activity
    FROM customers c
    LEFT JOIN orders o ON o.customer_id = c.id
    WHERE c.tenant_id = ${tenantId}
    GROUP BY c.id, c.name, c.phone, c.email, c.id_card, c.address, c.is_business, c.tax_code,
             c.dob, c.id_issue_date, c.bank_name, c.bank_account, c.created_at
    ORDER BY c.created_at DESC
  `;

  const filtered = searchCustomers(withNameCounts(rows), search);
  const pageRows = filtered.slice(offset, offset + limit);
  return json({ customers: pageRows, pagination: pageMeta({ limit, offset, returned: pageRows.length, total: filtered.length }) });
}

async function createCustomer({ request, env }, { tenantId }) {
  let body;
  try { body = await request.json(); } catch { return errorJson("Body không hợp lệ", 400); }

  const {
    email, id_card, address, is_business = false, tax_code,
    dob, id_issue_date, bank_name, bank_account, allow_duplicate,
  } = body;
  const name = cleanName(body.name);
  const phone = String(body.phone ?? "").trim();
  if (!name) return errorJson("Tên là bắt buộc", 422);

  const sql = getDb(env);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const digits = phoneDigits(phone);
  const recent = new Date(Date.now() - 2 * 60000).toISOString();
  const force = allow_duplicate === true;
  const tax = String(tax_code || "").trim(), card = String(id_card || "").trim();

  // Đã có khách y hệt thì trả lại khách đó, không tạo thêm: cùng tên + cùng số điện thoại,
  // hoặc cùng tên, cả hai không có số và vừa tạo trong 2 phút (bấm Lưu nhiều lần).
  // MST / CCCD khác nhau thì là người khác. Khoá theo tên để hai lần bấm cùng lúc không lọt.
  const duplicate = () => sql`
    SELECT id, name, phone, email, id_card, address, is_business, tax_code, dob, id_issue_date, bank_name, bank_account
    FROM customers
    WHERE tenant_id = ${tenantId} AND id <> ${id} AND NOT ${force}::boolean
      AND lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) = lower(${name})
      AND regexp_replace(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), '^84([0-9]{9})$', '0\\1') = ${digits}
      AND (${digits} <> '' OR created_at > ${recent})
      AND (${tax} = '' OR COALESCE(tax_code, '') = '' OR tax_code = ${tax})
      AND (${card} = '' OR COALESCE(id_card, '') = '' OR id_card = ${card})
    ORDER BY created_at LIMIT 1
  `;
  const [, rows, existing] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtext(${`customer:${tenantId}:${name.toLowerCase()}`}))`,
    sql`
      INSERT INTO customers (
        id, tenant_id, name, phone, email, id_card, address, is_business, tax_code,
        dob, id_issue_date, bank_name, bank_account,
        created_at, updated_at
      )
      SELECT
        ${id}, ${tenantId}, ${name}, ${phone || null}, ${email || null},
        ${id_card || null}, ${address || null}, ${is_business}::boolean, ${tax_code || null},
        ${dob || null}, ${id_issue_date || null}, ${bank_name || null}, ${bank_account || null},
        ${now}, ${now}
      WHERE NOT EXISTS (
        SELECT 1 FROM customers
        WHERE tenant_id = ${tenantId} AND NOT ${force}::boolean
          AND lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) = lower(${name})
          AND regexp_replace(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), '^84([0-9]{9})$', '0\\1') = ${digits}
          AND (${digits} <> '' OR created_at > ${recent})
          AND (${tax} = '' OR COALESCE(tax_code, '') = '' OR tax_code = ${tax})
          AND (${card} = '' OR COALESCE(id_card, '') = '' OR id_card = ${card})
      )
      RETURNING id, name, phone, email, id_card, address, is_business, tax_code,
                dob, id_issue_date, bank_name, bank_account
    `,
    duplicate(),
  ]);
  if (!rows.length) {
    if (!existing.length) return errorJson("Không tạo được khách, vui lòng thử lại", 409, "CUSTOMER_CONFLICT");
    return json({ ...existing[0], existing: true });
  }

  let customer = rows[0];
  try {
    customer = await ensureCustomerSupportLink(sql, env, tenantId, customer);
  } catch (err) {
    console.error("Không tạo được link hỗ trợ cho khách mới:", err.message);
  }
  return json(customer, 201);
}
