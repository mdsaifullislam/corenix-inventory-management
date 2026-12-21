# Bytex — Computer & Tech E-Commerce + Inventory Platform

**Live site:** https://corenix-inventory-management.vercel.app

Bytex is a full-stack e-commerce and inventory management platform for a computer and technology retail business in Bangladesh. It combines a public storefront, a multi-branch inventory system with per-unit serial tracking, a high-speed POS, purchases & partner-house procurement with ledgers, an interactive PC Builder, and a programmatic SEO engine — all in one Next.js application.

> The project was originally named **CORENIX**; the store was renamed to **Bytex** from the admin panel (Admin → Site Settings), which rewrites the site name across all stored SEO copy automatically.

---

## ✨ Key Features

### Public Storefront
- **Clean root URLs** — products and categories live at `/<slug>` (legacy `/product/` and `/category/` paths redirect permanently)
- **1,100+ category tree** in three levels (departments → subcategories → brand pages), with a fully database-driven mega menu and sidebar navigation
- **Star Tech–style category filters** — brand, price range, availability (In Stock / Pre-Order / Upcoming) plus curated specification facets per category (socket, cores, capacity, chipset, panel type, refresh rate, …)
- **Product pages** with real multi-branch stock, status/SKU/model pills, full specification tables, rich descriptions with FAQs, related products, and Notify Me on out-of-stock items (real waitlist — Admin → Stock Notifications)
- **Product options** (Color / Switch / Type) with per-option price deltas, images and stock, managed from a global option library
- **Interactive PC Builder** with admin-configurable slots, per-slot images and drag-and-drop ordering
- **Reviews** with moderation (public submit → pending → Admin → Product Reviews)
- Edge-cached product pages for fast storefront loads, with instant cache invalidation whenever a product is edited

### Admin & Operations
- **Product Manager** — unified add/edit form (tabs for basics, specs, options, images via the built-in Image Manager, SEO, and a full rich-text description editor), bulk multi-select, duplicate URL/SKU guards, archive & deleted-products recovery
- **Permanent delete governance** — only the Super Admin deletes directly; other staff create delete requests reviewed under Admin → Approvals
- **Purchases & Procurement** — partner-house directory, multi-product purchase/sale invoices under one invoice number, per-unit serial numbers listed under each product, lend (credit) tracking, whole-invoice settle/collect, and a per-house Dr/Cr ledger with printable statements and invoices
- **Multi-Branch Inventory** — 4 branches (Central Main Warehouse, Shop 1 Uttara Flagship, Shop 2 Dhanmondi Branch, RMA & Service Hub), per-unit serial registry (20 generated serials per product, 5 per branch), serial directory & scanner, transfers
- **POS**, orders, RMA & service hub, expenses, reports, banners, CMS pages
- **Image Manager** — OpenCart-style media library with category folders, global search and a picker used across the admin
- **RBAC** — 13 staff roles (Super Admin, Admin, Shop Manager, Purchase Manager, Inventory Manager, SEO Manager, Accounts, HR, …) with an audit trail

### SEO Engine
- Per-product and per-category SEO packs (meta title/description, canonical, Open Graph + Twitter cards, FAQs)
- Product schema (`@graph` with price & availability matching the page), dynamic sitemap with `lastmod`, programmatic landing pages
- Central site-name setting that rewrites stored SEO copy on rename

---

## 🧱 Tech Stack

| Layer | Technology |
|---|---|
| Framework | **Next.js 15** (App Router), **React 19**, **TypeScript** |
| Styling | **Tailwind CSS v3** |
| Database | **PostgreSQL 18** hosted on **Neon** (accessed via a MySQL-compatible query layer in `src/lib/db.ts`) |
| Hosting | **Vercel** (edge-cached storefront, serverless APIs — 60+ route files, 110+ endpoints) |
| Auth | Staff JWT cookie (`corenix_token`), role-based middleware protection on all admin routes |

---

## 🚀 Getting Started

```bash
npm install
```

Create a `.env.local` with:

```bash
DATABASE_URL=<your PostgreSQL connection string>   # Neon pooled URL
JWT_SECRET=<random secret for staff sessions>
```

```bash
npm run dev     # development server at http://localhost:3000
npm run build   # production build (also regenerates the product slug manifest)
npm start       # run the production build
```

Staff accounts are created by the Super Admin from **Admin → Users**. There are no default credentials in this repository.

---

## 🗂️ Project Structure

```
src/
  app/
    [slug]/            # root-level product, category, landing & CMS pages
    p/[slug]/          # edge-cached static product pages (middleware rewrite)
    admin/             # admin dashboard (products, purchases, inventory, POS, …)
    api/               # 60+ API route files (admin, products, auth, storefront)
  components/          # storefront, category, product, admin & shared UI
  lib/                 # db layer, auth, menu, site settings, partner invoices, SEO helpers
scripts/
  gen-slug-manifest.mjs  # prebuild: regenerates src/product-slugs.ts from the DB
```

