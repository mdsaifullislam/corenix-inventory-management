# Performance Baseline — 2026-12-21

- Next.js 15.5.9, React 19, App Router, npm (package-lock.json)
- Hosting: local only (Saiful's Windows laptop, pulls via VS Code); no production deploy
- Build run in VM with dummy DATABASE_URL (no local Postgres data): build succeeded
  because DB reads fail soft to empty results. Route sizes/modes below are real;
  prerendered HTML content is empty-shell where it depends on DB rows.
- First Load JS shared by all: 102 kB. Middleware: 51.7 kB.
- Heaviest storefront routes: / 133 kB, /pc-builder 133 kB, /[slug] 131 kB,
  /p/[slug] 130 kB, /ups-calculator 129 kB, /account 129 kB.
- Rendering: / ISR 60s, /offer ISR 30s, /p/[slug] force-static+60s;
  dynamic storefront: /[slug], /brand/[slug], /categories/[slug],
  /category/[slug], /offer/[slug] (revalidate set but dynamic due to params
  without generateStaticParams), /product/[slug], /search.
  Admin pages: mixed static shells + force-dynamic where data is fetched server-side.

## Route table (pages only, API routes excluded — all ƒ dynamic, 102 kB)

```
┌ ○ /                                         11.5 kB         133 kB          1m      1y
├ ○ /_not-found                                  1 kB         103 kB
├ ƒ /[slug]                                   1.84 kB         131 kB
├ ○ /account                                    15 kB         129 kB
├ ƒ /admin                                      170 B         105 kB
├ ƒ /admin/activity-log                       6.47 kB         112 kB
├ ○ /admin/approvals                          3.72 kB         106 kB
├ ○ /admin/attributes                         5.99 kB         108 kB
├ ○ /admin/banners                            7.75 kB         110 kB
├ ○ /admin/branches                           4.82 kB         110 kB
├ ƒ /admin/brands                             6.95 kB         112 kB
├ ƒ /admin/categories                         9.38 kB         115 kB
├ ○ /admin/complaints                         4.23 kB         106 kB
├ ○ /admin/erp                                2.54 kB         104 kB
├ ○ /admin/expenses                           5.99 kB         108 kB
├ ƒ /admin/inventory                          5.19 kB         110 kB
├ ○ /admin/inventory/transfer                 15.6 kB         121 kB
├ ○ /admin/landing-products                      4 kB         106 kB
├ ƒ /admin/media                              4.52 kB         106 kB
├ ○ /admin/offers                             6.24 kB         113 kB
├ ○ /admin/options                            4.32 kB         106 kB
├ ○ /admin/orders                             4.53 kB         106 kB
├ ○ /admin/pc-builder                         7.07 kB         109 kB
├ ○ /admin/pos                                16.9 kB         125 kB
├ ƒ /admin/products                           13.8 kB         119 kB
├ ƒ /admin/products/[id]/edit                 4.32 kB         151 kB
├ ○ /admin/products/create                      175 B         146 kB
├ ○ /admin/purchases                          15.7 kB         121 kB
├ ○ /admin/purchases/other-house                348 B         102 kB
├ ƒ /admin/reports                            12.1 kB         114 kB
├ ○ /admin/reviews                            2.47 kB         104 kB
├ ƒ /admin/rma                                  348 B         102 kB
├ ƒ /admin/seo                                  170 B         105 kB
├ ○ /admin/settings                           2.44 kB         104 kB
├ ○ /admin/stock-notifications                5.06 kB         110 kB
├ ○ /admin/suppliers                          4.27 kB         106 kB
├ ○ /admin/users                              5.76 kB         108 kB
├ ƒ /brand/[slug]                             2.46 kB         120 kB
├ ○ /cart                                     7.77 kB         122 kB
├ ƒ /categories/[slug]                          348 B         102 kB
├ ƒ /category/[slug]                            348 B         102 kB
├ ○ /checkout                                  7.9 kB         122 kB
├ ○ /complaint                                4.11 kB         118 kB
├ ○ /emi-calculator                           10.7 kB         125 kB
├ ○ /login                                      348 B         102 kB
├ ○ /offer                                    2.09 kB         107 kB         30s      1y
├ ƒ /offer/[slug]                             1.05 kB         110 kB
├ ○ /p/[slug]                                   232 B         130 kB
├ ○ /pc-builder                               16.3 kB         133 kB
├ ƒ /product/[slug]                             348 B         102 kB
├ ƒ /products                                 2.46 kB         120 kB
├ ○ /register                                   348 B         102 kB
├ ○ /rma                                      5.09 kB         119 kB
├ ○ /robots.txt                                 348 B         102 kB
├ ƒ /search                                   2.46 kB         120 kB
├ ƒ /sitemap.xml                                348 B         102 kB
├ ○ /stores                                   2.22 kB         117 kB
├ ƒ /uploads/[...path]                          348 B         102 kB
└ ○ /ups-calculator                           14.9 kB         129 kB
```
