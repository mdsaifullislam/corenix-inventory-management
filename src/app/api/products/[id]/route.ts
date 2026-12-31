import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { createRedirect, isValidRedirectTarget, removeRedirectForSlug, logDeletedProduct } from '@/lib/redirects';
import { getCurrentUser, requireStaff, canAccessMenuHrefs } from '@/lib/auth';
import { STAFF_PRODUCT_DETAIL_HREFS } from '@/lib/menu-api-access';
import { createProductDeleteRequest } from '@/lib/delete-requests';
import { stripProductCost } from '@/lib/public-product';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { isInventorySynced, parseCustomStockQty } from '@/lib/inventory-sync-shared';
import { sanitizeHtmlIfMarkup } from '@/lib/sanitize-html';
import { absoluteUrl } from '@/lib/site';
import { saveProductSpecs } from '@/lib/product-specs';
import { allocateProductMedia } from '@/lib/media';
import { getCategoryBrandSeparation, normalizeProductCategoryBrand, withTrueCategory } from '@/lib/category-brand-separation';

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

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  // Auth-dependent payload (staff see draft/archived + cost fields,
  // public only published, costs stripped) with live price/stock:
  // never HTTP-cache it.
  const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
  try {
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400, ...noStore });
    }
    await ensureInventorySyncColumn();

    // Product row and staff check are independent: one parallel round
    // (was sequential), then the five detail queries in a second
    // round (was five sequential awaits).
    const [product, staffSession] = await Promise.all([
      queryOne<any>(
        `SELECT p.*,
                b.name as brand_name, b.slug as brand_slug,
                c.name as category_name, c.slug as category_slug
         FROM products p
         LEFT JOIN brands b ON p.brand_id = b.id
         LEFT JOIN categories c ON p.category_id = c.id
         WHERE p.id = ?`,
        [productId]
      ),
      getCurrentUser(),
    ]);

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404, ...noStore });
    }
    // Staff view (draft/archived + cost fields) needs a ticked
    // Products menu for explicit selections; a no-menu role gets
    // exactly the public view instead.
    const staffUser =
      staffSession && canAccessMenuHrefs(staffSession, STAFF_PRODUCT_DETAIL_HREFS)
        ? staffSession
        : null;

    // Staff may fetch any product (incl. draft/archived, with cost fields)
    // for the admin editor. The public only ever sees published products
    // and never the cost fields p.* carries — draft/archived ids answer
    // 404 so their existence is not leaked either.
    if (!staffUser && product.status !== 'published') {
      return NextResponse.json({ error: 'Product not found' }, { status: 404, ...noStore });
    }
    const sep = await getCategoryBrandSeparation().catch(() => null);
    const trueProduct = withTrueCategory(sep, [product])[0];
    const safeProduct = staffUser ? trueProduct : stripProductCost(trueProduct);

    const [images, description, seo, specs, inventory] = await Promise.all([
      query<any[]>(
        `SELECT id, image_url, alt_text, is_primary, order_index FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, order_index ASC, id ASC`,
        [productId]
      ),
      queryOne<any>(
        `SELECT * FROM product_descriptions WHERE product_id = ? LIMIT 1`,
        [productId]
      ),
      queryOne<any>(
        `SELECT * FROM product_seo WHERE product_id = ? LIMIT 1`,
        [productId]
      ),
      query<any[]>(
        `SELECT ps.id, ps.attribute_id, ps.attribute_value, ps.custom_label, a.name as attr_name, a.code as attr_code
         FROM product_specifications ps
         LEFT JOIN attributes a ON ps.attribute_id = a.id
         WHERE ps.product_id = ?
         ORDER BY ps.id ASC`,
        [productId]
      ),
      query<any[]>(
        `SELECT b.id as branch_id, b.name as branch_name, b.code as branch_code, b.type as branch_type,
                COALESCE(inv.quantity, 0) as quantity,
                COALESCE(inv.reserved_qty, 0) as reserved_qty,
                COALESCE(inv.shelf_location, CONCAT('SHELF-', b.id, '-01')) as shelf_location
         FROM branches b
         LEFT JOIN inventory inv ON inv.branch_id = b.id AND inv.product_id = ?
         ORDER BY b.id ASC`,
        [productId]
      ),
    ]);

    return NextResponse.json(
      {
        product: {
          ...safeProduct,
          images,
          description,
          seo,
          specs,
          inventory,
        },
      },
      noStore
    );
  } catch (error: any) {
    console.error('Fetch product error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500, ...noStore });
  }
}

