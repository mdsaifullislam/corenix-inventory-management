# scripts/ — index and safety notes

41 one-off scripts accumulated while the store was live. This index groups
them by filename and stated purpose only; **no script here has been audited
for idempotency or safety**, and most connect to the database using the
same environment as the app. Treat every script as mutating until you have
read it. Take a database backup before running anything in the migration,
seed/import, or test-probe groups.

Known breakage: `npm run db:init` points at `scripts/init-db.js`, which does
not exist in this repository. The script entry is left in place (removing it
is a separate decision); use `schema.sql` plus the seed scripts, read first,
if you are reviving the project.

## Build-time (wired into npm scripts) (1)

`prebuild` step: regenerates `src/product-slugs.ts` from published product slugs. Keeps the committed manifest and exits 0 when `DATABASE_URL` is unset or unreachable, so builds do not fail over it.

- `gen-slug-manifest.mjs`

## Inspection / verification (read-mostly by name — unverified) (7)

Named as checks/inspections, but that is inferred from filenames only; none of these has been audited line-by-line for writes. Read before running, and prefer a read-only database user.

- `check-db.js`
- `check-images.js`
- `check-products.js`
- `check-transfer-schema.js`
- `inspect-ram-issue.js`
- `list-available-serials.js`
- `verify-serials.js`

## Schema / data migrations and maintenance (mutating) (17)

One-off migrations and fix-ups from the live-store era. Assume each mutates the database (or uploaded files), assume none is idempotent, and assume each was written for the schema/data state at the time. Do not re-run against a restored database without reading it first and taking a backup.

- `add-performance-indexes.js`
- `clean-prebuilt-builder-flags.js`
- `create-payments-table.js`
- `ensure-roles.js`
- `migrate-banners.js`
- `migrate-category-links.js`
- `migrate-featured-categories.js`
- `migrate-other-house.js`
- `migrate-sales-table.js`
- `migrate-stock-status.js`
- `normalize-product-categories.js`
- `optimize-uploads.js`
- `pos-migration.js`
- `publish-camera-drafts.js`
- `schema.sql`
- `sync-all-serials.js`
- `update-brand-logos.js`

## Seeds and imports (data-loading) (9)

Load catalogue/demo data. Expect duplicates or constraint errors on re-run unless the script says otherwise. `seed-db.js` creates accounts — never run it with previously committed/default passwords; supply fresh secrets via environment.

- `import-camera-drafts.js`
- `import-laptops.js`
- `seed-brand-desktops.js`
- `seed-db.js`
- `seed-hero-banners.js`
- `seed-mega-categories.js`
- `seed-pc-builder-components.js`
- `seed-ram-products.js`
- `seed-ssd-products.js`

## Ad-hoc test / workflow probes (7)

Manual probes against a running server and/or the database, not an automated test suite. Some exercise sales/transfer workflows, so treat them as mutating and never point them at production data.

- `test-api-http.js`
- `test-complete-sales.js`
- `test-filter-live.js`
- `test-pos-workflow.js`
- `test-sales-db.js`
- `test-slots.js`
- `test-transfer-workflow.js`