---

## 📝 Notes

- Prices, stock and specifications shown on the storefront come from real catalogue data — nothing is placeholder content.
- The database was migrated from MySQL/MariaDB to PostgreSQL (Neon) in December 2026; the query layer keeps the original `?`-placeholder call style.

---

## 🔎 Product Search (typo-tolerant)

Search runs on the existing PostgreSQL database — no extra service. A
**correction pipeline** (`correct.ts`) first fixes the query against a
catalogue vocabulary, then the SQL engine combines **pg_trgm**
(fuzzy/typo + prefix matching) with **tsvector** full-text search
(stemming, multi-word), field weights, and business boosts. Code lives
in `src/lib/search/`:

| File | Purpose |
| --- | --- |
| `correct.ts` | Correction pipeline: pre-clean, spacing join/split, filler/price intent, scored per-token correction |
| `phonetic.ts` | Double-Metaphone-style encoder, phonetic skeleton, trigram similarity |
| `keyboard.ts` | QWERTY neighbour map, Bangla (Bijoy) wrong-layout conversion |
| `aliases.json` | **Editable** synonym groups, ambiguous aliases, phrase aliases |
| `normalize.ts` | Lowercase/accents/plural stemming, Bangla + transliteration term map |
| `synonyms.ts` | Loads `aliases.json`, synonym expansion for the SQL engine |
| `rank.ts` | The one ranking formula: field weights + business boosts |
| `engine.ts` | SQL engine, vocabulary cache, index auto-ensure, suggestions |
| `__tests__/run-tests.mjs` | Unit tests + typo fixtures — run `node src/lib/search/__tests__/run-tests.mjs` |
| `tests/search-typos.json` (repo root) | Fixture table: every mistake example + must-not-correct list |

`src/lib/search.ts` is a re-export shim so old imports keep working.

### What correction handles

Letter typos (missing/extra/wrong/swapped/doubled, dropped vowels
`smsng`→samsung, QWERTY-neighbour slips `aeus`→asus), phonetic spellings
(`korsair`, `shaomi`→xiaomi, `razor`→razer), spacing (`corsairkeyboard`,
`as us`, `play station`), punctuation/emoji/zero-width junk, model and
unit forms (`rtx4070` = `rtx-4070`, `16gb` = `16 gb`, `1tb` = `1000gb`,
`27"` = `27 inch`, `407O`→`4070`), caps accidents, abbreviations
(`mb`, `gpu`, `psu`, `kb`), plurals, filler words (`best asus laptop
cheap` → asus laptop, cheapest first; `under 80000` → price filter),
mixed multi-word errors, Bangla script and Banglish (`ল্যাপটপ`,
`mobail`, `kibord`, `chorjar`), wrong-keyboard-layout gibberish, and
voice-input splits (`core sair` → corsair). Valid vocabulary terms,
SKUs, and model numbers are never corrected; ambiguous aliases
(`ms`) are only suggested, never auto-applied.

### How the index and vocabulary are built

Nothing to run manually. On the first search request per process,
`ensureSearchIndexes()` creates the `pg_trgm` extension, GIN trigram
indexes on `products(name)`, `brands(name)`, `categories(name)`, a GIN
tsvector index over product name+model+sku, and the `search_analytics`
table if missing. Indexes are maintained by PostgreSQL automatically
when products change — there is no sync job. If the extension cannot
be created (permissions), search falls back to ILIKE matching with the
same ranking shape.

The correction vocabulary is built from your brands, categories, and
product name/model words, cached in memory for an hour, merged over a
built-in fallback list — so correction targets words you actually sell
and still works before the database is reachable.

### Adding aliases and synonyms

Edit `src/lib/search/aliases.json`:
- `groups` — terms that mean the same thing; expansion works both ways.
- `ambiguous` — never auto-corrected, only did-you-mean suggestions.
- `phraseAliases` — whole-phrase replacements (`hewlet packard` → hp).

Write terms lowercase and singular. Bangla/transliterated terms go in
`BANGLA_TERM_MAP` in `normalize.ts`.

### Tuning correction

Per-token candidates are scored from weighted edit distance (QWERTY
neighbours and phonetic swaps cost less, first-letter mismatch costs
extra), Double Metaphone + phonetic-skeleton matches, trigram
similarity, and vocabulary popularity. Edit budget by word length:
3–4 chars = 1 edit, 5–8 = 2, 9+ = 3 (`correctionBudget()` in
`correct.ts`). Tokens scoring at least `AUTO_CORRECT_THRESHOLD`
(0.6) are auto-corrected; below that they stay as typed and the
candidates become did-you-mean suggestions. Raise the threshold to be
stricter, lower it to be more forgiving. The SQL layer keeps its own
pg_trgm thresholds in `fuzzyThreshold()` (`normalize.ts`).

