import { getDb, json, errorJson, handleOptions } from '../../../../_db.js';
import { requireAuth, requirePermission } from '../../../../_auth.js';
import { findSaleVariants } from '../../../../_gold-sales-stock.js';

const referenceType = 'gold_sales_document';

export async function onRequest(context) {
  const preflight = handleOptions(context.request);
  if (preflight) return preflight;
  const method = context.request.method;
  if (method !== 'GET' && method !== 'POST') return errorJson('Method not allowed', 405);
  const auth = await requireAuth(context);
  if (auth instanceof Response) return auth;
  const allowed = await requirePermission(context, auth, method === 'GET' ? 'inventory.read' : 'inventory.write');
  if (allowed instanceof Response) return allowed;
  const { tenantId, userId } = auth;
  const sql = getDb(context.env);
  const id = context.params.id;
  const [document] = await sql`
    SELECT number, input, calculation FROM gold_sales_documents
    WHERE id = ${id} AND tenant_id = ${tenantId} AND kind = 'retail' AND status = 'issued'
  `;
  if (!document) return errorJson('Chỉ xuất kho cho hóa đơn bán lẻ đã phát hành', 404);

  const recorded = () => sql`
    SELECT it.quantity, pv.sku FROM inventory_transactions it
    JOIN product_variants pv ON pv.id = it.product_variant_id
    WHERE it.tenant_id = ${tenantId} AND it.reference_type = ${referenceType} AND it.reference_id = ${id}
  `;
  const existing = await recorded();
  if (existing.length) return json({ recorded: true, items: existing });

  const items = new Map();
  for (const [index, line] of document.calculation.items.entries()) {
    const stockLink = document.input.stockLinks?.[index];
    const code = stockLink?.sku || line.name.trim().split(/\s+/).at(-1);
    const candidates = stockLink
      ? await sql`SELECT id, sku FROM product_variants WHERE id = ${stockLink.id} AND tenant_id = ${tenantId}`
      : await findSaleVariants(sql, tenantId, code);
    if (candidates.length !== 1) return errorJson(`Dòng ${index + 1}: cần đối chiếu mã kho «${code}»`, 422);
    const variant = candidates[0];
    const quantity = (items.get(variant.id)?.quantity || 0) + line.quantity;
    items.set(variant.id, { id: variant.id, sku: variant.sku, quantity });
  }

  const variants = [...items.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (method === 'GET') return json({ recorded: false, items: variants });
  const body = await context.request.json().catch(() => null);
  if (!body?.confirm || JSON.stringify(body.items) !== JSON.stringify(variants)) {
    return errorJson('Cần xác nhận danh sách xuất kho hiện tại', 409);
  }

  const now = new Date().toISOString();
  const queries = [];
  for (const [index, item] of variants.entries()) {
    // Deterministic movement IDs make the whole transaction safe to retry.
    queries.push(sql`
      INSERT INTO inventory_transactions
        (id, tenant_id, product_variant_id, type, quantity, reference_type, reference_id, note, created_by, created_at)
      VALUES (${referenceType + ':' + id + ':' + index}, ${tenantId}, ${item.id}, 'OUT', ${item.quantity},
              ${referenceType}, ${id}, ${'Xuất kho hóa đơn ' + document.number}, ${userId}, ${now})
    `);
    queries.push(sql`SELECT decrement_stock_or_fail(${item.id}, ${tenantId}, ${item.quantity}, ${now})`);
  }
  try {
    await sql.transaction(queries);
    return json({ recorded: true, items: variants });
  } catch (error) {
    if (error.code === '23505') {
      const movements = await recorded();
      if (movements.length) return json({ recorded: true, items: movements });
    }
    if (error.message?.includes('INSUFFICIENT_STOCK')) return errorJson('Tồn kho không đủ để xuất toàn bộ hóa đơn', 409);
    console.error('Cannot post gold sale stock movement', error);
    return errorJson('Không ghi được xuất kho', 500);
  }
}
