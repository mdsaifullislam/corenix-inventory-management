# Performance Report — 2026-12-21

Baseline: `PERF_BASELINE.md`. Builds run with a dummy DATABASE_URL (no DB in
the build VM; queries fail soft), so sizes/modes are real, prerendered
content shells are empty where DB-dependent. Local hosting only.

## Per phase (plan → change → commit)

- **Phase 0 Baseline** (`8bce65b`): Next 15.5.9 / React 19 / App Router / npm.
  Shared First Load JS 102 kB, middleware 51.7 kB. Heaviest storefront:
  `/` 133 kB, `/pc-builder` 133 kB, `/[slug]` 131 kB, `/p/[slug]` 130 kB.
- **Phase 1 Rendering/data** (`d344e0d`): `/offer/[slug]` now ISR
  (generateStaticParams=[] + revalidate 30; was dynamic ƒ, now ● SSG/ISR).
  Product page: siteName+data and campaign+special-price fetched with
  Promise.all instead of sequential awaits. Already in place before this run:
  page-matched loading.tsx skeletons, router staleTimes, DB indexes,
  120s product-data cache, menu/site-name caches. Brand/category/search stay
  dynamic on purpose (searchParams sort/filter/pagination).
- **Phase 2 JS reduction** (`714b6a1`): removed unused deps
  @radix-ui/react-dialog, clsx, tailwind-merge (0 imports). PromotionPopup
  lazy-loaded with next/dynamic — home route JS 11.5 kB → 6.47 kB.
  Deps were already lean (no moment/lodash/charts); lucide-react already in
  optimizePackageImports. Bundle analyzer not installed (would add weight);
  build table + import counts used instead.
- **Phase 3 Images/fonts** (`52d7665`): ProductCard now next/image with
  `sizes` (AVIF/WebP, lazy; data: URIs keep plain img). Hero already
  next/image with priority on first slide only. Lato via next/font verified;
  no external font links/@imports remain. Flag: `public/uploads` is 78 MB
  with 34 files >300 kB — oversized banner PNGs; converting originals to
  WebP would help first paint (manual, skipped: changes stored files).
  45 raw `<img>` remain, mostly admin/media previews (low impact).
- **Phase 4 Scripts/CSS** (no commit — nothing to change): no third-party
  scripts at all; only inline theme script + JSON-LD, which is correct.
  globals.css 41 kB source, Tailwind-purged in build.
- **Phase 5 Core Web Vitals** (`09ed506`): non-first hero slides explicitly
  lazy (LCP slide keeps priority/preload). CLS: fixed-height card image
  areas and skeletons already reserve space. INP: search suggestions already
  debounced 250 ms with AbortController.
- **Phase 6 Config** (`30973b9`): compress, poweredByHeader off, no prod
  source maps, console stripped in prod (error/warn kept), image cache TTL
  1 day, immutable 1-year Cache-Control for /uploads and /images.
- **Phase 7 Verify** (this commit): rebuild succeeded.

## Before → after (First Load JS)

| Route | Before | After | Note |
|---|---|---|---|
| / | 133 kB (route 11.5) | 133 kB (route 6.47) | popup lazy; shared chunks shifted |
| /offer/[slug] | 110 kB ƒ dynamic | 115 kB ● ISR | cached 30s now; +5 kB is next/image runtime |
| /[slug] | 131 kB | 136 kB | next/image runtime in ProductCard |
| /brand/[slug] | 120 kB | 125 kB | same |
| shared | 102 kB | 102 kB | unchanged |

Honest summary: JS is roughly neutral — next/image adds ~5 kB to card routes
but serves resized AVIF/WebP instead of full-size originals, which is the
bigger real-world win on image-heavy pages. The main speed gains are
caching (ISR offer detail, immutable static assets, image TTL) and the
earlier skeleton/staleTimes/index work.

## Skipped as risky / manual

- Converting 78 MB of uploaded banner PNGs to WebP (touches stored media).
- Making brand/category/search static (would break sort/filter/pagination).
- Removing `use client` from ProductCard/Navbar (wishlist/compare/search
  state; behavior risk for small gain).
