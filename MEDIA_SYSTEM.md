# Media System — Architecture, Audit & Operations

Bytex / Corenix storefront + admin. This document is the single reference for
how images are stored, served, organised, permissioned and (eventually)
moved to object storage. It describes the system **as audited on
2026-12-23** from the code in this repo and the Dec-3 database dump
(`bytex-neon-db-2026-12-03.sql`), plus the **contract** for the media-system
build (bulk actions, stats, optimisation retry, public variants). Anything
labelled *contract* is a specification to implement/verify, not a claim that
it is live today. Anything labelled *existing* was read in code.

> **Golden rule: image URLs are permanent.** `/api/media/<id>`,
> `/uploads/...` and external URLs stored in product/category/brand/banner
> rows must keep working through every migration in this document. Storage
> may move; URLs may not break.

---

## 1. Architecture (existing)

There are **three** image sources today, and the storefront treats them
interchangeably because every consumer just renders a URL string:

| # | Source | URL shape | Stored where | Served by |
|---|--------|-----------|--------------|-----------|
| 1 | Image Manager library | `/api/media/<id>` | PostgreSQL `media_files.data_base64` (base64 text) + `media_folders` tree | `src/app/api/media/[id]/route.ts` (public) |
| 2 | Legacy static uploads | `/uploads/banners/…`, `/uploads/brands/…`, `/uploads/categories/…`, `/uploads/products/…` | Files committed under `public/uploads/` (136 files, ~78 MB at audit; banners alone ~72 MB) | `src/app/uploads/[...path]/route.ts` + Next static/`headers()` immutable cache |
| 3 | External hotlinks | `https://…` (supplier/CDN URLs) | Only the URL, in `product_images.image_url` etc. | The third-party host; optimised on the fly by `next/image` (`remotePatterns: **`) |

Consumers store **plain URL strings**, never media ids as foreign keys:

- `product_images (id, product_id, image_url varchar(255), alt_text, is_primary, order_index)`
- `categories (image, banner, og_image)`, `brands (logo, banner, og_image)`,
  `banners (image_url)` — all `varchar(255)` URL columns.
- Rich-text descriptions, offer-section covers/posters and site settings
  likewise embed URL strings.

That looseness is why URL preservation (above) matters more than storage
tidiness: nothing in the database can be re-pointed by a join.

### 1.1 Image Manager storage

```sql
media_folders (id, name varchar(150), slug varchar(180), parent_id,
               is_system smallint, created_at)
media_files   (id, folder_id, filename varchar(255),
               mime_type varchar(60) DEFAULT 'image/webp',
               size_bytes int, width int, height int,
               data_base64 text NOT NULL, created_at)
```

- Library logic: `src/lib/media.ts` (list/search/breadcrumb/create/rename/
  delete/store). Folder slugs are **globally** unique (not per-parent);
  `createMediaFolder` de-duplicates with `-2`, `-3`, … suffixes.
- Admin API: `src/app/api/admin/media/route.ts` (browse/search/upload/
  create-folder/rename/delete) and `src/app/api/admin/upload/route.ts`
  (multipart upload used by product form, brands, categories, banners,
  options, rich-text editor). Both are staff-guarded in-route with
  `requireStaff()` (DB-verified staff JWT; anonymous/customer → 401).
- Admin UI: `src/app/admin/media/page.tsx` → `MediaManager.tsx` (browse,
  global jump-search, multi-upload, multi-select delete, new folder) and
  `MediaPicker.tsx` (same library as a picker modal, with rename/delete).
- Public serving: `GET /api/media/<id>` decodes base64 per request, serves
  only an allowlist of image mime types inline (anything else is downgraded
  to `application/octet-stream` + attachment), sandboxes SVG
  (`Content-Security-Policy: sandbox`), sets `nosniff`, and sends
  `Cache-Control: public, max-age=31536000, immutable` with a deterministic
  `ETag: "media-<id>"` (revalidations get a DB-free 304).
- Startup ensures `idx_media_files_folder (folder_id, id DESC)`
  (`src/lib/db.ts` perf indexes). There is **no** ensure-schema for the
  media tables themselves in code — they exist because the Dec-3 dump
  created them. A fresh database without that dump has no media tables
  (see §3, `scripts/add-media-system.sql`).

### 1.2 Upload pipeline (existing)

Both upload paths cap input at **8 MB** and accept images only
(multipart path: jpeg/png/webp/gif/avif/svg; data-URL path: any `image/*`).
Non-SVG input is run through `sharp` (`animated: false`), resized
**inside** a max width without enlargement, and re-encoded **WebP q82**:

| Path | Max width |
|------|-----------|
| `POST /api/admin/media` (Image Manager / picker, data-URL JSON) | 1600 |
| `POST /api/admin/upload` folder `banners` | 1600 |
| `POST /api/admin/upload` folder `brands` | 400 |
| `POST /api/admin/upload` everything else (products, categories, …) | 1000 |

SVG is stored byte-for-byte as uploaded. The stored row keeps the original
filename, output mime (`image/webp` or `image/svg+xml`), byte size and
pixel dimensions. **The original upload is not retained** — the resized
WebP *is* the library copy.

### 1.3 Folder auto-filing (existing)

Folders mirror the category tree (OpenCart-style). Dec-3 dump: **314
folders**, seeded `is_system = 1`, rooted at Products, Product Ads, Banners,
Brands, Categories, Uncategorized, then the department tree (Component →
RAM (Desktop) `ram`, SSD `ssd`, Graphics Card, …).

`POST /api/admin/upload` resolves the form field `folder` as:

1. Legacy buckets map first: `brands→brands`, `products→products`,
   `banners→banners`, `categories→categories`, `general→uncategorized`.
2. Otherwise the value is treated as a **category slug** (the product form
   sends the selected category's slug): direct folder-slug match wins;
   if a deep category has no folder, it walks **up** the category tree
   (recursive CTE) to the nearest ancestor that has one.
3. Final fallback: the `products` folder; if even that is missing,
   `folder_id = NULL` (library root).

Callers today: ProductForm + ProductOptionsManager send the category slug;
BrandsManager `brands`; CategoriesManager `categories`; banners admin
(its folder value); options admin + RichTextEditor hard-code `products`
(rich-text images landing in Products is a known wart, §9).

---

## 2. Audit findings (2026-12-23, code + Dec-3 dump)

Counts below are from the Dec-3 dump, not the live laptop DB — treat them
as shape, not current totals.

**Catalogue image reality.** `product_images`: 1,474 rows, of which
**1,467 are external https URLs**, 5 are `/uploads/...` and only **2 are
`/api/media/<id>`** — despite `media_files` holding **1,801** library
images. The library is well stocked; the catalogue mostly hotlinks
suppliers. Consequences: product imagery depends on third-party uptime and
hotlink policy, `next/image` optimises any host (`remotePatterns: **`,
http allowed), and deleting a library file rarely affects a product —
today. As uploads replace hotlinks this inverts, so reference-checking on
delete (§5 contract) becomes load-bearing.

**Categories/brands/banners.** All 1,170 categories have `image`, `banner`
and `og_image` NULL. Brands: 333 rows, 308 with no logo, 15 `/uploads/...`
logos, 10 other-relative logos, no banners/og images. Banners: 33 rows,
32 pointing at `/uploads/banners/...` (the ~72 MB of mostly-unoptimised
PNGs in `public/uploads/banners`).

**Findings, roughly by risk:**

1. **`robots.txt` blocks the library.** `src/app/robots.txt/route.ts`
   sends `Disallow: /api/*`, so crawlers may not fetch `/api/media/<id>`
   images at all — including the ones now listed in the image sitemap
   (§7). Fix (outside this doc's file ownership, flagged for the owner):
   add `Allow: /api/media/` **before** the `/api/*` disallow. External and
   `/uploads/` image URLs are unaffected.
2. **Any staff role can delete media.** Both media routes check only
   `requireStaff()` — shop staff, technicians, accounts, everyone. §6
   defines the RBAC tiers and `src/lib/media-permissions.ts` implements
   them; wiring them into the routes is the enforcement step.
3. **Delete has no reference check and no undo.** `deleteMediaFile` is a
   hard `DELETE`; products/banners embedding that URL silently lose the
   image (the picker warns in prose only). No trash, no restore, no
   "used by N products" count.
4. **10 `media_files` rows have `mime_type = 'text/html; charset=utf-8'`**
   (legacy bad imports; rest: 1,585 webp, 195 jpeg, 11 png). Serving
   already neutralises them (attachment + octet-stream), but they should
   be purged or re-imported; they are not images. Note the 195 jpeg rows
   also prove not everything passed the WebP pipeline (direct/legacy
   inserts bypass it).
5. **Base64-in-Postgres costs.** +33% bytes, every backup/dump carries the
   library (the Dec-3 dump is 73 MB largely for this), each uncached image
   view is a DB read + base64 decode, and there is no CDN in front. It
   works, and §4 keeps it working, but it is the scaling ceiling.
6. **Originals are destroyed on upload** (resize + WebP q82, GIF animation
   flattened by `animated: false`). No re-crop/re-encode from source is
   possible later; variant generation (§5) can only downscale from the
   stored copy. Acceptable for product photos; note it before uploading
   print/banner masters.
7. **No alt text / title / caption on library files.** `alt_text` exists
   only on `product_images`. Library picks therefore ship empty alt unless
   the product form adds it — an SEO/a11y gap the contract in §5 closes.
8. **ETag assumes immutability.** `ETag: "media-<id>"` + 1-year immutable
   caching means replacing a file's bytes in place would serve stale
   copies for a year. Rule: **never mutate `data_base64` for an existing
   id** — upload a new file (new id/URL) instead. Variant URLs (§5) must
   follow the same rule.
9. **Upload ergonomics/security edges.** The data-URL JSON path inflates
   payloads ~33% and inherits JSON body limits; filename is stored
   unsanitised (display-only today — keep it that way, never use it as a
   filesystem path); no malware scanning (mitigated by re-encode + mime
   allowlist + SVG sandbox); folder slug uniqueness is global, so two
   departments cannot both have a `accessories` subfolder slug.
10. **Search is filename-only**, page size fixed at 24, no sort/filter by
    size/date/type, no duplicate detection (same photo uploaded twice =
    two rows, two URLs).

What is already good and must not regress: staff guard in-route (not
middleware-only), mime allowlist + SVG sandbox + `nosniff` on both serving
routes, path-traversal guard on `/uploads/[...path]`, DB errors surfaced as
500 with a permission-fix hint instead of an empty library, category-tree
auto-filing with ancestor walk-up, immutable caching with cheap 304s.

---

## 3. Migration strategy — schema first, storage never forced

Principles: **no storage migration is required** for the media-system
build; existing URLs keep working byte-for-byte; every step is idempotent
and re-runnable; the laptop DB (PostgreSQL 19, `corenix_db`) is upgraded by
one SQL script, exactly like other DB changes in this repo.

### 3.1 `scripts/add-media-system.sql` (contract for the script)

The script is the single schema gate. It must be safe to run on (a) the
current laptop DB restored from the Dec-3 dump, (b) a fresh empty
database, and (c) twice in a row. Required contents:

```sql
-- Base tables (fresh-DB safety; no-ops on the current DB)
CREATE TABLE IF NOT EXISTS media_folders (...);   -- as §1.1, identity PKs
CREATE TABLE IF NOT EXISTS media_files   (...);   -- as §1.1, identity PKs

-- Additive columns only — never rename/drop/retype existing columns,
-- so old code keeps running against the new schema and vice versa.
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS alt_text    varchar(255);
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS title       varchar(255);
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS status      varchar(20) NOT NULL DEFAULT 'ready';
  -- status: ready | pending | processing | failed  (optimisation state, §5)
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS deleted_at  timestamp;  -- soft delete / trash
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS uploaded_by integer;    -- users.id, informational
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS checksum    varchar(64);-- sha256 of stored bytes, dedupe
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS storage_key varchar(500);
  -- NULL = bytes live in data_base64 (today, and the default forever
  -- until §4 is deliberately switched on). Non-NULL = object-storage key.

-- Variants (§5.3). Separate table so the original row/URL is untouched.
CREATE TABLE IF NOT EXISTS media_variants (
  id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  media_id integer NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
  variant varchar(30) NOT NULL,          -- thumb | card | medium | large
  mime_type varchar(60) NOT NULL DEFAULT 'image/webp',
  width integer, height integer, size_bytes integer NOT NULL DEFAULT 0,
  data_base64 text,                      -- NULL once storage_key is set
  storage_key varchar(500),
  status varchar(20) NOT NULL DEFAULT 'ready',
  created_at timestamp NOT NULL DEFAULT now(),
  UNIQUE (media_id, variant)
);

-- Indexes: folder listing already exists (db.ts); add the new access paths.
CREATE INDEX IF NOT EXISTS idx_media_files_deleted   ON media_files (deleted_at);
CREATE INDEX IF NOT EXISTS idx_media_files_status    ON media_files (status);
CREATE INDEX IF NOT EXISTS idx_media_files_checksum  ON media_files (checksum);
CREATE INDEX IF NOT EXISTS idx_media_folders_parent  ON media_folders (parent_id);
CREATE INDEX IF NOT EXISTS idx_media_variants_media  ON media_variants (media_id, variant);

-- Seed the system folder roots ONLY if absent (ON CONFLICT / NOT EXISTS),
-- so a fresh DB gets products/banners/brands/categories/uncategorized
-- and the current DB's 314-folder tree is untouched.
```

Run it the repo's usual way (adjust host/user if not the laptop default):

```powershell
& "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -d corenix_db -f scripts\add-media-system.sql
```

Then verify: `\d media_files`, `\d media_variants`, and
`SELECT count(*) FROM media_files;` unchanged from before the run.

### 3.2 URL preservation rules

| URL shape | Preservation mechanism |
|-----------|------------------------|
| `/api/media/<id>` | Ids never change; the route stays forever as the canonical resolver, whatever backend holds the bytes (§4). Soft-deleted files keep resolving until permanent delete (or return 410 only after permanent delete). |
| `/api/media/<id>?variant=…` | New in §5; additive — bare URL behaviour is frozen. |
| `/uploads/...` | Files stay in `public/uploads/`; if ever moved to object storage, the `src/app/uploads/[...path]` route becomes a redirect/proxy to the same path on the CDN. Never delete the route. |
| External https | Untouched. Optionally imported into the library later, product by product, updating `product_images.image_url` in the same transaction — a content task, not a migration. |

### 3.3 Rollout order

1. Run `scripts/add-media-system.sql` (additive; old code unaffected).
2. Deploy code that reads the new columns defensively (`status`/`deleted_at`
   may be NULL on pre-script rows — treat NULL as `ready`/not-deleted).
3. Wire RBAC checks (§6) into media routes; ship UI affordances to match.
4. Enable variants/bulk/stats/retry (§5). Backfill variants lazily
   (on first request or via retry) — no big-bang job.
5. Only if/when §4 is approved: object-storage dual-read, backfill,
   cutover. Each step reversible until the final base64 purge, which is
   optional and separate.

Rollback at steps 1–4 is "deploy previous code"; the additive schema can
stay. There is no step that rewrites stored image URLs.

---

## 4. Future S3 / CDN path (configuration only — not enabled)

Object storage is a **future option**, deliberately not part of the current
build. When the library outgrows base64-in-Postgres (watch: dump size,
uncached image latency, DB memory), the move is config + backfill, with
`/api/media/<id>` remaining the public URL throughout.

### 4.1 Environment variables (proposed names)

```ini
MEDIA_STORAGE_DRIVER=db            # db (default, today) | s3
MEDIA_CDN_BASE_URL=                # e.g. https://cdn.example.com — empty = serve via app
S3_BUCKET=                         # e.g. corenix-media
S3_REGION=                         # e.g. ap-southeast-1 (or auto for R2)
S3_ENDPOINT=                       # S3-compatible endpoint (R2/B2/MinIO); empty = AWS
S3_ACCESS_KEY_ID=                  # server-only secret — env/vault, never committed
S3_SECRET_ACCESS_KEY=              # server-only secret — env/vault, never committed
S3_FORCE_PATH_STYLE=false          # true for MinIO/some compatibles
```

Secrets live in `.env.local` / host env only, per repo rules — never in
commands, logs or committed files.

### 4.2 Cutover steps

1. **Dual-read resolver.** `GET /api/media/<id>` (and variants): if
   `storage_key` is set, 302-redirect to
   `${MEDIA_CDN_BASE_URL}/${storage_key}` (or proxy if no CDN); else serve
   `data_base64` exactly as today. Ship with driver still `db`.
2. **Backfill script** (idempotent, resumable): for each row with
   `storage_key IS NULL`, decode base64, `PUT` to
   `media/<id>/<filename>` (variants: `media/<id>/<variant>.webp`),
   verify size/checksum, then set `storage_key`. Bytes stay in the DB
   during backfill — a failed run changes nothing public.
3. **Flip writes.** `MEDIA_STORAGE_DRIVER=s3`: new uploads write to the
   bucket first, store `storage_key`, leave `data_base64` empty/NULL
   (requires relaxing its `NOT NULL` in a follow-up script — only at this
   step, never before).
4. **CDN in front** of the bucket; long immutable cache headers on objects
   (keys contain the media id, content never mutates — same rule as §2.8).
   Optionally point `MEDIA_CDN_BASE_URL` at it; app URLs do not change.
5. **Optional purge**, weeks later and only with a verified backup:
   null out `data_base64` for rows with `storage_key`. This is the only
   irreversible step and is never bundled with cutover.

`/uploads/...` legacy files can be synced to the same bucket under
`uploads/...` keys with the route redirecting (§3.2), retiring the 78 MB
from the repo — again, paths unchanged.

---

## 5. API documentation

Conventions (existing, keep for new endpoints): JSON bodies
`{ success: boolean, ... }`, errors `{ success: false, error: string }`
(plus optional `hint`), 401 = no/invalid staff session, 403 = staff but
RBAC-denied (§6), 400 = bad input, 404 = not found, 500 = DB/server error
with the real message (never a fake empty success). Admin routes are
`force-dynamic`; public serving is immutable-cached.

### 5.1 Existing endpoints (verified in code)

**`GET /api/admin/media`** — staff. Query: `folder_id` (omit = root),
`search`, `page` (24/page).
No `search`: `{ success, breadcrumb: MediaFolder[], folders, files, total, page, pages }`
where folders carry `file_count`/`child_count` and files carry
`id, folder_id, filename, mime_type, size_bytes, width, height, created_at`
(never `data_base64`).
With `search`: global jump-search across all folders —
`{ success, search_mode: true, breadcrumb: [], folders (with path), files (with folder_path), total, page, pages }`.

**`POST /api/admin/media`** — staff, JSON. Two actions:
- `{ action: "create_folder", name, parent_id? }` → `{ success, id, slug }`
- `{ action: "upload", folder_id?, filename, dataUrl }` (data-URL, ≤8 MB,
  `image/*`) → `{ success, id, url: "/api/media/<id>" }`. Pipeline §1.2.

**`PUT /api/admin/media`** — staff, rename:
`{ kind: "file" | "folder", id, name }` → `{ success }` / 404.

**`DELETE /api/admin/media?file_id=<id>`** — staff, hard-deletes the file.
**`DELETE /api/admin/media?folder_id=<id>`** — deletes an **empty** folder
only; 400 if it contains files/subfolders, 404 if absent.

**`POST /api/admin/upload`** — staff, `multipart/form-data`:
`file` + `folder` (category slug or legacy bucket, §1.3), ≤8 MB,
jpeg/png/webp/gif/avif/svg → `{ success, url, id, folder, filename, size, type }`.

**`GET /api/media/<id>`** — **public**, no auth. §1.1 serving rules:
image-mime allowlist inline, SVG sandboxed, everything else attachment,
`ETag: "media-<id>"`, `Cache-Control: public, max-age=31536000, immutable`,
304 on matching `If-None-Match`, 400 bad id, 404 unknown id.

### 5.2 Contract: admin CRUD extensions, bulk, stats, retry

To implement in the media-system build; shapes are the contract other
code (UI, tests) should code against.

**Edit metadata / move** — `PATCH /api/admin/media`
`{ id, alt_text?, title?, filename?, folder_id? }` (folder_id `null` =
root) → `{ success, file }`. Requires `canEditMedia`. Renaming/moving
never changes `/api/media/<id>`.

**Soft delete / restore** — `DELETE /api/admin/media?file_id=<id>` becomes
soft (sets `deleted_at`) once the §3 columns exist; the file disappears
from listings/search but its public URL keeps resolving (existing product
pages must not break because someone tidied the library).
`POST /api/admin/media` `{ action: "restore", id }` clears `deleted_at`.
Permanent purge is explicit and Super-Admin-only:
`DELETE /api/admin/media?file_id=<id>&permanent=1` → row + variants gone,
public URL 404s thereafter. Requires `canDeleteMedia` /
`canPermanentDelete` respectively (§6). Delete responses include a
reference warning when known consumers embed the URL:
`{ success, references: { product_images: n, banners: n, ... } }`
(counted by exact URL match; best-effort, rich-text embeds may be missed —
say so in the UI copy).

**Bulk** — `POST /api/admin/media/bulk`
`{ action: "delete" | "restore" | "move" | "permanent-delete", ids: number[], folder_id? }`
→ `{ success, succeeded: number, failed: number, results: [{ id, ok, error? }] }`.
Partial failure is normal, not a 500: process each id independently,
report per-id outcomes, cap `ids` at 200 per call. RBAC per action as
above; `permanent-delete` checks `canPermanentDelete` for the whole call.

**Stats** — `GET /api/admin/media/stats` → e.g.
```json
{ "success": true,
  "files": 1801, "folders": 314, "trashed": 0,
  "total_bytes": 0, "by_mime": [{ "mime_type": "image/webp", "files": 1585, "bytes": 0 }],
  "by_status": { "ready": 1801, "pending": 0, "processing": 0, "failed": 0 },
  "largest": [{ "id": 0, "filename": "…", "size_bytes": 0 }],
  "unreferenced_estimate": 0 }
```
Counts must exclude trashed files except `trashed` itself;
`unreferenced_estimate` is labelled an estimate (URL-string matching).

**Optimisation retry** — `POST /api/admin/media/retry`
`{ id }` or `{ ids: number[] }` → `{ success, results: [{ id, ok, status, error? }] }`.
Re-runs variant generation (§5.3) for files in `failed`/`pending` (or any
file, idempotently: existing ready variants are left alone unless
`{ force: true }`). Requires `canEditMedia`. Synchronous per file is fine
at this scale; a file that still fails stays `failed` with the error
recorded — retry must never delete or corrupt the original.

### 5.3 Contract: optimisation pipeline & public variants

Stored library copy stays as today (WebP q82, max width per §1.2). On top,
generate downscaled variants — never upscale, skip variants wider than
the source:

| Variant | Max width | Intended use |
|---------|-----------|--------------|
| `thumb` | 160 | admin grids, cart, brand logos (2× of 80) |
| `card` | 480 | product cards (2× of ~240) |
| `medium` | 828 | product page main image, category tiles |
| `large` | 1600 | zoom, banners, offer covers |

All WebP q82 (matches existing pipeline and `next.config` WebP-only
choice). SVG and GIF: no raster variants — serve the original.
Generation is lazy-or-retry (§5.2), recorded in `media_variants` with
`media_files.status` summarising (`ready` when all applicable variants
exist). `next/image` optimisation remains available on top; variants exist
so non-Next consumers (feeds, PDFs, emails, image sitemap) get sane sizes
without the optimizer.

**Public variant serving** — `GET /api/media/<id>?variant=thumb|card|medium|large`
- Allowlisted variant names only; anything else → 400 (no arbitrary
  `?w=` resizing: unbounded sizes = cache/CPU abuse).
- Same mime/SVG/nosniff rules as the bare URL; `ETag: "media-<id>-<variant>"`;
  `Cache-Control: public, max-age=31536000, immutable`; DB-free 304.
- Variant not yet generated: generate synchronously once and store, or if
  generation fails, serve the original bytes (200, original ETag) and mark
  status `failed` for retry — a missing variant must never 404 an image
  that exists.
- Unknown id → 404; trashed file → still resolves (see soft delete);
  permanently deleted → 404.

---

## 6. Folder structure & auto rules

Existing behaviour is §1.3. The standing rules for the build:

| Upload context | Folder rule |
|----------------|-------------|
| Product photo / product option image | Product's category folder (slug match, walk up category tree), else `products` |
| Brand logo/banner | `brands` |
| Category image/banner | `categories` (per-category subfolder only if one already exists — do not auto-create 1,170 folders) |
| Hero/offer banner, offer poster/cover | `banners` / `product-ads` |
| Rich-text / page content image | `uncategorized` until a dedicated content folder exists — **stop hard-coding `products`** (known wart, §2) |
| Image Manager manual upload | The folder currently open; root if none |
| Anything unresolved | `products` fallback, then library root (`folder_id NULL`) — never fail the upload over filing |

Rules that keep the tree sane:

- **System folders** (`is_system = 1`: roots + category tree) are
  rename/delete-protected in the API regardless of RBAC — auto-filing
  depends on their slugs. Staff-created folders are fully manageable by
  `canManageFolders` roles; only empty folders delete.
- New **top-level categories** should get a matching media folder when
  created (same slug, under the department folder); deep subcategories
  rely on walk-up. Until that hook exists, creating the folder manually in
  the Image Manager with the exact category slug is the workaround.
- Slugs are global (§1.1): name staff folders distinctly
  (`ram-offer-2026`, not a second `ram`).
- Moving a file between folders is organisational only — URL, product
  references and caches are unaffected. Re-filing is always safe.

---

## 7. RBAC matrix

Implemented as pure functions in **`src/lib/media-permissions.ts`**
(`canViewMedia`, `canUploadMedia`, `canEditMedia`, `canDeleteMedia`,
`canPermanentDelete`, `canManageFolders`, plus `mediaRoleTier` /
`getMediaPermissions`). Matching is fuzzy on `role_slug`/`role_name`,
same style as `src/lib/permissions.ts`, because roles are editable data.

| Capability | Super Admin | Admin | Product Manager | Content Manager | Viewer | Other staff* |
|------------|:-----------:|:-----:|:---------------:|:---------------:|:------:|:------------:|
| View / browse / search / pick | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Upload | ✅ | ✅ | ✅ | ✅ | — | — |
| Edit (rename, move, alt/title) | ✅ | ✅ | ✅ | ✅ | — | — |
| Delete (soft / trash, restore) | ✅ | ✅ | ✅ | ✅ | — | — |
| Manage folders (create/rename/move/delete empty) | ✅ | ✅ | ✅ | ✅ | — | — |
| **Permanent delete (purge)** | ✅ | — | — | — | — | — |

\* Other staff = shop-manager, shop-staff, purchase-manager, rma-manager,
technician, accounts-manager, hr-manager, operator, … (view-only).

Notes, honestly:

- **Product Manager / Content Manager / Viewer roles do not exist in the
  Dec-3 dump** (roles present: super-admin, admin, shop-manager,
  shop-staff, purchase-manager, inventory-manager, rma-manager,
  technician, seo-manager, operator, executive-web-developer,
  accounts-manager, hr-manager). The tiers activate automatically if those
  roles are created in Admin → Roles — no code change. Until then,
  media-adjacent existing roles map onto tiers: `seo-manager` and web
  developer → content-manager; `inventory-manager` → product-manager.
  A slug ending in `-admin` (e.g. `product-admin`) resolves to the Admin
  tier — name new roles with that in mind.
- Today every staff session can do everything (§2.2), so wiring these
  checks in only ever **removes** access. Expect shop/ops staff to lose
  upload/delete; that is the point, but tell them first.
- Enforcement pattern for routes (401 vs 403 kept distinct):
  ```ts
  const user = await requireStaff();
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!canUploadMedia(user)) return NextResponse.json({ success: false, error: 'Forbidden: your role cannot upload media' }, { status: 403 });
  ```
  UI hiding is cosmetic; the route check is the security boundary.
  Public `GET /api/media/<id>` stays unauthenticated by design (product
  images are public); RBAC governs the library, not the storefront.

---

## 8. Image sitemap

`src/app/sitemap.xml/route.ts` now emits Google image-sitemap entries
inline (no separate file to keep in sync): the `<urlset>` declares
`xmlns:image`, and each published product `<url>` lists up to 10 of its
`product_images` (primary first, then `order_index`) as
`<image:image><image:loc>…</image:loc><image:title>alt_text or product name</image:title></image:image>`.
Relative URLs (`/api/media/…`, `/uploads/…`) are absolutised against
`SITE_URL`; external URLs pass through; all values are XML-escaped
(external URLs containing `&` previously would have broken the XML — page
`<loc>`s are escaped too now). The image query is isolated in its own
try/catch: if it fails, the sitemap serves exactly the page URLs it served
before. Public, `revalidate = 3600`,
`Cache-Control: public, max-age=3600, s-maxage=3600` — unchanged.

Caveats: (1) the `robots.txt` `/api/*` disallow (§2.1) must gain
`Allow: /api/media/` or crawlers cannot fetch library images listed here;
external/`/uploads/` images are already fetchable. (2) One sitemap file
holds 50,000 URLs — at ~1.4k products there is ample headroom; split by
section only if the catalogue grows ~30×. (3) Category/brand/banner images
are not listed yet (mostly NULL today, §2) — add the same pattern when
they are populated.

---

## 9. Image Manager user guide

**Where:** Admin → Media Library → Image Manager (`/admin/media`).
The same library opens as a picker wherever an image is chosen
(product form, banners, categories, brands, offers).

- **Browse:** click a folder to open it; breadcrumb (Home icon = root)
  walks back up. Folders mirror shop categories — product photos uploaded
  while editing a product are filed into that product's category folder
  automatically, so look there first.
- **Search:** the search box searches **every** folder by filename and
  shows each result's folder path; click a folder result to jump to it.
  Name files descriptively before uploading (`rtx-5060-front.webp` beats
  `IMG_2041.jpg`) — filename is all search has.
- **Upload:** upload button (or in the picker, "Upload here") accepts
  multiple images at once, max 8 MB each. JPEG/PNG/WebP/GIF/AVIF are
  converted to WebP and resized automatically; SVG logos are kept as-is.
  Uploads land in the folder you have open. There is no undo for
  overwriting — uploads always create a new image with a new URL, they
  never replace an existing one.
- **Use an image:** in the picker, click the image to select it; its
  `/api/media/<id>` URL is filled in for you. That URL is permanent —
  renaming or moving the file later does not break pages using it.
- **Rename / delete:** pencil/trash actions in the picker; in the manager,
  tick images and use delete-selected. Deleting an image that products
  still use will break those product photos — check before deleting,
  prefer leaving unused images in place. Only empty folders can be
  deleted. (Soft-delete/trash, bulk move and reference warnings arrive
  with the §5.2 contract; until then delete is immediate and final.)
- **New folder:** name it, it is created inside the folder you have open.
  Do not rename or delete the category/system folders — automatic filing
  depends on them.
- **Alt text:** set descriptive alt text on the product image in the
  product form (library-level alt arrives with §5.2). It is what image
  search and screen readers read.

---

## 10. Deployment

Local-first, as with the rest of Corenix (laptop, VS Code, PostgreSQL 19,
`corenix_db`):

1. Pull the code; `npm install` only if dependencies changed (media work
   uses existing `sharp`/`pg` — no new deps expected).
2. Run `scripts/add-media-system.sql` (§3.1) **before** first use of new
   media features; it is additive and safe ahead of the code.
3. Rebuild/restart: `npm run build` then `npm run start` for browsing
   (dev mode is slower); hard-refresh the admin once.
4. Smoke-check: `/admin/media` lists folders, an upload appears and its
   `/api/media/<id>` opens, `/sitemap.xml` contains `<image:image>`.
5. If publishing later: set `NEXT_PUBLIC_APP_URL` to the real domain
   (sitemap/image URLs follow), apply the `robots.txt` allow (§2.1),
   and decide §4 before traffic makes base64 serving hurt.

No env vars are required for the current (DB) driver. §4.1 lists the
future ones; none should be set until that cutover is approved.

---

## 11. Testing checklist / report template

Copy this table into the change report; fill Result/Evidence honestly
(✅ pass / ❌ fail / ⏭ not run + why). Do not mark a row pass on code
reading alone where it says "live".

| # | Check | How | Result | Evidence |
|---|-------|-----|--------|----------|
| 1 | Schema script idempotent | Run `add-media-system.sql` twice on a copy of the DB; row counts unchanged | ⏭ | |
| 2 | Fresh-DB safety | Run script on empty DB; system folders seeded | ⏭ | |
| 3 | Existing URLs preserved | Sample `/api/media/<id>` + `/uploads/...` URLs before/after; byte-identical | ⏭ | |
| 4 | Upload pipeline | Upload jpg/png/gif/svg >8 MB and <8 MB via manager + product form; WebP q82, width caps §1.2, SVG untouched, oversize rejected | ⏭ | |
| 5 | Auto-filing | Product in deep category → ancestor folder; brand/category/banner buckets; unknown folder → products | ⏭ | |
| 6 | Browse/search/picker | Folder counts, breadcrumb, global search paths, picker select fills URL | ⏭ | |
| 7 | Rename/move | URL unchanged, product page still renders image | ⏭ | |
| 8 | Soft delete + restore | Gone from listing, public URL still 200, restore re-lists | ⏭ | |
| 9 | Permanent delete | Super Admin only; URL 404s; variants gone; reference warning shown | ⏭ | |
| 10 | Bulk partial failure | Mix valid/invalid ids; per-id results, counts correct | ⏭ | |
| 11 | Stats accuracy | Totals vs `SELECT count(*), sum(size_bytes) FROM media_files WHERE deleted_at IS NULL` | ⏭ | |
| 12 | Variants | thumb/card/medium/large sizes, no upscale, SVG/GIF original, bad variant 400, missing variant falls back | ⏭ | |
| 13 | Retry | Force a `failed` file, retry → ready; retry on ready file is a no-op | ⏭ | |
| 14 | RBAC matrix | One login per tier (§7) incl. viewer + shop-staff; 401 anonymous, 403 denied actions, UI matches | ⏭ | |
| 15 | Serving safety | text/html row downloads as attachment; SVG sandboxed; ETag 304; immutable headers | ⏭ | |
| 16 | Image sitemap | `/sitemap.xml` valid XML, image entries for published products only, absolute locs, `&` escaped; DB-down fallback still serves page URLs | ⏭ | |
| 17 | Typecheck | `npx tsc --noEmit` clean | ⏭ | |
| 18 | Regression | Product/category/brand/banner pages render images; PC Builder + PDF images unaffected | ⏭ | |

Report header: date, commit/branch, DB (laptop `corenix_db` / copy),
tester, build mode (dev/production), known failures carried over.

---

## 12. Limitations (honest)

- **Not yet built** (contract only, §5.2–5.3): soft delete/trash, bulk,
  stats, retry, variants, library alt/title, reference counting. Until
  they land, delete is hard and immediate, and the only sizes are the
  stored copy + `next/image` on-the-fly.
- **RBAC functions exist but are not wired** into the media routes by this
  change (file ownership); until wired, any staff role retains full media
  access. Product/Content Manager and Viewer roles must also be created
  in Admin → Roles before those tiers mean anything.
- **`scripts/add-media-system.sql` is specified here (§3.1)** and was
  being created by the parallel media build at audit time — verify the
  landed script against §3.1 (idempotent, additive, seeds only if absent)
  and run it on the laptop DB by hand before using new media features.
- **Base64 in Postgres** remains the storage engine: +33% size, library
  inside every backup, DB read per uncached view, no CDN. §4 is the exit,
  unapproved and unbuilt.
- **Originals are not retained** on upload (§2.6); variants can only
  downscale from the stored WebP. Animated GIFs are flattened.
- **Most product images are external hotlinks** (§2); the library,
  variants and sitemap cannot fix a supplier deleting their image.
  Importing them is a content project, not done here.
- **Reference counting by URL string is best-effort**: rich-text embeds,
  PDFs and external sites embedding `/api/media/<id>` are invisible to it.
  Permanent delete can still break things nobody counted.
- **No dedupe, virus scan, EXIF stripping policy, or quota** today;
  checksum column (§3.1) enables dedupe later, nothing enforces it yet.
- **Audit counts are Dec-3 dump counts**, not live laptop numbers; folder
  tree and totals will have moved since.
- Image sitemap lists **product images only**, capped at 10/product;
  category/brand/banner imagery joins when those columns are populated.

