# Hóa đơn lẻ / Gia công — 2026-11-04

Entry: /gold-sales.html, menu under gold. Additive gold_sales_documents table; does not post inventory, payments, receivables or report sales. The operator enters receipt data and original reference manually; this is not automatic conversion of existing orders.

Retail: total net weight in chỉ × gold price + piece count × fee − discount. Reverse entry preserves supplied line total and derives gold price. Processing: piece count × fee − discount; reverse derives fee. Gold weight is reconciliation information, not revenue in processing. Invoice line price is net total / invoice quantity, rounded to 3 decimals, max 1 VND difference.

Matches old HVHT Mắt Bão pattern 2, C26MQP: Total=Amount, no added 10% fee VAT. Existing wholesale issuance with this configuration is blocked because settlement value is not retail invoice value. Other patterns retain their prior adapter payload.

Draft → issuing is conditional atomic update. Persist Fkey before publish. Publish timeout/ambiguous result → uncertain, no automatic resend. Operator must reconcile Fkey on provider before recovery. No automated recovery or cancellation implemented in this module.

Validation: 50 unit tests pass; functions syntax and Wrangler build pass. Database-backed handler test: draft201, identical retry200, changed buyer409, preview200 with correct pattern/serial and200000 total; temporary draft deleted. Production page loads. No live invoice published during validation. Physical printing not tested.

Historical comparison:189/194 retail receipts match reconstructed line totals. Five exceptions retained unchanged:

| Legacy ID | Formula total | Original total |
|---|---:|---:|
|478|46,095,400|46,205,400|
|496|1,570,000|1,610,000|
|508|740,000|850,000|
|542|0|13,455,000|
|791|47,670,000|47,620,000|

Old processing_orders had zero records for business20. Fee-only historical sales remain in imported legacy invoices. Comparison above is receipt data/formula reconciliation, not a comprehensive comparison of all issued provider PDFs.

Rollback: redeploy prior Pages deployment994fe2de. Retain additive table and any issued documents/Fkeys; do not drop invoice records. No existing rows modified by this schema migration.
