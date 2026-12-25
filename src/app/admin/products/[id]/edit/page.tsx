'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Trash2, Check, X, Loader2, Archive, Search } from 'lucide-react';
import { adminAlert } from '@/lib/admin-events';
import ProductForm, { ProductFormInitial } from '@/components/admin/ProductForm';
import { useProductSearch } from '@/components/admin/useProductSearch';
import {
  getCategorySpecTemplate,
  MOTHERBOARD_SPEC_TEMPLATE,
  PROCESSOR_SPEC_TEMPLATE,
  GPU_SPEC_TEMPLATE,
  RAM_SPEC_TEMPLATE,
  SSD_SPEC_TEMPLATE,
  PSU_SPEC_TEMPLATE,
  CASING_SPEC_TEMPLATE,
  COOLER_SPEC_TEMPLATE,
  MONITOR_SPEC_TEMPLATE,
  LAPTOP_SPEC_TEMPLATE,
} from '@/lib/official-spec-templates';

const normalizeSpecKey = (value: unknown) =>
  String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

const ALL_TEMPLATES = [
  MOTHERBOARD_SPEC_TEMPLATE,
  PROCESSOR_SPEC_TEMPLATE,
  GPU_SPEC_TEMPLATE,
  RAM_SPEC_TEMPLATE,
  SSD_SPEC_TEMPLATE,
  PSU_SPEC_TEMPLATE,
  CASING_SPEC_TEMPLATE,
  COOLER_SPEC_TEMPLATE,
  MONITOR_SPEC_TEMPLATE,
  LAPTOP_SPEC_TEMPLATE,
];

