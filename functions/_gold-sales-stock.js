export function findSaleVariants(sql, tenant, code) {
  return sql`
    SELECT pv.id, pv.sku, pv.price, p.name, p.product_type
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id AND p.tenant_id = pv.tenant_id
    WHERE pv.tenant_id = ${tenant}
      AND (lower(pv.sku) = lower(${code}) OR lower(pv.barcode) = lower(${code}))
    ORDER BY pv.id LIMIT 2
  `;
}
