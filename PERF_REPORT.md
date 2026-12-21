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