export default function EditProductPage() {
  const params = useParams();
  const router = useRouter();
  const productId = Number(params?.id);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [initial, setInitial] = useState<ProductFormInitial | null>(null);
  const [productInfo, setProductInfo] = useState<{ name: string; sku: string; category_id: number }>({
    name: '',
    sku: '',
    category_id: 0,
  });
  const [categories, setCategories] = useState<any[]>([]);
  const [viewStats, setViewStats] = useState<{ total: number; today: number; last7d: number; last30d: number } | null>(null);

  useEffect(() => {
    if (!productId) return;
    fetch(`/api/admin/product-views/${productId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.stats) setViewStats(d.stats); })
      .catch(() => {});
  }, [productId]);

  // Delete modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [redirectChoice, setRedirectChoice] = useState<'none' | 'home' | 'category' | 'product'>('none');
  const [redirectProductSlug, setRedirectProductSlug] = useState('');
  const [redirectProductName, setRedirectProductName] = useState('');
  // Redirect target search runs on the server (30 rows as you type,
  // perf round 3) instead of downloading the whole catalogue
  // (/api/products?limit=5000) when the delete modal first opened.
  // Public variant = published only, as the old options list was.
  const redirectPicker = useProductSearch({ pageSize: 30, requireTerm: true });
  const redirectSearch = redirectPicker.search;
  const setRedirectSearch = redirectPicker.setSearch;
  const [isDeleting, setIsDeleting] = useState(false);

  const selectedCategory = categories.find(c => Number(c.id) === Number(productInfo.category_id));

  useEffect(() => {
    async function loadData() {
      try {
        setIsLoading(true);
        const [prodRes, catsRes] = await Promise.all([
          fetch(`/api/products/${productId}`),
          fetch('/api/categories'),
        ]);
        if (!prodRes.ok) throw new Error('Product not found');
        const data = await prodRes.json();
        const p = data.product;
        if (catsRes.ok) {
          const cData = await catsRes.json();
          if (cData.categories) setCategories(cData.categories);
        }
        setProductInfo({ name: p.name || '', sku: p.sku || '', category_id: p.category_id || 0 });

        const invByBranch = new Map<number, any>(
          (p.inventory || []).map((inv: any) => [Number(inv.branch_id), inv])
        );
        const qty = (b: number) => invByBranch.get(b)?.quantity ?? '';
        const inventoryShelf: Record<number, string> = {};
        (p.inventory || []).forEach((inv: any) => {
          if (inv.shelf_location) inventoryShelf[Number(inv.branch_id)] = inv.shelf_location;
        });

        // Full product_images rows (primary included) so ProductForm can
        // reload each image's alt_text and order_index, not just its URL;
        // it filters the primary row into the primary slot/alt itself.
        // Deduped by URL and normalized to a single primary (the first
        // flagged row, else the first row) so legacy duplicate or
        // multiple-primary rows don't drop gallery images on reload.
        const imageRows = (p.images || []).filter(
          (image: any) => typeof image?.image_url === 'string' && image.image_url.trim()
        );
        const primaryRow = imageRows.find((image: any) => image.is_primary) || imageRows[0];
        const primaryImage = primaryRow?.image_url || '';
        const additionalImageByUrl = new Map<string, any>();
        imageRows.forEach((image: any, index: number) => {
          const orderIndex = image.order_index == null ? NaN : Number(image.order_index);
          const row = {
            image_url: image.image_url,
            alt_text: image.alt_text || '',
            is_primary: image === primaryRow ? 1 : 0,
            order_index: Number.isFinite(orderIndex) ? orderIndex : index,
          };
          const existing = additionalImageByUrl.get(image.image_url);
          if (!existing) {
            additionalImageByUrl.set(image.image_url, row);
          } else if (image === primaryRow) {
            additionalImageByUrl.set(image.image_url, {
              ...row,
              alt_text: row.alt_text || existing.alt_text,
            });
          } else if (!existing.alt_text && row.alt_text) {
            existing.alt_text = row.alt_text;
          }
        });
        const additionalImages = [...additionalImageByUrl.values()];

        let features: string[] = [];
        if (p.description?.key_features_json) {
          try {
            const parsed = JSON.parse(p.description.key_features_json);
            if (Array.isArray(parsed)) features = parsed.map((f: any) => String(f));
          } catch {}
        }

        // Seed specifications: rows matching any known template field go
        // into the template values (by field key); the rest stay as custom
        // rows with their attribute id preserved.
        const fieldByNormKey = new Map<string, string>();
        const templates = [
          ...ALL_TEMPLATES,
          getCategorySpecTemplate(p.category_id, p.category_slug, p.category_name),
        ];
        templates.forEach(t => {
          if (!t) return;
          t.sections.flatMap(sec => sec.fields).forEach(f => {
            if (!fieldByNormKey.has(normalizeSpecKey(f.key))) fieldByNormKey.set(normalizeSpecKey(f.key), f.key);
            if (!fieldByNormKey.has(normalizeSpecKey(f.label))) fieldByNormKey.set(normalizeSpecKey(f.label), f.key);
          });
        });
        const specs: Record<string, string> = {};
        const customSpecs: ProductFormInitial['customSpecs'] = [];
        (p.specs || []).forEach((spec: any, idx: number) => {
          const candidates = [spec.attr_code, spec.custom_label, spec.attr_name]
            .map(normalizeSpecKey)
            .filter(Boolean);
          const fieldKey = candidates.map(c => fieldByNormKey.get(c)).find(Boolean);
          if (fieldKey && specs[fieldKey] === undefined) {
            specs[fieldKey] = spec.attribute_value || '';
          } else {
            customSpecs.push({
              id: `seed_${spec.id ?? idx}`,
              label: spec.custom_label || spec.attr_name || 'Spec',
              value: spec.attribute_value || '',
              attribute_id: spec.attribute_id || undefined,
            });
          }
        });

        setInitial({
          formData: {
            name: p.name || '',
            slug: p.slug || '',
            sku: p.sku || '',
            barcode: p.barcode || '',
            model: p.model || '',
            mpn: p.mpn || '',
            category_id: p.category_id || 0,
            brand_id: p.brand_id || 0,
            warranty_period: p.warranty_period || '',
            status: p.status || 'published',
            stock_status: p.stock_status || 'In Stock',
            sync_with_inventory: p.sync_with_inventory === true || p.sync_with_inventory === 1 || p.sync_with_inventory === 't',
            custom_stock_qty: p.custom_stock_qty ?? '',
            is_featured: Boolean(p.is_featured),
            is_hot: Boolean(p.is_hot),
            is_new: Boolean(p.is_new),
            purchase_cost: p.purchase_cost ?? '',
            selling_price: p.selling_price ?? '',
            discount_price: p.discount_price ?? '',
            // Sellable reserved units (RMA hub excluded) so the synced
            // auto status in the form matches the website exactly:
            // available = branch quantities - reserved.
            inventory_reserved_qty: (p.inventory || [])
              .filter((inv: any) => Number(inv.branch_id) !== 4)
              .reduce((sum: number, inv: any) => sum + (Number(inv.reserved_qty) || 0), 0),
            wh_stock: qty(1),
            shop1_stock: qty(2),
            shop2_stock: qty(3),
            rma_stock: qty(4),
            primary_image: primaryImage,
            primary_image_alt: primaryRow?.alt_text || '',
            spec_vram: '',
            spec_bus: '',
            spec_clock: '',
            spec_power: '',
            overview: p.description?.overview || '',
            what_in_box: p.description?.what_in_box || '',
            warranty_info: p.description?.warranty_info || '',
            meta_title: p.seo?.meta_title || '',
            meta_desc: p.seo?.meta_desc || '',
            focus_keyword: p.seo?.focus_keyword || '',
            is_pc_builder: Boolean(p.is_pc_builder),
            pc_builder_component: p.pc_builder_component || 'cpu',
          },
          features,
          additionalImages,
          specs,
          customSpecs,
          inventoryShelf,
        });
      } catch (err: any) {
        setLoadError(err.message || 'Failed to load product details');
      } finally {
        setIsLoading(false);
      }
    }

    if (productId) loadData();
  }, [productId]);

  const deleteRedirectTarget = (): string => {
    if (redirectChoice === 'home') return '/';
    if (redirectChoice === 'category' && selectedCategory?.slug) return `/${selectedCategory.slug}`;
    if (redirectChoice === 'product' && redirectProductSlug) return `/${redirectProductSlug}`;
    return '';
  };

  const handleArchiveProduct = async () => {
    setIsDeleting(true);
    try {
      const target = deleteRedirectTarget();
      const res = await fetch(
        `/api/products/${productId}${target ? `?redirect_to=${encodeURIComponent(target)}` : ''}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to archive product');
      setShowDeleteModal(false);
      adminAlert({
        type: 'success',
        title: data.redirectCreated
          ? 'Product archived. Its old URL now redirects to the page you chose.'
          : 'Product archived. It no longer appears in the store.',
      });
      setTimeout(() => {
        router.push('/admin/products');
      }, 1200);
    } catch (err: any) {
      adminAlert({ type: 'error', title: err.message || 'Error archiving product' });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeletePermanently = async () => {
    setIsDeleting(true);
    try {
      const target = deleteRedirectTarget();
      const res = await fetch(
        `/api/products/${productId}?permanent=1${target ? `&redirect_to=${encodeURIComponent(target)}` : ''}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete product');
      setShowDeleteModal(false);
      if ((data as any).approvalRequired) {
        adminAlert({
          type: 'warning',
          title: 'Delete request sent',
          message: 'Only the Super Admin can delete permanently — the request is waiting under Purchase Approvals.',
        });
        return;
      }
      adminAlert({
        type: 'success',
        title: data.redirectCreated
          ? 'Product deleted permanently. Its old URL now redirects to the page you chose.'
          : 'Product deleted permanently.',
      });
      setTimeout(() => {
        router.push('/admin/products');
      }, 1200);
    } catch (err: any) {
      adminAlert({ type: 'error', title: err.message || 'Error deleting product' });
    } finally {
      setIsDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <Loader2 className="w-10 h-10 text-brand-500 animate-spin" />
        <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">
          Loading Product Specifications &amp; Inventory...
        </p>
      </div>
    );
  }

  if (loadError || !initial) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-3">
        <p className="text-sm font-bold text-rose-500">{loadError || 'Product not found'}</p>
        <button
          type="button"
          onClick={() => router.push('/admin/products')}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
        >
          Back to Products
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-20">
      {/* Delete Product Confirmation Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm px-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete this product?</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  <span className="font-bold text-slate-700 dark:text-slate-200">{productInfo.name || 'This product'}</span>
                  {productInfo.sku ? <span className="font-mono"> ({productInfo.sku})</span> : null}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900/60 px-4 py-3">
              <p className="text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                <span className="font-bold">Permanent delete</span> removes the product with all its images,
                specifications, SEO data, stock and serial records. This cannot be undone. Products with order
                or purchase history cannot be permanently deleted — archive those instead.
              </p>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              <span className="font-bold text-slate-700 dark:text-slate-200">Archive</span> hides the product from
              the store and catalogue while keeping its full history. Use this if the product was ever sold.
            </p>

            <div className="rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                Redirect this product&apos;s old URL (optional)
              </label>
              <select
                value={redirectChoice}
                onChange={(e) => setRedirectChoice(e.target.value as 'none' | 'home' | 'category' | 'product')}
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
              >
                <option value="none">No redirect — show 404 page</option>
                <option value="home">Redirect to Homepage</option>
                {selectedCategory?.slug && (
                  <option value="category">Redirect to its category ({selectedCategory.name})</option>
                )}
                <option value="product">Redirect to another product…</option>
              </select>
              {redirectChoice === 'product' && (
                <div className="space-y-2">
                  {redirectProductSlug ? (
                    <div className="flex items-center gap-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2">
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="flex-1 min-w-0 truncate text-xs font-bold text-emerald-800 dark:text-emerald-200">
                        {redirectProductName || redirectProductSlug}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRedirectProductSlug('');
                          setRedirectProductName('');
                          setRedirectSearch('');
                        }}
                        className="shrink-0 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 underline cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={redirectSearch}
                          onChange={(e) => setRedirectSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const first = redirectPicker.products.find(
                                p => Number(p.id) !== Number(productId) && p.slug
                              );
                              if (first?.slug) {
                                setRedirectProductSlug(first.slug);
                                setRedirectProductName(first.name);
                              }
                            }
                          }}
                          placeholder="Search product by name — type & press Enter to jump"
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                        />
                      </div>
                      {redirectSearch.trim() && (
                        <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                          {redirectPicker.products
                            .filter(p => Number(p.id) !== Number(productId) && p.slug)
                            .slice(0, 30)
                            .map(p => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setRedirectProductSlug(p.slug || '');
                                  setRedirectProductName(p.name);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-brand-50 dark:hover:bg-brand-950/40 transition-colors cursor-pointer"
                              >
                                <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                                  {p.name}
                                </span>
                                <span className="block truncate text-[10px] font-mono text-slate-400">
                                  /{p.slug}
                                </span>
                              </button>
                            ))}
                          {redirectPicker.searching ? (
                            <p className="px-3 py-2.5 text-xs text-slate-500">Searching…</p>
                          ) : redirectPicker.products.filter(
                              p => Number(p.id) !== Number(productId) && p.slug
                            ).length === 0 ? (
                            <p className="px-3 py-2.5 text-xs text-slate-500">No product matches “{redirectSearch}”.</p>
                          ) : null}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Visitors and search engines opening the old URL will be sent to the chosen page instead of a 404.
                Redirects can be viewed and removed from the URL Redirects button on the Products page.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={isDeleting}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleArchiveProduct}
                disabled={isDeleting}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Archive Only
              </button>
              <button
                type="button"
                onClick={handleDeletePermanently}
                disabled={isDeleting}
                className="flex-1 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Working...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Permanently</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {viewStats && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-900 px-4 py-3 text-[13px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-6 gap-y-1">
          <span><strong className="text-slate-900 dark:text-white">{viewStats.total.toLocaleString()}</strong> total views</span>
          <span><strong className="text-slate-900 dark:text-white">{viewStats.today.toLocaleString()}</strong> today</span>
          <span><strong className="text-slate-900 dark:text-white">{viewStats.last7d.toLocaleString()}</strong> last 7 days</span>
          <span><strong className="text-slate-900 dark:text-white">{viewStats.last30d.toLocaleString()}</strong> last 30 days</span>
          <span className="text-slate-400">Customer visits only, staff views excluded.</span>
        </div>
      )}
      <ProductForm
        mode="edit"
        productId={productId}
        initial={initial}
        onDeleteClick={() => setShowDeleteModal(true)}
      />
    </div>
  );
}
