# HVHT migration

## Scope and current status

The implementation imports historical documents into `legacy_invoices` and label products into `legacy_products`. They are available through `legacy-invoices.html` and `legacy-labels.html`. Historical documents do not create stock movements, active gold invoices, receivables, or entries in existing sales reports. This distinction must remain visible when handing over the import.

Source inspection on 2026-11-04 found business 20: 264 non-opening-stock transactions, including 181 published VAT invoices, and 586 product variations. Transaction groups: 194 sell (4,468,744,650), 69 buy (-2,268,340,000), 1 buysell (120,750,000). VAT count is a subset of the 264 documents. Source `electronic_bill_id=0` is valid; draft fkeys must not be treated as published invoices.

Production import and deployment completed on 2026-11-04 for nhantin41@gmail.com, verified against the Hữu Tín shop in the supplied production database. Imported 264 historical documents (181 VAT) and 586 label products. Counts and totals reconciled; a second import retained the same counts. Existing 822 active orders were left intact. Private pre-change exports cover tenant-scoped tables and settings; these are not a complete database backup. Deployment: https://994fe2de.pos-app-bq8.pages.dev, serving https://pos.schoolsai.work. Local `.dev.vars` still identifies the demo database. All 44 automated tests passed. Authenticated production list, detail and historical PDF retrieval were verified; unauthenticated endpoints returned 401. Cross-tenant authenticated access was not exercised.

## Import procedure

1. Resolve production DATABASE_URL through the deployment owner's secret management. Never print it or commit credentials/snapshots. Verify the live tenant against the authenticated production account and shop identity, and take a database backup/recovery point.
2. Export a consistent source snapshot with business, locations, contacts, transactions, lines, buy_lines, payments, products, variations, brands and barcodes. The current private snapshot additionally contains provider credentials; restrict file permissions and storage accordingly.
3. Run the dry run with the verified tenant ID:

   ```sh
   node scripts/import-legacy-pos.mjs /secure/snapshot.json TENANT_ID nhantin41@gmail.com hvht 20
   ```

4. Apply `scripts/migrate_legacy_pos.sql` through the normal migration process, following `scripts/migrations.json`. Deploy the associated functions and public pages together.
5. Provide DATABASE_URL securely in the process environment and rerun the command with `--apply`. The import verifies the destination user, uses one database transaction, and upserts using tenant/source/source-ID identity. Post-import reconciliation checks transaction groups, counts, totals, VAT count and product count. A post-commit verification failure means data is committed and needs investigation; it does not imply automatic rollback.
6. Check authenticated list/detail/tenant isolation, original line items/payments, and PDF retrieval for a known issued invoice. Repeat the import and verify unchanged counts. Keep the private snapshot until the user accepts reconciliation.

The importer is suitable for this initial snapshot. Large-scale continuous sync still requires paginated extraction, bounded batches, durable checkpoints, deletion policy and a scheduled worker. Do not describe this script as a completed continuous synchronization service.

## VAT provider

Source uses Mắt Bão. Provider credentials are not copied by the importer. Configure the verified production tenant's existing e-invoice settings through the authorized settings workflow. Preserve the production pattern and serial; do not infer future issuance configuration from drafts. The historical PDF endpoint uses each invoice's original pattern, serial and fkey. It does not reissue historical invoices.

New VAT issuance uses the app's existing Mắt Bão adapter and still needs provider validation in an appropriate test environment. Do not issue a live invoice as a connectivity test. Production provider credentials were configured separately for the verified tenant, using pattern 2 and serial C26MQP from the latest issued source invoice. Historical PDF retrieval succeeded both directly and through the authenticated production UI. New issuance has not been tested and its tax mapping still needs validation before live use.

## Label verification

The renderer reproduces the stored positions in millimetres and the original font scaling formulas. Presets include 85×16 mm and Godex 82×12 mm (82×11 label content with top margin). Option 2 uses the original flex layout and lighter weights. A synthetic browser preview was inspected; physical print equivalence remains unverified.

Print at 100% scale with browser headers/footers disabled. Use the original font, matching driver stock size, and check one actual label on the shop printer before a batch. Check all content, barcode readability, margins and feed alignment against a label printed by the old app. Google fonts require connectivity unless cached; Arial is available as a fallback, but font substitution can affect layout.