### Debug mode and Search Insights

Add `?debug=1` to `/search?q=...` or `/api/search/suggestions?q=...`
to see how each token was corrected, with confidence scores and
alternatives. Corrected and zero-result queries are logged to
`search_analytics`; **Admin → Search Insights** lists the top 50 of
each from the last 7 days so recurring misses can become aliases.

### Tuning ranking

All weights are in `src/lib/search/rank.ts`: field weights
(name > SKU/model > brand > category > spec), per-token and all-tokens
match bonuses, and business boosts (in stock, featured, popularity).
The rating weight is intentionally `0` until the catalogue has real
reviews; raise `BUSINESS_BOOSTS.rating` then.

## 🎨 Admin Shell, Themes & Charts (Paces-style)

The admin (`/admin`) uses an original Paces-style shell: grouped collapsible
sidebar, utility topbar, card content, ApexCharts, and a live theme
customizer (floating gear button, right side). Settings persist per device
in `localStorage` (`bytex_admin_theme`) and apply before first paint.

- **Tokens & skins:** CSS variables in `src/styles/themes/tokens.css`
  (primary 50–900, semantic colours, surfaces, radius/shadow/border) and
  skin presets in `src/styles/themes/skins.css` (Default, Minimal, Modern,
  Material, SaaS, Flat, Soft, Mono, Zen, Elegant). Settings state lives in
  `src/lib/theme-store.ts` (zustand); the pre-paint script is
  `src/components/layout/theme-script.ts`.
- **Shell components:** `src/components/layout/` — `AdminShell`, `Sidebar`,
  `Topbar`, `PageHeader`, `AdminFooter`, `ThemeCustomizer`, and the menu
  definition in `menu.ts`.
- **Charts:** reusable wrapper in `src/components/charts/` (theme-aware via
  CSS variables, lazy-loaded with `next/dynamic`, skeleton loaders).
  Pages live under `/admin/charts/apex/*` (area, line, bar, column, mixed,
  pie, radialbar, heatmap, candlestick, sparklines) with sample data.

### Adding a skin

1. Add the name to `SKINS` in `src/lib/theme-store.ts`.
2. Add a variable-override block in `src/styles/themes/skins.css`:
   `html[data-admin-skin='myskin'] .paces-admin { --pa-radius-card: …; }`
3. Add its label to `SKIN_LABELS` in `ThemeCustomizer.tsx`.

### Adding a menu item

Add an entry to a group in `src/components/layout/menu.ts`
(`{ label, href, icon, children? }`, up to 3 levels; role flags like
`financeAccess` hide items per staff role).

### Adding a chart

Import the wrapper and pass type/series/options — theming, gradient fills,
tooltips, export menu, and responsiveness are handled for you:

```tsx
import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';

<ChartCard title="Revenue">
  <ApexChart type="area" height={320}
    series={[{ name: 'Sales', data: [31, 40, 28, 51] }]}
    options={{ xaxis: { categories: ['Jan', 'Feb', 'Mar', 'Apr'] } }} />
</ChartCard>
```

## 🧾 PC Builder PDF Quote

"Download PDF" in the PC Builder quotation modal generates a clean A4 PDF
server-side with `@react-pdf/renderer` (no browser header/footer, ever).
Prices are recomputed from the database in `POST /api/quote/pdf` — the
client only sends product IDs, so quoted prices always match the store
(including live special prices). Quote numbers are sequential per day
(`PIT-YYYYMMDD-0001`, stored in the auto-created `quote_counter` table).

**Change shop details, logo, terms, validity:** edit the one config file
`src/lib/quote-config.ts` — shop name (empty = site name from Admin →
Site Settings), `logoText`/`logoPath`, address, phones, website, brand
green, `quotePrefix`, `validityDays` (default 3), `showUnselected`,
`terms[]`, and `paymentMethods`.

**Fonts** live in `src/assets/fonts/` (Inter for Latin, Noto Sans Bengali
for Bangla and the ৳ sign) and are embedded in every PDF.

**Visual tests:** `node tests/pdf-snapshots/generate.mjs` renders sample
builds (3 / 12 / 30 rows, missing price) to `tests/pdf-snapshots/*.pdf`
and checks page counts and embedded fonts.

## Database Tables password

Admin → System → Database Tables is Super-Admin only and password-gated
(unlock lasts 2 hours; 5 wrong attempts lock it for 5 minutes). Only the
SHA-256 hash of the password is stored, in `src/lib/db-tables-lock.ts`.
To change the password, replace that hash with the SHA-256 hex digest of
the new password (`printf %s 'new-password' | sha256sum`) and restart.
