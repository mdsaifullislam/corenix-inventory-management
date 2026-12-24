# Antislop Report — Bytex full site

Date: 2026-12-24. Skill: `~/workspace/custom-skills/antislop-ui/SKILL.md` (core `antislop.md` not supplied).
Direction: existing site identity — Bytex green primary, Lato, plain Bangladeshi tech
e-commerce (Star Tech / Potaka style). No DESIGN.md exists; no new palette invented.
Scope: storefront + admin. Visual/design cleanup only; logic, prices, countdowns,
data and routes preserved (two placebo fixes noted below add small wiring).
115 files changed. `npx tsc --noEmit` clean. Tests: EMI 16/16, checkout 18/18,
partner-money 12/12, RMA 6/6, media 17/17, sanitizer 14, search 29 — all pass.
Not browser-verified (runs on Saiful's laptop); check visually after pull/rebuild.

## Headline finding: primary was blue, not green

The site's primary palette was blue (`brand` #2563eb, hardcoded `#2340D0`/`#4F6BEA`
in 96+56 places, `--primary` blue in globals.css, indigo `--pa-primary` in admin
tokens), with sky/cyan/purple competing accents. Unified to Bytex green by value
remap, keeping every token/class name: `brand`/`blue` Tailwind ramps → emerald
(600 #059669), `navy` dark surfaces → neutral green-grey, hardcoded blues →
emerald-700/#34D399, globals `--primary` → emerald, admin `--pa-primary` indigo
ramp → emerald. Palette now: neutral + green + orange deal accent + functional
status colours (rose/amber) + bKash pink / Nagad orange brand marks.

## Found and fixed, by area

### Layout / home
- Rainbow per-category icon colours, competing sky/cyan/purple/red accents in
  Navbar/CategoryNav → brand green + neutral; orange kept only on the Offer button.
- Blue gradient section, sky→navy gradient PC-builder banner with cyan radial glow
  and capsule badge → flat surfaces, solid banner, no glow.
- Eyebrow labels duplicating every h2 removed; pill view-all buttons + arrows on
  every link → flat rounded-md, no arrows.
- Glass hero badge, glowing left stripe, blurred hero arrows → solid, plain.
  Black/30 gradient overlay kept for text legibility only.
- Footer: newsletter card kept (settled), radius/shadow reduced, rainbow payment
  chips → neutral, nested bottom-bar box flattened, social circles → rounded-md.
- **Invented placeholder hotlines (+880 1700-000002/3/4) removed from home.**
- `.glass-panel` / `.glow-brand` deleted from globals.css (zero usages).

### Product / listing
- **Invented "EARN 200 POINTS" ribbon on every product removed** (no points logic).
- Invented claims removed/neutralised: "guaranteed component replacement",
  fallback "What's in the Box" contents, "Official Brand Partner" capsule,
  SEO-block grey-market/dispatch claims, "Available In-Stock Models" heading on a
  query that never filtered stock → "Matching Models".
- Dark gradient headers → solid; lightbox backdrop-blur → solid; zero
  backdrop-blur left in area (price blur is functional, kept).
- Pill/rounded-3xl/soft-shadow/glow-hover → flat + border, deliberate radii.
  EMI purple pill and glossy WhatsApp kept in place (settled); shadow/lift dropped.
- Nested tinted boxes flattened (Key Features, spec table, branch tiles, filters).
- Eyebrows and all uppercase tracked labels removed; decorative section-heading
  icons and button arrows removed.
- ProductCard: plain shop card, Lato (Inter class removed), price in price font,
  no image zoom, real stock state shown when data present.
- Reviews were already honest (no fake stars) — styling only.

### Offer / cart / checkout / PC builder / tools / account / static
- Gradients, blur-3xl orbs, glow shadows, capsule badges, fake "LIVE" ping dot,
  emoji, decorative arrows removed across offer/cart/checkout/PC-builder/UPS/
  account/RMA/stores/complaint. Flip-clock countdown kept, solid green/orange.
- **Invented store addresses/phones/emails/hours/services removed** — stores page
  rewritten honest (Shop 1 Uttara, Shop 2 Dhanmondi, RMA Agargaon areas only).
- Invented account hotline/hours, reward-points-as-discount claim, "1 Year
  Official" warranty fallbacks, "100% Safe & Secure" / delivery-time promises,
  UPS "0% EMI" → "EMI", quote-modal 7-day validity → config's 3 days,
  free-assembly/24h-stress-test/"Verified Compatible" claims removed (real
  compatibility status shown).
- Placebos fixed with small wiring: PC Builder Share now encodes/restores the
  build in the URL; cart shipping choice carries to checkout (`?delivery=`);
  checkout fees render from `SHIPPING_FEES`; dead `/ups` link → `/products?q=UPS`;
  slugless cart items render as text, not dead links; Unsplash stock-photo
  fallbacks → plain icon box.
- EMI calculator untouched (already plain, all-in-one, no bank preselected).

### Admin shell / dashboard
- **Sample data that looked real:** fake dashboard sparklines deleted; revenue
  chart and sales donut fake series kept only under explicit "Sample — not real"
  labelling with question titles; all 10 Apex showcase pages got a sample banner;
  gradient chart fills → solid, chart palette green-led muted.
- 4 equal stat cards with tinted icon squares + capsule badges + 4 accent colours
  → hierarchy (Total Sales larger), flat icons, plain notes, functional colour only.
- Sidebar gradient logo, pulsing dot, tint-only active → solid, active = weight +
  fill + inset bar; Topbar flag emoji + filler Google/Figma/Slack shortcuts removed;
  notification ping + false "healthy stock" empty claim removed; dashboard
  "Command Center" hype titles → plain; nested tinted boxes flattened.
- ThemeCustomizer gradient/image skins kept (admin setting); default verified plain.

### Admin managers / pages (43 files)
- All 7 gradients → solid; decorative backdrop-blur and 21 coloured glow shadows
  removed; card/button big shadows → shadow-sm (modal/dropdown elevation kept).
- Radii/weight/tracking normalised: rounded-2xl/3xl → xl, font-black → bold,
  tracking-wider/widest → wide. Pills only for real badges/avatars/toggles.
- Purple/violet/rainbow stat colours → emerald/neutral; emoji removed from
  tabs/toasts/editor.
- **Invented stat claims removed/derived:** suppliers "Net 15/30", "100% Verified",
  "Tier 1"; branches "100% operational"; inventory "100% verified/matched".
- Purchases page: blue primaries → emerald, full dark-mode support added.
- No placebo controls or filler data found; empty states already honest.

### Shared UI / theme / skeletons
- Toast/dialog/dropdown radii + shadows reduced to overlay-only elevation;
  blue OK button → emerald; skeleton pulse respects reduced-motion; page-matched
  skeleton shapes untouched (settled).

## Left, with reason

- **Footer social + Google Play `href="#"`** — dead nav, kept; no URLs invented.
  Saiful must supply real links (known open item). Real Bytex phone also still
  needed (placeholder `+880 1700-000000` in quote config; invented numbers were
  removed from home/stores/account rather than replaced).
- **One-click demo credential chips on login** (admin123 etc.) — de-glossed but
  kept; removing is a security/function decision for Saiful. Should not ship publicly.
- HeroSlider Unsplash fallback slides + trust-strip claims — only render with no
  admin banners; business copy, not verifiable here, kept.
- ThemeCustomizer gradient/image theme options — admin-selectable, default plain.
- Wishlist/Compare toggles persist to localStorage but no page reads them yet —
  near-placebo, kept functional, needs a wishlist/compare page.
- Revenue chart / sales donut sample series — labelled Sample; real fix is a
  daily-sales query (logic, out of visual scope).
- `navy`/`sky`/`brand` class names kept (1,700+ usages) — values remapped to
  green/neutral instead of renaming. `.paces-label`/`.paces-badge` uppercase/pill
  definitions remain in tokens.css; admin files now avoid them where practical.
- Modal-overlay backdrop-blur (29) and modal/dropdown shadows — functional elevation.
- Status colours, stock dots, RMA stepper, discount badges, bKash/Nagad colours —
  real state/brand, kept muted. PDF ledger link blue kept (conventional link colour).
- SEO meta copy ("official warranty / best price") left for Saiful.
- Stores skeleton may mismatch the simpler stores layout; PC-builder share restore
  and cart→checkout delivery are typechecked, not runtime-tested.

## Checklist (antislop-ui)

Palette from site identity ✓ · accent at key moment (orange Offer/deal) ✓ ·
no decorative emoji ✓ · no bento/fake-terminal/pricing-template/left-stripe
decoration ✓ · nested boxes flattened ✓ · no eyebrow pill above H1 ✓ ·
controls real or flagged ✓ · no endless pulse/ping (skeleton loading only,
reduced-motion respected) ✓ · glass/glow/shadow/radius at dose caps ✓ ·
dots mark real state ✓ · dashboard built around decisions, sample labelled ✓ ·
numbers real or labelled placeholder ✓ · empty states name cause/next action ✓ ·
responsive + dark preserved ✓ · media sized, metrics measured not invented ✓.