- Admin First Load (up to 151 kB on product edit) — acceptable, staff-only.

## Test after pulling

1. `npm install` (deps removed), restart dev or rebuild + start.
2. Product cards: images load (incl. products with uploaded/media images).
3. /offer/<slug>: opens, countdown ticks, edits appear within ~30 s.
4. Home: promotion popup still appears; hero slides rotate.
5. Production build console: no stray logs, errors still visible.

## Round 2 — 2026-12-23 (still slow on laptop)

- Images: home promo banners/category tiles/brand logos, offer poster+cover,
  product gallery main+thumbs now next/image via components/OptimizedImage
  (data:/SVG stay plain img; lightbox stays full-size). Home fallback banners
  alone were ~7.3 MB of raw PNG. WebP-only (AVIF encode = seconds/variant on
  laptop CPU), trimmed deviceSizes/imageSizes. Media route answers
  If-None-Match with 304 before DB/base64 decode.
- Duplicate work removed: menu/site-name client refetch on every load
  (server-seeded), dead brands query in menu, layout Promise.all,
  ProductDetail's 2 uncached queries duplicating cached lateral joins,
  offer detail loading ALL campaigns' products twice (now slug-resolved,
  one campaign, React cache() shared by metadata+page; /offer list uses
  product_count, no product rows).
- Parallel rounds: search 4 queries, brand products+categories,
  /products count+sidebar+products, category count+sidebar.
- Payloads: CARD_COLUMNS instead of p.* on all listings/search/related/
  landing/offer; pointless GROUP BY dropped; /api/products slim columns +
  60s browser cache for pc_builder mode.
- DB: pool max 15, timeouts, idle-error handler; 12 more startup indexes
  (order_items, inventory_transactions, serial lookups, orders, banners,
  media, inventory branch). Dead MySQL add-performance-indexes.js removed.
- Client: one shared 1s ticker for all countdowns/price-blurs (was per
  card), ProductCard memoized, suggestions Cache-Control max-age,
  sitemap ISR 3600 (was force-dynamic), predev slug-manifest removed
  (dev start no longer waits on Postgres; stale manifest falls through
  to dynamic [slug]).

Not done: brand page pagination (unbounded products — UX change, ask first),
special-price join missing on category/brand/products listings (price
mismatch, correctness wave), converting 78 MB legacy uploads to WebP.
Reminder: dev mode compiles each route on first click — browse with
`npm run build` + `npm run start` for real speed.

## Round 3 — 2026-12-23 (super fast, no loading feel)

- Bundle: ApexCharts chunk (~1.02 MB raw / ~299 KB gzip) no longer loads on
  dashboard open — KPI sparklines are inline SVG, charts mount near viewport
  (IntersectionObserver). Home ProductCard/Footer dynamic (SSR on).
  react-pdf verified server-only + serverExternalPackages.
- Images: OptimizedImage quality 75, blur placeholder, priority only hero
  slide 0 / product main / offer cover (popup demoted), raw <img> hot paths
  converted (search thumbs, cart, related, brand logo, swatches).
  public/uploads measured 81.4 MB (banners 72 MB, 21 duplicate groups
  43.3 MB). New scripts/convert-uploads-webp.mjs (dry-run default,
  non-destructive): 77.25 MB -> 7.57 MB candidates. DB URLs unchanged;
  pointing DB at .webp is a later approved step. Do NOT run legacy
  scripts/optimize-uploads.js (MySQL-era, edits DB).
- Whole-catalogue loads gone: Admin Products server pagination/search/
  filter (was 1,715 KiB background download; select-all = page only now),
  PC Builder fetches per slot on modal open (0 product bytes on load,
  cache 300s+SWR), delete-redirect pickers server-search.
- Navigation: 11 missing loading.tsx added (page-matched), prefetch tuned
  (admin links + flyout bursts off, Offer CTA on), categories/brands/
  site-settings/banners cache headers, stores ISR 300. staleTimes dynamic
  kept 30 for price freshness.
