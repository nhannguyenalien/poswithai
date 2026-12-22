import { requireAuth, requirePermission } from "../../_auth.js";
import { errorJson, getDb, handleOptions, json } from "../../_db.js";
import { pageMeta, parseDateRange, parsePagination, validationError } from "../../_validation.js";
import { isValidInvoiceDate } from "../../../public/js/invoice-date.js";

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  if (context.request.method !== "GET") return errorJson("Method not allowed", 405);
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, "orders.read");
  if (allowed instanceof Response) return allowed;

  const url = new URL(context.request.url);
  const { from, to, errors } = parseDateRange(url, { maxDays: 30 });
  const { limit, offset, errors: paginationErrors } = parsePagination(url);
  if (!isValidInvoiceDate(from) || !isValidInvoiceDate(to)) {
    return errorJson("Cần chọn khoảng ngày hợp lệ", 422);
  }
  if (errors.length || paginationErrors.length) return validationError([...errors, ...paginationErrors]);

  const start = new Date(from + "T00:00:00+07:00").toISOString();
  const end = new Date(Date.parse(to + "T00:00:00+07:00") + 86400000).toISOString();
  const sql = getDb(context.env);
  const orders = await sql`
    SELECT o.id, o.order_number, o.created_at, o.trade_in_total, o.trade_in_details,
           c.name AS customer_name
    FROM orders o
    LEFT JOIN customers c ON c.tenant_id = o.tenant_id AND c.id = o.customer_id
    WHERE o.tenant_id = ${auth.tenantId}
      AND o.order_type = 'retail'
      AND NOT COALESCE(o.is_quick, false)
      AND o.status NOT IN ('cancelled', 'refunded')
      AND (o.trade_in_total > 0 OR o.trade_in_details IS NOT NULL)
      AND o.created_at >= ${start} AND o.created_at < ${end}
    ORDER BY o.created_at DESC, o.id DESC
  `;

  const summary = { receipt_count: 0, item_count: 0, weight: 0, total_amount: 0 };
  const weightsByPurity = new Map();
  const rows = [];
  for (const order of orders) {
    const { trade_in_details, trade_in_total, ...receipt } = order;
    const items = purchaseItems(trade_in_details);
    const total = Number(trade_in_total) || 0;
    if (!items.length && !total) continue;
    summary.receipt_count++;
    summary.item_count += items.length;
    summary.total_amount += total;
    for (const item of items) {
      summary.weight += item.weight;
      const purity = item.gold_purity;
      weightsByPurity.set(purity, (weightsByPurity.get(purity) ?? 0) + item.weight);
    }
    if (summary.receipt_count > offset && rows.length < limit) {
      rows.push({ ...receipt, total_amount: total, items });
    }
  }
  summary.weight = Number(summary.weight.toFixed(3));
  summary.weight_by_gold_purity = [...weightsByPurity]
    .sort(([left], [right]) => (right ?? -1) - (left ?? -1))
    .map(([gold_purity, weight]) => ({ gold_purity, weight: Number(weight.toFixed(3)) }));
  return json({ summary, receipts: rows, pagination: pageMeta({
    limit, offset, returned: rows.length, total: summary.receipt_count,
  }) });
}

function purchaseItems(value) {
  let items;
  try {
    items = typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  return items.flatMap(item => {
    const weight = Number(item?.weight);
    if (!Number.isFinite(weight) || weight <= 0) return [];
    const unitPrice = Number(item.pricePerUnit);
    const amount = Number(item.amount);
    const name = typeof item.name === "string" ? item.name.trim() || "Vàng cũ" : "Vàng cũ";
    return [{
      name,
      gold_purity: goldPurityFromName(name),
      weight,
      unit_price: Number.isFinite(unitPrice) ? unitPrice : 0,
      amount: Number.isFinite(amount) ? amount : 0,
    }];
  });
}

export function goldPurityFromName(name) {
  const label = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  if (/\bnu\s+trang\b/.test(label)) return 98;

  const percent = label.match(/\b(\d+(?:[.,]\d+)?)\s*%/);
  const karat = label.match(/\b(?:vang[\s-]*)?(\d{1,2})\s*k\b/);
  const grade = label.match(/\b(?:vang|tuoi(?:\s+vang)?)[\s:-]*(\d+(?:[.,]\d+)?)(?![\d.,])\b(?!\s*(?:chi|luong|gram|cai|mon|g)\b)/)
    ?? label.match(/^(\d{2,4}(?:[.,]\d+)?)$/)
    ?? label.match(/\b(9999|999|980|960|750|610|585|417|98|96|75|61|58[.,]5|41[.,]7)$/);

  if (percent) {
    const value = Number(percent[1].replace(",", "."));
    return value > 0 && value <= 100 ? value : null;
  }
  if (karat) {
    const value = Number(karat[1]);
    return value > 0 && value <= 24 ? Number((value * 100 / 24).toFixed(2)) : null;
  }
  if (!grade) return null;

  const digits = grade[1];
  const value = Number(digits.replace(",", "."));
  if (/^[1-9]\d{2,3}$/.test(digits)) return value / 10 ** (digits.length - 2);
  return value >= 10 && value <= 100 ? value : null;
}
