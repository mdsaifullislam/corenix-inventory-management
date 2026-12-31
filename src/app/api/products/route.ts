import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { removeRedirectForSlug } from '@/lib/redirects';
import { getPcBuilderSlots } from '@/lib/pc-builder-config';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_PRICE_JOIN, LIVE_SPECIAL_COLUMNS } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { isInventorySynced, parseCustomStockQty } from '@/lib/inventory-sync-shared';
import { fetchAdminProductList } from '@/lib/admin-products-list';
import { getCurrentUser, requireStaff, canAccessMenuHrefs } from '@/lib/auth';
import { STAFF_PRODUCT_LIST_HREFS } from '@/lib/menu-api-access';
import { stripProductCosts } from '@/lib/public-product';
import { sanitizeHtmlIfMarkup } from '@/lib/sanitize-html';
import { absoluteUrl } from '@/lib/site';
import { saveProductSpecs } from '@/lib/product-specs';
import { allocateProductMedia } from '@/lib/media';
import { getCategoryBrandSeparation, normalizeProductCategoryBrand, trueCategoryOf, withTrueCategory } from '@/lib/category-brand-separation';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

// --- Product image payload normalization ---------------------------------
// The admin form now sends images as objects
// ({ image_url, alt_text, is_primary, order_index }, primary first at
// order_index 0) alongside the plain primary_image string; legacy callers
// send plain URL strings (primary_image + gallery URLs). Both shapes are
// normalized to the product_images columns (image_url, alt_text,
// is_primary, order_index) with these invariants:
//   * deduped by trimmed URL — primary_image appearing again in images
//     (the current form does this) never creates a second row;
//   * exactly one primary when there is at least one image:
//     primary_image wins when set, else the first entry flagged
//     is_primary, else the first image (legacy behaviour);
//   * primary is order_index 0 and the rest follow their supplied
//     order_index (array position when absent), renumbered contiguously
//     so gaps/duplicates in the payload cannot persist;
//   * alt_text falls back to the product name when blank (capped at the
//     column's 255 chars from the schema dump).
interface NormalizedProductImage {
  image_url: string;
  alt_text: string;
  is_primary: 0 | 1;
  order_index: number;
}

function imageEntryUrl(entry: unknown): string {
  if (typeof entry === 'string') return entry.trim();
  if (entry && typeof entry === 'object') {
    const record = entry as Record<string, unknown>;
    const url = record.image_url ?? record.url;
    return typeof url === 'string' ? url.trim() : '';
  }
  return '';
}

function imageEntryAlt(entry: unknown): string {
  if (entry && typeof entry === 'object') {
    const alt = (entry as Record<string, unknown>).alt_text;
    return typeof alt === 'string' ? alt.trim() : '';
  }
  return '';
}

function parseImageFlag(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === '1' ||
    (typeof value === 'string' && value.toLowerCase() === 'true')
  );
}