export async function PUT(req: NextRequest, { params }: RouteContext) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }
    await ensureInventorySyncColumn();
    const existingProduct = await queryOne<any>(`SELECT slug, custom_stock_qty FROM products WHERE id = ?`, [productId]);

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
      status,
      stock_status,
      sync_with_inventory,
      custom_stock_qty,
      purchase_cost,
      selling_price,
      discount_price,
      is_featured,
      is_hot,
      is_new,
      is_pc_builder,
      pc_builder_component,
      primary_image,
      images,
      overview,
      key_features,
      what_in_box,
      warranty_info,
      specs,
      inventory,
      meta_title,
      meta_desc,
      focus_keyword,
    } = body;

    // Custom website stock number (shown only when not synced with
    // website): blank = status only; whole number >= 0 otherwise.
    // Absent from the payload = keep the stored value.
    const customStockQty = 'custom_stock_qty' in body
      ? parseCustomStockQty(custom_stock_qty)
      : (existingProduct?.custom_stock_qty ?? null);
    if (customStockQty === undefined) {
      return NextResponse.json(
        { error: 'Custom website stock number must be a whole number of 0 or more, or blank.' },
        { status: 400 }
      );
    }

    const normalizedAssignment = await normalizeProductCategoryBrand(category_id, brand_id);
    const finalCategoryId = normalizedAssignment.categoryId;
    const finalBrandId = normalizedAssignment.brandId;
    const discountAmount = discount_price && Number(discount_price) < Number(selling_price) ? Number(selling_price) - Number(discount_price) : 0;
    const discountPercent = discount_price && Number(selling_price) > 0 ? Math.round((discountAmount / Number(selling_price)) * 100) : 0;

    // Duplicate URL / SKU guard — warn and do not save when another product
    // already uses this product's URL slug or SKU.
    if (slug) {
      const slugOwner = await queryOne<any>(
        `SELECT id, name FROM products WHERE slug = ? AND id != ? LIMIT 1`,
        [slug, productId]
      );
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
    }
    if (sku) {
      const skuOwner = await queryOne<any>(
        `SELECT id, name FROM products WHERE sku = ? AND id != ? LIMIT 1`,
        [sku, productId]
      );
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
    }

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

    // 1. Update Core Product Table
    await query(
      `UPDATE products SET
        name = ?,
        slug = ?,
        sku = ?,
        model = ?,
        barcode = ?,
        mpn = ?,
        brand_id = ?,
        category_id = ?,
        warranty_period = ?,
        status = ?,
        stock_status = ?,
        sync_with_inventory = ?,
        custom_stock_qty = ?,
        purchase_cost = ?,
        selling_price = ?,
        discount_price = ?,
        discount_amount = ?,
        discount_percent = ?,
        is_featured = ?,
        is_hot = ?,
        is_new = ?,
        is_pc_builder = ?,
        pc_builder_component = ?,
        updated_at = NOW()
       WHERE id = ?`,
      [
        name,
        slug,
        sku,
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
        selling_price || 0,
        discount_price || null,
        discountAmount,
        discountPercent,
        is_featured ? 1 : 0,
        is_hot ? 1 : 0,
        is_new ? 1 : 0,
        finalIsPcBuilder ? 1 : 0,
        finalPcComponent || null,
        productId,
      ]
    );

    // 2. Replace product images when the edit form sends the full image
    // list (objects with alt/order incl. the primary at order 0, or legacy
    // URL strings; deduped against primary_image — see helper above).
    // An empty list with no primary_image clears all images.
    if (Array.isArray(images)) {
      await query(`DELETE FROM product_images WHERE product_id = ?`, [productId]);
      for (const image of normalizeProductImages(primary_image, images, name)) {
        await query(
          `INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES (?, ?, ?, ?, ?)`,
          [productId, image.image_url, image.alt_text, image.is_primary, image.order_index]
        );
      }
    } else if (imageEntryUrl(primary_image)) {
      // Legacy partial update (primary_image only, no image list): sync it
      // as the single primary at order 0 while keeping the existing
      // gallery's alt text and relative order, deduped by URL. Rewriting
      // the rows also repairs any legacy duplicate/multiple-primary rows.
      const existingImages = await query<any[]>(
        `SELECT image_url, alt_text, is_primary, order_index FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, order_index ASC, id ASC`,
        [productId]
      );
      await query(`DELETE FROM product_images WHERE product_id = ?`, [productId]);
      for (const image of normalizeProductImages(primary_image, existingImages || [], name)) {
        await query(
          `INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES (?, ?, ?, ?, ?)`,
          [productId, image.image_url, image.alt_text, image.is_primary, image.order_index]
        );
      }
    }

    // 3. Update Descriptions
    const descExists = await queryOne<any>(
      `SELECT id FROM product_descriptions WHERE product_id = ? LIMIT 1`,
      [productId]
    );

    // Overview is rendered as HTML on the storefront: allowlist-sanitize
    // on save (render-side sanitizing covers rows stored before this).
    const cleanOverview = sanitizeHtmlIfMarkup(overview);

    const keyFeaturesJson = Array.isArray(key_features)
      ? JSON.stringify(key_features)
      : typeof key_features === 'string'
      ? key_features
      : '[]';

    if (descExists) {
      await query(
        `UPDATE product_descriptions SET
          overview = ?,
          key_features_json = ?,
          what_in_box = ?,
          warranty_info = ?
         WHERE product_id = ?`,
        [
          cleanOverview,
          keyFeaturesJson,
          what_in_box || 'Product, manual, documentation',
          warranty_info || warranty_period || 'Official Manufacturer Warranty',
          productId,
        ]
      );
    } else {
      await query(
        `INSERT INTO product_descriptions (product_id, overview, key_features_json, what_in_box, warranty_info)
         VALUES (?, ?, ?, ?, ?)`,
        [
          productId,
          cleanOverview,
          keyFeaturesJson,
          what_in_box || 'Product, manual, documentation',
          warranty_info || warranty_period || 'Official Manufacturer Warranty',
        ]
      );
    }

    // 4. Update SEO
    const seoExists = await queryOne<any>(
      `SELECT id FROM product_seo WHERE product_id = ? LIMIT 1`,
      [productId]
    );

    if (seoExists) {
      await query(
        `UPDATE product_seo SET
          meta_title = ?,
          meta_desc = ?,
          focus_keyword = ?,
          canonical_url = ?
         WHERE product_id = ?`,
        [
          meta_title || `${name} Price in Bangladesh | CORENIX`,
          meta_desc || `Buy ${name} at lowest price from CORENIX Bangladesh. Genuine warranty and multi-branch stock.`,
          focus_keyword || (name || '').toLowerCase(),
          absoluteUrl(`/${slug}`),
          productId,
        ]
      );
    } else {
      await query(
        `INSERT INTO product_seo (product_id, meta_title, meta_desc, focus_keyword, canonical_url, og_title, og_desc)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          productId,
          meta_title || `${name} Price in Bangladesh | CORENIX`,
          meta_desc || `Buy ${name} at lowest price from CORENIX Bangladesh. Genuine warranty and multi-branch stock.`,
          focus_keyword || (name || '').toLowerCase(),
          absoluteUrl(`/${slug}`),
          meta_title || `${name} | CORENIX`,
          meta_desc || `Official ${name} available in Bangladesh.`,
        ]
      );
    }

    // 5. Update Inventory per Branch
    if (inventory && Array.isArray(inventory)) {
      for (const inv of inventory) {
        if (!inv.branch_id) continue;
        const qty = parseInt(inv.quantity, 10) || 0;
        const existingInv = await queryOne<any>(
          `SELECT id FROM inventory WHERE product_id = ? AND branch_id = ? LIMIT 1`,
          [productId, inv.branch_id]
        );

        if (existingInv) {
          await query(
            `UPDATE inventory SET quantity = ?, shelf_location = ? WHERE id = ?`,
            [qty, inv.shelf_location || `SHELF-${inv.branch_id}-01`, existingInv.id]
          );
        } else {
          await query(
            `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level, shelf_location)
             VALUES (?, ?, ?, 0, 2, ?)`,
            [productId, inv.branch_id, qty, inv.shelf_location || `SHELF-${inv.branch_id}-01`]
          );
        }
      }
    }

    // 6. Update Specifications if provided (shared identity/dedupe
    // rules: template key wins, no duplicate attributes or rows)
    if (specs && Array.isArray(specs)) {
      await query(`DELETE FROM product_specifications WHERE product_id = ?`, [productId]);
      await saveProductSpecs(productId, specs);
    }

    // 7. Re-allocate media after category/brand/image changes. This
    // also repairs images uploaded before allocation context existed.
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
      action: 'Edit Product',
      recordId: productId,
      newData: { name, sku, slug, selling_price, status },
    });

    // A live (published) product owns its URL again — drop any redirect an
    // earlier delete/archive left behind for this slug.
    if (slug && (!status || status === 'published')) {
      await removeRedirectForSlug(slug);
    }

    revalidatePath('/', 'page');
    revalidateStorefront([existingProduct?.slug, slug]);
    return NextResponse.json({ success: true, message: 'Product updated successfully', mediaAllocation, mediaAllocationWarning });
  } catch (error: any) {
    console.error('Update product error:', error);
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

export async function DELETE(req: NextRequest, { params }: RouteContext) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }

    const permanent = req.nextUrl.searchParams.get('permanent') === '1';
    const redirectToRaw = req.nextUrl.searchParams.get('redirect_to');

    // The product's current slug is needed both for redirect validation and
    // as the redirect source once the product is gone.
    const current = await queryOne<any>(`SELECT id, slug, name, sku FROM products WHERE id = ?`, [productId]);
    if (!current) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    const redirectTo =
      redirectToRaw && isValidRedirectTarget(redirectToRaw, current.slug) ? redirectToRaw.trim() : null;

    if (permanent) {
      // Permanent deletion is Super Admin only. Any other staff member's
      // request is filed into the approvals system instead of deleting.
      const currentUser = await getCurrentUser();
      if (!currentUser) {
        return NextResponse.json(
          { error: 'You must be signed in as staff to delete a product permanently.' },
          { status: 401 }
        );
      }
      if ((currentUser as any).role_slug !== 'super-admin') {
        const requestId = await createProductDeleteRequest(current, redirectTo, currentUser.id);
        return NextResponse.json(
          {
            success: true,
            approvalRequired: true,
            requestId,
            message: 'Permanent deletion needs Super Admin approval. A delete request has been sent.',
          },
          { status: 202 }
        );
      }

      // Hard delete. Child rows (images, specifications, descriptions, SEO,
      // inventory, serials, landing placements, relations) are removed by
      // ON DELETE CASCADE. Rows that must be preserved for business history
      // (order_items, purchase_order_items, rma_cases, stock_transfer_items)
      // use NO ACTION, so the delete fails with a foreign-key error when the
      // product has order/purchase history — in that case archive instead.
      const existing = await queryOne<any>(`SELECT id FROM products WHERE id = ?`, [productId]);
      if (!existing) {
        return NextResponse.json({ error: 'Product not found' }, { status: 404 });
      }
      try {
        await query(`DELETE FROM products WHERE id = ?`, [productId]);
      } catch (error: any) {
        const msg = String(error?.message || '');
        if (error?.code === '23503' || msg.includes('violates foreign key constraint')) {
          return NextResponse.json(
            {
              error:
                'This product has order, purchase, RMA or transfer history and cannot be deleted permanently. Archive it instead to hide it from the store.',
              code: 'HAS_HISTORY',
            },
            { status: 409 }
          );
        }
        throw error;
      }

      await logAudit({
        module: 'Catalogue',
        action: 'Delete Product (Permanent)',
        recordId: productId,
      });

      if (redirectTo) {
        await createRedirect(current.slug, redirectTo);
      }

      await logDeletedProduct({
        productId,
        name: current.name,
        sku: current.sku,
        slug: current.slug,
        redirectTarget: redirectTo,
      });

      revalidatePath('/', 'page');
      revalidateStorefront([current.slug]);
      return NextResponse.json({
        success: true,
        message: 'Product deleted permanently',
        redirectCreated: Boolean(redirectTo),
      });
    }

    // Default: archive (soft delete) so foreign key integrity with orders is maintained
    await query(`UPDATE products SET status = 'archived', updated_at = NOW() WHERE id = ?`, [productId]);

    await logAudit({
      module: 'Catalogue',
      action: 'Archive Product',
      recordId: productId,
    });

    if (redirectTo) {
      await createRedirect(current.slug, redirectTo);
    }

    revalidatePath('/', 'page');
    revalidateStorefront([current.slug]);
    return NextResponse.json({
      success: true,
      message: 'Product archived successfully',
      redirectCreated: Boolean(redirectTo),
    });
  } catch (error: any) {
    console.error('Delete product error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }

    const body = await req.json();
    const allowedFields = ['is_featured', 'is_hot', 'is_new', 'is_sale', 'is_pc_builder', 'status', 'stock_status', 'sync_with_inventory', 'custom_stock_qty', 'selling_price', 'discount_price'];
    const updates: string[] = [];
    const values: any[] = [];

    for (const field of allowedFields) {
      if (field in body) {
        updates.push(`\`${field}\` = ?`);
        const val = body[field];
        if (field === 'custom_stock_qty') {
          // Custom website stock number: blank/null clears it (status
          // only); otherwise a whole number >= 0.
          const parsed = parseCustomStockQty(val);
          if (parsed === undefined) {
            return NextResponse.json(
              { error: 'Custom website stock number must be a whole number of 0 or more, or blank.' },
              { status: 400 }
            );
          }
          values.push(parsed);
          continue;
        }
        // sync_with_inventory is a real BOOLEAN column; the legacy
        // smallint flags take 1/0.
        values.push(field === 'sync_with_inventory' ? isInventorySynced(val) : typeof val === 'boolean' ? (val ? 1 : 0) : val);
      }
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: 'No valid fields provided for update' }, { status: 400 });
    }

    if ('sync_with_inventory' in body || 'custom_stock_qty' in body) await ensureInventorySyncColumn();
    updates.push('`updated_at` = NOW()');
    values.push(productId);

    await query(`UPDATE products SET ${updates.join(', ')} WHERE id = ?`, values);

    // Re-publishing a product gives it ownership of its URL again.
    if (body.status === 'published') {
      const row = await queryOne<any>(`SELECT slug FROM products WHERE id = ?`, [productId]);
      if (row?.slug) await removeRedirectForSlug(row.slug);
    }

    // Audit log
    await logAudit({
      module: 'Catalogue',
      action: 'Quick Toggle Product Status',
      recordId: productId,
      newData: body,
    });

    revalidatePath('/', 'page');
    const patchedRow = await queryOne<any>(`SELECT slug FROM products WHERE id = ?`, [productId]);
    revalidateStorefront([patchedRow?.slug]);
    return NextResponse.json({ success: true, message: 'Product updated successfully' });
  } catch (error: any) {
    console.error('Patch product error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