- DB: home 6->4 queries, product 10->8 (3->2 rounds), category ~12->10
  (7->4 rounds), suggestions parallel, 9+ covering/trgm indexes (columns
  verified vs Dec-3 dump), search lower() LIKE so trgm indexes usable,
  layout cache in-flight dedupe, startup index DDL 24 round-trips -> 1.
- Verified: tsc clean; checkout 18, EMI 16, partner-money 12, RMA 6,
  sanitize 14, search 29 (122/122 fixtures). No live DB in VM; build not
  run (Google Fonts fetch). First restart creates new indexes.
- Saiful: pull, npm run build, npm run start (production, not dev);
  exclude repo/.next/node_modules from Defender real-time scan; smoke-test
  dashboard charts on scroll, one PDF, Admin Products paging/filters,
  PC Builder slot modal. Optional: node scripts/convert-uploads-webp.mjs
  then --write.

## Round 4 — 2026-12-28 (faster locally)
- Homepage/layout, admin/API, DB/image/bundle audit; duplicate settings/auth fetches removed, reports/analytics/media slimmed/parallel, lazy client work.
- Image optimizer cache 1d -> 30d, image-host parse memoized.
- `npm run warm` after production start warms /, /products, /offer, /stores, /brands.
- Local guidance: browse production (`npm run build` + `npm run start` + `npm run warm`), not dev; exclude repo/.next/node_modules from Defender real-time scan. public/uploads still ~78 MB; WebP conversion script exists, DB repoint needs approval.

## Round 5 (worker B) — 2026-12-28 homepage payload/images
- Below-fold home sections (laptop/accessory grids, banner pairs, wide
  banner, Quick Explore, brands, branches, footer) use
  content-visibility:auto + contain-intrinsic-size: offscreen layout/paint
  deferred, SSR HTML/SEO/hydration unchanged. Lazy-mounting those grids was
  rejected: ProductCard's chunk is already loaded by the first grid, so it
  would only drop product names/prices from initial HTML. Popup/ProductCard/
  Footer/marquee were already next/dynamic; Quick Explore is a server
  component (no client JS to split). Hero slide 0 keeps sole priority;
  collage stays lazy so it does not compete with LCP.
- Landing-card payload slimmed to fields ProductCard actually renders
  (dropped brand_id/category_id/status/created_at/brand_slug/category_*/
  special_starts_at + the categories join) in src/lib/landing-products.ts.
- Image sizes: single banner in a pair row now full-width sizes (was
  half-width = blurry), pair sizes tightened to container, category tiles
  96px -> 160px (box is ~155x80), Quick Explore sizes computed from Admin
  layout/columns/mobileColumns instead of assuming 3-col/1-col.
- scripts/convert-uploads-webp.mjs hardened: unknown-flag rejection,
  --write/--dry-run conflict, validated quality/limit, EXIF rotate baked
  in, deterministic same-stem targets (foo.png.webp/foo.jpg.webp),
  case-insensitive target claiming (NTFS), streamed same-size-only
  duplicate hashing, verified-existing siblings, --manifest output
  (sha256/dimensions/sizes). Dry run on real uploads: 33 files,
  77.25 MB -> 7.57 MB. Nothing written.
- NEW scripts/repoint-uploads-webp.mjs (approval-gated, NOT run): dry-run
  by default; write needs --write --confirm-repoint + manifest; verifies
  every .webp on disk by hash/dimensions first; exact-match updates only
  in allowlisted public columns (og_image/favicon/avatar/receipt excluded);
  one transaction, JSON backup before commit, --rollback restores.
- DB/API: 23 verified startup indexes, Quick Explore/PC Builder 30s cache+dedupe, settings seed batched, stale-cache race guards, price/stock/auth Cache-Control tightened, product/account APIs parallel.
- Admin bundle: EditRecordModal/MediaPicker/RichTextEditor/special-prices/DbTablesViewer/ThemeCustomizer lazy on first open, ProductForm options tab first-visit mount, sidebar prefetch intent-only.
- Smoke: homepage scroll, search, Quick Explore; admin edit modal, product tabs/media picker, theme gear, sidebar nav, POS serial lookup, reports.
