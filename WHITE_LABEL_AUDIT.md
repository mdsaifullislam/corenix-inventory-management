# White-label / sell-ready audit (2026-12-27)

## Implemented dynamic (Admin → Site Settings, defaults = current BD behavior)
Currency code/symbol/name, number locale, date locale, time zone, language, country, tax label + optional rate, local/remote shipping labels, logo/dark logo/favicon/OG image URLs, brand colour, feature toggles JSON (pc_builder, compare, wishlist, reviews, rma, complaint, emi, newsletter, popup, visitor_analytics, partner_purchasing, approvals, offers, pos).
Central `src/lib/format.ts` (formatMoney/formatDate/feature toggles); `formatTaka` delegates to it; root layout seeds format config, html lang, brand colour var, favicon, OG image, tagline/country metadata. Validation for currency/timezone/locale/colour/numbers/JSON. Security headers added. `.env.example` added.
Existing dynamic: name+rename SEO rewrite, tagline, contact/social blank-hide, shipping fees, payment badges, branches, EMI banks, offers/banners, RBAC menu ticks, approvals, categories/brands/filters/specs from DB.

## Audit findings (counts)
- ৳ 204 src lines/45 files; formatTaka 62 calls/11 files; toLocale* 292 (201 no locale); Asia/Dhaka 25 lines/15 files; Bangladesh copy 51 lines; Corenix 105 + Bytex 35 src lines (mostly storage keys/cookies); Lego 0 in code (DB name only).
- No i18n framework; Bangla search maps only; admin language selector cosmetic.
- Shipping model fixed inside/outside + branch IDs 2/3; payment enums bKash/Nagad/COD in 3 lists; tax amount manual, VAT copy only.
- Logo files static fallback; storefront colour/font mostly Tailwind/Lato (brand colour var now set, full ramp migration pending); admin theme per-browser localStorage.
- Feature toggles stored + navbar PC Builder gated; full route/API enforcement per module is follow-up.

## Sell blockers before charging a buyer
1. CRITICAL: scripts/seed-db.js contains weak default passwords (values not printed) + MySQL-era; remove/rotate, never ship. Scan full git history for secrets; rotate JWT_SECRET/DB/DB-tables passwords.
2. Fresh install broken: db:init -> missing scripts/init-db.js; schema.sql MySQL; no Postgres empty-install + first-admin bootstrap. Buyer cannot self-install yet.
3. No LICENSE/EULA/support terms.
4. Not multi-tenant: one deployment + one DB per buyer (price as such), no tenant_id.
5. Scrub buyer copy: demo purchases, catalogue/import data, uploads, product-specific scripts, internal reports, seeded WhatsApp/BD banks/tagline/CMS copy.
6. Auth: password min 6, no reset/2FA/email verification; rate limit in-memory; image remotePatterns ** http+https.
7. Currency switch relabels only (no conversion, no currency column). Display timezone != business-day timezone (DB pool/sales definitions pinned Asia/Dhaka; changing needs restart + review).
8. Remaining hardcoded surfaces to migrate to format.ts: ReportsView, POS, orders, purchases tk(), account, checkout/cart labels, JSON-LD priceCurrency, amount-in-words lakh/Taka.

## Buyer customization checklist
Set env (DATABASE_URL, JWT_SECRET, SITE_URL, DB_TABLES_PASSWORD_HASH), fresh DB, Admin → Site Settings (name/logo/colours/currency/locale/timezone/country/tax/shipping labels/contact/social/payment), branches, EMI banks or disable EMI, feature toggles, categories/brands/products, site pages copy, banner/offer images. Verify on fresh install, not current DB.