function normalizeProductImages(
  primaryImage: unknown,
  images: unknown,
  fallbackAlt: unknown
): NormalizedProductImage[] {
  const fallback = typeof fallbackAlt === 'string' ? fallbackAlt.trim() : '';
  const primaryUrl = imageEntryUrl(primaryImage);

  interface Candidate {
    image_url: string;
    alt_text: string;
    flaggedPrimary: boolean;
    sortOrder: number;
    position: number;
  }
  const byUrl = new Map<string, Candidate>();
  const list = Array.isArray(images) ? images : [];
  list.forEach((entry, position) => {
    const url = imageEntryUrl(entry);
    if (!url) return;
    const record =
      entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
    const rawOrder = record?.order_index;
    const parsedOrder =
      typeof rawOrder === 'number'
        ? rawOrder
        : typeof rawOrder === 'string' && rawOrder.trim() !== ''
          ? Number(rawOrder)
          : NaN;
    const sortOrder = Number.isFinite(parsedOrder) ? parsedOrder : position;
    const alt = imageEntryAlt(entry);
    const flaggedPrimary = parseImageFlag(record?.is_primary);
    const existing = byUrl.get(url);
    if (existing) {
      // Duplicate URL: keep one row, but don't lose a later alt/primary flag.
      if (!existing.alt_text && alt) existing.alt_text = alt;
      existing.flaggedPrimary = existing.flaggedPrimary || flaggedPrimary;
      existing.sortOrder = Math.min(existing.sortOrder, sortOrder);
      return;
    }
    byUrl.set(url, { image_url: url, alt_text: alt, flaggedPrimary, sortOrder, position });
  });

  // primary_image sync: it is the primary even when images omits it
  // (legacy primary + gallery-strings payload) or flags a different row.
  if (primaryUrl) {
    const existing = byUrl.get(primaryUrl);
    if (existing) {
      if (!existing.alt_text) existing.alt_text = imageEntryAlt(primaryImage);
    } else {
      byUrl.set(primaryUrl, {
        image_url: primaryUrl,
        alt_text: imageEntryAlt(primaryImage),
        flaggedPrimary: true,
        sortOrder: 0,
        position: -1,
      });
    }
  }

  const candidates = [...byUrl.values()];
  if (candidates.length === 0) return [];
  const byOrder = (a: Candidate, b: Candidate) =>
    a.sortOrder - b.sortOrder || a.position - b.position;
  const primary =
    (primaryUrl ? byUrl.get(primaryUrl) : undefined) ??
    candidates.find((c) => c.flaggedPrimary) ??
    [...candidates].sort(byOrder)[0];
  const rest = candidates.filter((c) => c !== primary).sort(byOrder);
  return [primary, ...rest].map((c, index) => ({
    image_url: c.image_url,
    alt_text: (c.alt_text || fallback).slice(0, 255),
    is_primary: (index === 0 ? 1 : 0) as 0 | 1,
    order_index: index,
  }));
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);

    // Staff catalogue-list mode (Admin → Products + Purchases picker).
    // Includes draft rows, excludes archived, includes purchase_cost.
    //
    // Perf round 3: with a `page` param this is the server-paginated
    // Admin → Products list — page/limit/q/field/highlight/category/
    // brand/status all filter in SQL and the response carries the filtered
    // `total` plus catalogue counts and category/brand facets, so the
    // browser only ever receives one page of rows. Without `page` the
    // response shape is unchanged (Purchases picker: q + limit, first
    // `limit` rows, no meta queries); the only row-level change is that
    // overview/key_features_json/meta_* are presence markers, not full
    // text (the list UI only checks non-emptiness).
    if (searchParams.get('fields') === 'list') {
      // Staff only: this mode includes purchase_cost and draft products.
      const staffUser = await getCurrentUser();
      if (!staffUser) {
        return NextResponse.json(
          { error: 'You must be signed in as staff to view the full product list.' },
          { status: 401 }
        );
      }
      // This mode carries purchase_cost + drafts: an explicit menu
      // selection must include Products/Purchases (NULL = all, [] =
      // none). Public product search below stays public.
      if (!canAccessMenuHrefs(staffUser, STAFF_PRODUCT_LIST_HREFS)) {
        return NextResponse.json(
          { error: 'Forbidden: your role does not include Products or Purchases menu access.' },
          { status: 403 }
        );
      }
      const pageParam = searchParams.get('page');
      const paginated = pageParam !== null;
      const result = await fetchAdminProductList(
        {
          page: paginated ? parseInt(pageParam || '1', 10) || 1 : 1,
          limit: parseInt(searchParams.get('limit') || (paginated ? '48' : '5000'), 10) || (paginated ? 48 : 5000),
          q: searchParams.get('q') || undefined,
          field: searchParams.get('field') || undefined,
          highlight: searchParams.get('highlight') || undefined,
          category: searchParams.get('category') || undefined,
          brand: searchParams.get('brand') || undefined,
          status: searchParams.get('status') || undefined,
          sort: searchParams.get('sort') || undefined,
          branchStockId: parseInt(searchParams.get('branch_stock_id') || '', 10) || undefined,
        },
        { withMeta: paginated }
      );
      if (!paginated) {
        return NextResponse.json({ products: result.products });
      }
      return NextResponse.json({
        products: result.products,
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        counts: result.counts,
        categories: result.categories,
        brands: result.brands,
      });
    }

    const category = searchParams.get('category');
    const brand = searchParams.get('brand');
    const isPcBuilder = searchParams.get('pc_builder');
    const q = searchParams.get('q');

    const conditions: string[] = ["p.status = 'published'"];
    const params: any[] = [];

    let effectiveCategory = category;
    let effectiveBrand = brand;
    if (category) {
      const sep = await getCategoryBrandSeparation().catch(() => null);
      const row = sep?.categories.find((c: any) => c.slug === category);
      if (sep && row && sep.brandCategoryIds.has(row.id)) {
        const parent = trueCategoryOf(sep, row.id);
        const leafBrand = sep.brandByCategoryId.get(row.id);
        if (parent) effectiveCategory = parent.slug;
        if (!effectiveBrand && leafBrand) effectiveBrand = leafBrand.slug;
      }
      conditions.push(`p.category_id IN (
        WITH RECURSIVE cat_tree AS (
          SELECT id FROM categories WHERE slug = ?
          UNION ALL
          SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
        )
        SELECT id FROM cat_tree
      )`);
      params.push(effectiveCategory);
    }
    if (effectiveBrand) {
      conditions.push('b.slug = ?');
      params.push(effectiveBrand);
    }
    if (isPcBuilder === '1') {
      // When the admin has configured PC Builder categories
      // (Admin → PC Builder), products are fetched automatically from the
      // catalogue by the selected categories/subcategories — including
      // products added later, with no per-product PC Builder flag needed.
      // With no configuration saved, keep the legacy is_pc_builder flag.
      let configuredCategoryIds: number[] = [];
      try {
        const slots = await getPcBuilderSlots();
        configuredCategoryIds = [...new Set(slots.flatMap((s) => s.category_ids))];
      } catch {
        configuredCategoryIds = [];
      }
      if (configuredCategoryIds.length) {
        const placeholders = configuredCategoryIds.map(() => '?').join(', ');
        conditions.push(`p.category_id IN (${placeholders})`);
        params.push(...configuredCategoryIds);
      } else {
        conditions.push('p.is_pc_builder = 1');
      }
      // Perf round 3: per-slot loading. The builder page passes the opened
      // slot's category ids (slot category + descendants) so only that
      // slot's products cross the wire instead of the whole builder pool
      // on page load. This only ever narrows the pool above (configured
      // categories / legacy flag still apply), never widens it.
      const categoriesParam = searchParams.get('categories');
      if (categoriesParam) {
        const categoryIds = [...new Set(categoriesParam.split(',').map((v) => parseInt(v, 10)).filter((v) => v > 0))].slice(0, 500);
        if (categoryIds.length) {
          conditions.push(`p.category_id IN (${categoryIds.map(() => '?').join(', ')})`);
          params.push(...categoryIds);
        }
      }
    }
    if (q) {
      // ILIKE, not LIKE: Postgres LIKE is case-sensitive, so an admin
      // typing "ss" would never match "SSD …" product names. Escape
      // wildcards so %/_ in the term match literally.
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      // Slug included so redirect-target pickers can search by URL, as
      // their old client-side filter allowed.
      conditions.push(
        "(p.name ILIKE ? OR p.sku ILIKE ? OR coalesce(p.model, '') ILIKE ? OR b.name ILIKE ? OR p.slug ILIKE ?)"
      );
      params.push(like, like, like, like, like);
    }
    const idsParam = searchParams.get('ids');
    if (idsParam) {
      // Exact lookup for admin pickers: names for already-selected
      // products that fall outside the current search page.
      const ids = [...new Set(idsParam.split(',').map((v) => parseInt(v, 10)).filter((v) => v > 0))].slice(0, 500);
      if (ids.length) {
        conditions.push(`p.id IN (${ids.map(() => '?').join(', ')})`);
        params.push(...ids);
      }
    }

    const limitParam = parseInt(searchParams.get('limit') || '50', 10);
    const limit = Math.min(Math.max(1, isNaN(limitParam) ? 50 : limitParam), 5000);

    const pcBuilderMode = isPcBuilder === '1';
    // PC Builder rows carry no offer-campaign columns, so that mode skips
    // the offer tables/join entirely (one less lateral join per row).
    if (!pcBuilderMode) await ensureOfferTables();
    await Promise.all([ensureSpecialPriceTable(), ensureInventorySyncColumn()]);
    // Slim column list (was p.* ~35 cols): every caller of this mode
    // (PC Builder, offer/landing pickers, redirect options) needs only
    // these. No cost fields are selected at all now. PC Builder mode is
    // slimmer still (perf round 3): only the fields the builder page
    // reads — no brand_id/status/created_at, no special-price window,
    // no offer title/window, no brand slug.
    const products = await query<any[]>(
      pcBuilderMode
        ? `SELECT p.id, p.name, p.slug, p.sku, p.model, p.category_id,
                  p.selling_price, p.discount_price, p.stock_status, p.sync_with_inventory, p.custom_stock_qty,
                  p.is_pc_builder, p.pc_builder_component, p.warranty_period,
                  sp.special_price,
                  b.name as brand_name,
                  c.name as category_name, c.slug as category_slug,
                  (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image,
                  (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
           FROM products p
           JOIN brands b ON p.brand_id = b.id
           JOIN categories c ON p.category_id = c.id
           ${LIVE_SPECIAL_PRICE_JOIN}
           WHERE ${conditions.join(' AND ')}
           ORDER BY p.id DESC LIMIT ${limit}`
        : `SELECT p.id, p.name, p.slug, p.sku, p.model, p.brand_id, p.category_id,
                  p.selling_price, p.discount_price, p.stock_status, p.sync_with_inventory, p.custom_stock_qty, p.status,
                  p.is_pc_builder, p.pc_builder_component, p.warranty_period,
                  p.created_at, ${LIVE_SPECIAL_COLUMNS},
                  b.name as brand_name, b.slug as brand_slug,
                  c.name as category_name, c.slug as category_slug,
                  (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image,
                  (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
           FROM products p
           JOIN brands b ON p.brand_id = b.id
           JOIN categories c ON p.category_id = c.id
           ${LIVE_SPECIAL_JOIN}
           WHERE ${conditions.join(' AND ')}
           ORDER BY p.id DESC LIMIT ${limit}`,
      params
    );

    return NextResponse.json(
      { products: stripProductCosts(withTrueCategory(await getCategoryBrandSeparation().catch(() => null), products || [])) },
      // PC Builder slot lists are public and identical for everyone,
      // but they carry selling/discount/special prices and stock, so
      // the browser cache is capped at 30s with no SWR tail (was
      // 300s + 600s SWR = up to ~15 minutes stale). Every other mode
      // (admin pickers, cart re-price by ids) is explicitly no-store
      // so a price/stock response is never heuristically cached.
      isPcBuilder === '1'
        ? { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30' } }
        : { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureInventorySyncColumn();
    const body = await req.json();
    const {
      name,
      slug,
      sku,
      model,
      barcode,
      mpn,
      brand_id,
      category_id,
      warranty_period,
      status = 'published',
      stock_status = 'In Stock',
      sync_with_inventory = false,
      custom_stock_qty,
      purchase_cost,
      selling_price,
      discount_price,
      is_featured = false,
      is_hot = false,
      is_new = false,
      is_pc_builder = false,
      pc_builder_component = null,
      primary_image,
      images = [],
      overview,
      what_in_box,
      warranty_info,
      key_features = [],
      specs = [], // Array of { attribute_id, attribute_value }
      inventory = [], // Array of { branch_id, quantity }
      meta_title,
      meta_desc,
      focus_keyword,
    } = body;

    // 0. Slug uniqueness — a duplicate product URL is rejected with a clear
    // warning instead of silently saving under a different URL.
    let finalSlug = (slug || name || 'product')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');
    if (!finalSlug) finalSlug = 'product-' + Date.now().toString(36);
    const slugOwner = await queryOne<any>(`SELECT id, name FROM products WHERE slug = ? LIMIT 1`, [finalSlug]);
    if (slugOwner) {
      return NextResponse.json(
        {
          error: `This product URL is already used by "${slugOwner.name}" (Product #${slugOwner.id}). Please change the URL slug and try again.`,
          code: 'DUPLICATE_SLUG',
          usedBy: { id: slugOwner.id, name: slugOwner.name },
        },
        { status: 409 }
      );
    }

    // 0b. SKU uniqueness — same rule: warn and do not save.
    let finalSku = (sku || `SKU-${Date.now().toString(36).toUpperCase()}`).trim();
    const skuOwner = await queryOne<any>(`SELECT id, name FROM products WHERE sku = ? LIMIT 1`, [finalSku]);
    if (skuOwner) {
      return NextResponse.json(
        {
          error: `This SKU is already used by "${skuOwner.name}" (Product #${skuOwner.id}). Please change the SKU and try again.`,
          code: 'DUPLICATE_SKU',
          usedBy: { id: skuOwner.id, name: skuOwner.name },
        },
        { status: 409 }
      );
    }

    // Custom website stock number (shown only when not synced with
    // website): blank = status only; otherwise a whole number >= 0.
    const customStockQty = parseCustomStockQty(custom_stock_qty);
    if (customStockQty === undefined) {
      return NextResponse.json(
        { error: 'Custom website stock number must be a whole number of 0 or more, or blank.' },
        { status: 400 }
      );
    }

    const normalizedAssignment = await normalizeProductCategoryBrand(category_id, brand_id);
    const finalCategoryId = normalizedAssignment.categoryId;
    const finalBrandId = normalizedAssignment.brandId;
    const discountAmount = discount_price && discount_price < selling_price ? selling_price - discount_price : 0;
    const discountPercent = discount_price ? Math.round((discountAmount / selling_price) * 100) : 0;

    // Handle PC Builder component assignment
    let finalIsPcBuilder = is_pc_builder ? 1 : 0;
    let finalPcComponent: string | null = null;

    if (finalIsPcBuilder) {
      if (pc_builder_component) {
        finalPcComponent = pc_builder_component;
      } else if (finalCategoryId) {
        const cat = await queryOne<any>(`SELECT slug, name FROM categories WHERE id = ?`, [finalCategoryId]);
        if (cat) {
          const cSlug = (cat.slug || '').toLowerCase();
          const cName = (cat.name || '').toLowerCase();

          // Only auto-resolve for genuine standalone components (never complete systems or laptops)
          const isCompleteSystem = cSlug.includes('desktop-pc') || cSlug.includes('laptop') || cSlug.includes('brand-pc') || cSlug.includes('all-in-one');
          if (!isCompleteSystem) {
            if (cSlug.includes('ram') || cSlug.includes('memory') || cSlug.includes('ddr4') || cSlug.includes('ddr5') || (cName.includes('ram') && !cName.includes('laptop'))) finalPcComponent = 'ram';
            else if (cSlug.includes('processor') || cSlug.includes('cpu') || (cName.includes('processor') && !cName.includes('desktop'))) finalPcComponent = 'cpu';
            else if (cSlug.includes('motherboard') || cSlug.includes('mobo') || cName.includes('motherboard')) finalPcComponent = 'motherboard';
            else if (cSlug.includes('cooler') || cSlug.includes('cooling') || cName.includes('cooler')) finalPcComponent = 'cooler';
            else if (cSlug.includes('storage') || cSlug.includes('ssd') || cSlug.includes('hdd') || cSlug.includes('nvme') || cName.includes('ssd')) finalPcComponent = 'storage';
            else if (cSlug.includes('graphics') || cSlug.includes('gpu') || cName.includes('graphics card')) finalPcComponent = 'gpu';
            else if (cSlug.includes('power-supply') || cSlug.includes('psu') || cName.includes('power supply')) finalPcComponent = 'psu';
            else if (cSlug.includes('casing') || cSlug.includes('case') || cSlug.includes('chassis') || cName.includes('casing')) finalPcComponent = 'case';
            else if (cSlug.includes('monitor') || cSlug.includes('display') || cName.includes('monitor')) finalPcComponent = 'monitor';
            else if (cSlug.includes('keyboard') || cName.includes('keyboard')) finalPcComponent = 'keyboard';
            else if (cSlug.includes('mouse') || cSlug.includes('mice') || cName.includes('mouse')) finalPcComponent = 'mouse';
            else if (cSlug.includes('ups') || cName.includes('ups')) finalPcComponent = 'ups';
          }
        }
      }
    }

    // 1. Insert product
    const pRes = await query<any>(
      `INSERT INTO products (
        name, slug, sku, model, barcode, mpn, brand_id, category_id, warranty_period, status, stock_status,
        sync_with_inventory, custom_stock_qty,
        purchase_cost, avg_cost, selling_price, discount_price, min_selling_price,
        discount_amount, discount_percent, is_featured, is_hot, is_new, is_pc_builder,
        pc_builder_component, seo_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 92)`,
      [
        name,
        finalSlug,
        finalSku,
        model || null,
        barcode || null,
        mpn || null,
        finalBrandId,
        finalCategoryId,
        warranty_period || '1 Year Official Warranty',
        status || 'published',
        stock_status || 'In Stock',
        isInventorySynced(sync_with_inventory),
        customStockQty,
        purchase_cost || 0,
        purchase_cost || 0,
        selling_price,
        discount_price || null,
        purchase_cost ? purchase_cost * 1.05 : 0,
        discountAmount,
        discountPercent,
        is_featured ? 1 : 0,
        is_hot ? 1 : 0,
        is_new ? 1 : 0,
        finalIsPcBuilder ? 1 : 0,
        finalPcComponent || null,
      ]
    );

    const productId = (pRes as any).insertId;

    // 2. Primary and gallery images (objects with alt/order, or legacy
    // URL strings; deduped against primary_image — see helper above).
    for (const image of normalizeProductImages(primary_image, images, name)) {
      await query(
        `INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES (?, ?, ?, ?, ?)`,
        [productId, image.image_url, image.alt_text, image.is_primary, image.order_index]
      );
    }

    // 3. Dynamic Specifications (shared identity/dedupe rules)
    await saveProductSpecs(productId, specs);

    // 4. Structured Product Overview & Description
    // Overview is rendered as HTML on the storefront: allowlist-sanitize
    // on save (render-side sanitizing covers rows stored before this).
    await query(
      `INSERT INTO product_descriptions (product_id, overview, key_features_json, what_in_box, warranty_info)
       VALUES (?, ?, ?, ?, ?)`,
      [
        productId,
        sanitizeHtmlIfMarkup(overview),
        JSON.stringify(key_features),
        what_in_box || 'Product, manual, documentation',
        warranty_info || warranty_period || 'Official Manufacturer Warranty'
      ]
    );

    // 5. Dedicated SEO & Schema
    await query(
      `INSERT INTO product_seo (product_id, meta_title, meta_desc, focus_keyword, canonical_url, og_title, og_desc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        productId,
        meta_title || `${name} Price in Bangladesh | CORENIX`,
        meta_desc || `Buy ${name} at lowest price from CORENIX Bangladesh. Genuine warranty and multi-branch stock.`,
        focus_keyword || name.toLowerCase(),
        absoluteUrl(`/${finalSlug}`),
        meta_title || `${name} | CORENIX`,
        meta_desc || `Official ${name} available in Bangladesh.`
      ]
    );

    // 6. Location-Based Multi-Branch Inventory
    const branches = await query<any[]>(`SELECT id FROM branches`);
    for (const b of branches) {
      const branchInventory = Array.isArray(inventory)
        ? inventory.find((inv: any) => Number(inv.branch_id) === Number(b.id))
        : undefined;
      const branchStock = branchInventory
        ? Math.max(0, parseInt(branchInventory.quantity, 10) || 0)
        : 5;
      await query(
        `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level, shelf_location)
         VALUES (?, ?, ?, 0, 2, ?)`,
        [productId, b.id, branchStock, `SHELF-${b.id}-01`]
      );
    }

    // 7. Allocate uploaded/picked media now that the product exists.
    // Images uploaded while this was still a draft (or before
    // category/brand were chosen) move into
    // Products/<category chain>/<brand>/<product id>.
    let mediaAllocation: Awaited<ReturnType<typeof allocateProductMedia>> = null;
    let mediaAllocationWarning: string | null = null;
    try {
      mediaAllocation = await allocateProductMedia(productId, [primary_image, images, overview]);
      if (mediaAllocation?.warnings.length) mediaAllocationWarning = mediaAllocation.warnings.join(' ');
    } catch (allocationError: any) {
      console.error('Allocate product media error:', allocationError);
      mediaAllocationWarning = allocationError?.message || 'Product saved, but its images could not be allocated to a folder.';
    }

    // 8. Audit Log
    await logAudit({
      module: 'Catalogue',
      action: 'Create Product',
      recordId: productId,
      newData: { name, sku, finalSlug, selling_price },
    });

    // The new product owns this URL now — remove any redirect an earlier
    // deleted/archived product left behind for the same slug.
    await removeRedirectForSlug(finalSlug);

    revalidatePath('/', 'page');
    revalidateStorefront([finalSlug]);
    return NextResponse.json({ success: true, productId, slug: finalSlug, mediaAllocation, mediaAllocationWarning });
  } catch (error: any) {
    console.error('Create product error:', error);
    const msg = String(error?.message || '');
    if (error?.code === '23505' || msg.includes('duplicate key')) {
      if (msg.includes('slug')) {
        return NextResponse.json(
          { error: 'This product URL is already used by another product. Please change the URL slug and try again.', code: 'DUPLICATE_SLUG' },
          { status: 409 }
        );
      }
      if (msg.includes('sku')) {
        return NextResponse.json(
          { error: 'This SKU is already used by another product. Please change the SKU and try again.', code: 'DUPLICATE_SKU' },
          { status: 409 }
        );
      }
    }
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
