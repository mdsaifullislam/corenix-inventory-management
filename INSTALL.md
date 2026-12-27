# Install guide (fresh deployment)

One deployment = one copy of this app + one PostgreSQL database.
There is no multi-tenancy: every buyer/shop gets their own
deployment and their own database.

## Requirements

- Node.js 20 or newer (developed on Node 24) and npm
- PostgreSQL 14 or newer (an **empty** database you can create
  tables in; the `pg_trgm` extension is used for search indexes if
  your DB user may create it — the installer warns and continues
  without it)
- A reverse proxy / TLS terminator for production use (the app
  itself serves plain HTTP via `next start`)

## 1. Get the code and install dependencies

```bash
git clone <your-copy-of-this-repository>
cd <repository-directory>
npm ci        # or: npm install
```

## 2. Create an empty PostgreSQL database

Example with a local PostgreSQL (adjust names/passwords):

```sql
CREATE USER app_user WITH PASSWORD 'choose-a-strong-password';
CREATE DATABASE app_db OWNER app_user;
```

On a managed provider (Neon, Supabase, Railway, RDS, …) create a
database there and copy its connection string instead. If the
provider requires TLS, the connection string usually already
contains `?sslmode=require`.

## 3. Configure environment

```bash
cp .env.example .env.local
```

Edit `.env.local` and set at minimum:

| Variable | What |
| --- | --- |
| `DATABASE_URL` | `postgresql://app_user:PASSWORD@HOST:5432/app_db` |
| `JWT_SECRET` | Long random string, unique to this deployment. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `ADMIN_EMAIL` | Email for the first Super Admin account |
| `ADMIN_PASSWORD` | Its password — **at least 12 characters**. There is no default password; the installer refuses to create an admin without one. |
| `SITE_URL`, `NEXT_PUBLIC_SITE_URL` | Your public URL, e.g. `https://shop.example.com` |

Optional: `ADMIN_NAME`, `ADMIN_PHONE`,
`DB_TABLES_PASSWORD_HASH` (see `.env.example`).

Never commit `.env.local`. It is already covered by `.gitignore`.

## 4. Initialise the database

```bash
npm run db:init
```

This is idempotent (safe to re-run) and does exactly this:

1. Connects via `DATABASE_URL` (or the `PG*` variables).
2. Best-effort `CREATE EXTENSION pg_trgm` (warning only on failure).
3. Applies `scripts/schema.pg.sql` — `CREATE TABLE / INDEX
   IF NOT EXISTS` only, in one transaction. It never drops or
   alters existing data.
4. Seeds password-free reference data only: staff roles, four
   branches (ids 1–4: Main Warehouse, Shop 1, Shop 2,
   RMA & Service Hub — POS defaults to branch 2, so do not
   renumber them; rename them in Admin → Branches), and expense
   categories. **No products, customers, orders or demo data.**
5. Creates the first Super Admin from `ADMIN_EMAIL` /
   `ADMIN_PASSWORD`. If a Super Admin already exists, credentials
   are left untouched — re-running never resets a password and
   never creates a second super admin from changed env vars.

`npm run db:seed` re-applies steps 2–4 only and creates no user
accounts. (The old MySQL-era seed that created accounts with weak
published passwords has been deleted; never restore it, and rotate
any credential it ever created.)

After the first successful `db:init`, **delete `ADMIN_PASSWORD`
from `.env.local`** — the running app does not need it.

## 5. Build and run

```bash
npm run build
npm run start          # serves on port 3000 by default
```

Put your reverse proxy / TLS in front of port 3000. For a quick
local check, open `http://localhost:3000`, then sign in at
`/login` (staff sign-in) with `ADMIN_EMAIL` / the password you set,
and you should land in `/admin`.

## 6. First-run configuration (Admin → Site Settings)

A fresh install starts with the original shop's defaults
(name, currency, locale, timezone, shipping labels/fees, feature
toggles). Before going live, set at least:

- Site name, tagline, logo / dark logo / favicon / OG image,
  brand colour
- Currency code/symbol/name, number & date locale, time zone,
  language, country, tax label (and rate if used)
- Contact phone, WhatsApp number, email, website, social links,
  address, BIN/VAT (blank fields hide themselves on the storefront)
- Shipping labels and fees, payment-method badges
- Feature toggles for modules you do not use (PC builder, EMI,
  RMA, offers, POS, …)
- Branches (rename the four seeded branches, set address/phone),
  EMI banks (or disable EMI), categories, brands, products,
  banners/offers, and the site-pages copy (About / Terms /
  Refund / Privacy / Warranty)

Changing the display time zone in Site Settings does **not** move
the business-day boundary: sales/report day definitions are pinned
to `Asia/Dhaka` in the database layer. Changing that is a code
change plus a restart — ask your developer before selling outside
that timezone. Likewise, switching currency relabels amounts; it
does not convert stored prices.

## Updating

```bash
git pull
npm ci
npm run db:init        # idempotent; applies any new tables/indexes
npm run build
npm run start          # restart your process manager instead
```

Back up the database before updating
(`pg_dump "$DATABASE_URL" > backup.sql`). The runtime also has
best-effort `ensure*` schema checks, but `db:init` is the supported
way to bring a database up to date.

## Troubleshooting

- **`DATABASE_URL is not set`** — `.env.local` missing or not in the
  repo root. The installer reads `.env.local` / `.env`; shell
  environment variables take precedence.
- **`No Super Admin exists yet and ADMIN_EMAIL / ADMIN_PASSWORD
  are not set`** — set both (password ≥ 12 chars) and re-run.
  This is deliberate: there is no default password to fall back to.
- **Login fails right after install** — check you are using the
  exact `ADMIN_EMAIL` and the password from install time (re-running
  `db:init` with a different password does **not** change it), and
  that `JWT_SECRET` is set in the app's environment.
- **`pg_trgm` warning** — harmless; search works without trigram
  indexes. Ask your DB provider/superuser to enable the extension
  and re-run `db:init` for faster search.
- **Permission errors creating tables/indexes** — the DB user in
  `DATABASE_URL` must own (or be able to create objects in) the
  database. On a fresh database created as in step 2 this is
  automatic.

## Honest limits of this installer

- `scripts/schema.pg.sql` was derived from the code (the original
  MySQL `scripts/schema.sql`, the runtime `ensure*` DDL in
  `src/lib/**`, and INSERT/UPDATE column lists), **not** from a
  dump of the original production database. It is a complete
  fresh-install schema for the code as shipped, but it is not
  guaranteed byte-for-byte identical to any existing production
  database (extra legacy columns/indexes there are harmless; do
  not run this expecting to migrate an existing shop's data).
- It installs an empty shop: no catalogue, customers, orders,
  images, or CMS copy beyond the app's built-in defaults. Budget
  time for step 6 and for entering/importing products.
- One deployment per buyer (no multi-tenancy, no `tenant_id`).
- Uploaded images are stored in the database (base64), so database
  size grows with the media library; plan backups accordingly.
