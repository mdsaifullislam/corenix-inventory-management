# Bytex — Computer & Tech E-Commerce + Inventory Platform

> **Status: archived / shut down (5 December 2026).** The live store, its
> hosting and its database were deleted on that date; there is no live site
> anymore, and the URL this README used to advertise no longer serves this
> project. The code is kept public as a portfolio piece. Feature and scale
> descriptions below describe the system as it ran while live, not a running
> service. Anyone reviving it must provision a fresh database and fresh
> secrets — credentials that appear anywhere in this repository's history
> must be treated as compromised and never reused.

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

- Prices, stock and specifications shown on the storefront came from real catalogue data — nothing was placeholder content.
- **Database compatibility layer (`src/lib/db.ts`):** the app was written for MySQL (mysql2) and later moved to PostgreSQL (Neon) without rewriting call sites. `query` / `queryOne` / `getConnection` / `withTransaction` translate MySQL-flavoured SQL on the fly — `?` placeholders become `$n`, backtick identifiers become double-quoted, `INSERT` gains `RETURNING id` for tables that have an `id` column so callers still get `{ insertId, affectedRows }`, and `undefined`/boolean/object parameters are sanitised to values node-postgres accepts. `int8` results are parsed back to numbers, matching mysql2 behaviour. New code should keep using these helpers rather than the raw `pg` pool, or the placeholder/result conventions will diverge.
- **CI:** `docs/ci-workflow.yml` is a typecheck-only GitHub Actions workflow (`npm ci` + `npm run typecheck` on Node 22). It is not active yet — move it to `.github/workflows/ci.yml` to enable it. Build and lint steps are intentionally absent; see the comments in that file.
- **Scripts:** `scripts/` holds 41 one-off migration/seed/inspection scripts from the live-store era. See [`scripts/README.md`](scripts/README.md) before running any of them; none is verified idempotent.
