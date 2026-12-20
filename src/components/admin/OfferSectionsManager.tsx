'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { adminAlert } from '@/lib/admin-events';
import { effectivePrice } from '@/lib/pricing';
import { BadgePercent, GripVertical, Plus, Save, Search, Trash2 } from 'lucide-react';
import MediaPicker from '@/components/admin/MediaPicker';

interface Product {
  id: number;
  name: string;
  sku: string;
  primary_image?: string;
  brand_name?: string;
  selling_price?: number;
  discount_price?: number | null;
}

interface SectionProduct {
  product_id: number;
  name: string;
  sku: string;
  primary_image?: string;
}

interface OfferSection {
  id: number;
  title: string;
  slug: string | null;
  subtitle: string | null;
  order_index: number;
  is_active: number;
  starts_at: string | null;
  ends_at: string | null;
  image_url: string | null;
  cover_image_url: string | null;
  outlet: string | null;
  products: SectionProduct[];
}

export default function OfferSectionsManager() {
  const [products, setProducts] = useState<Product[]>([]);
  const [sections, setSections] = useState<OfferSection[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [pickerTarget, setPickerTarget] = useState<'poster' | 'cover'>('poster');
  const [outlet, setOutlet] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [draggedProductId, setDraggedProductId] = useState<number | null>(null);

  const applySections = useCallback((next: OfferSection[], keepId?: number | null) => {
    setSections(next);
    const target =
      next.find((section) => section.id === (keepId ?? activeId)) || next[0] || null;
    if (target) {
      setActiveId(target.id);
      setTitle(target.title);
      setSlug(target.slug || '');
      setSubtitle(target.subtitle || '');
      setIsActive(Number(target.is_active) === 1);
      setStartsAt(target.starts_at ? target.starts_at.slice(0, 16) : '');
      setEndsAt(target.ends_at ? target.ends_at.slice(0, 16) : '');
      setImageUrl(target.image_url || '');
      setCoverImageUrl(target.cover_image_url || '');
      setOutlet(target.outlet || '');
      setSelected(target.products.map((p) => Number(p.product_id)));
    } else {
      setActiveId(null);
      setTitle('');
      setSlug('');
      setSubtitle('');
      setIsActive(true);
      setStartsAt('');
      setEndsAt('');
      setImageUrl('');
      setCoverImageUrl('');
      setOutlet('');
      setSelected([]);
    }
  }, [activeId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [productsRes, sectionsRes] = await Promise.all([
        fetch('/api/products?limit=5000', { cache: 'no-store' }),
        fetch('/api/admin/offer-sections', { cache: 'no-store' }),
      ]);
      const productsData = await productsRes.json();
      const sectionsData = await sectionsRes.json();
      if (!productsRes.ok) throw new Error(productsData.error || 'Unable to load products.');
      if (!sectionsRes.ok || !sectionsData.success) {
        throw new Error(sectionsData.error || 'Unable to load offer sections.');
      }
      setProducts(productsData.products || []);
      applySections(sectionsData.sections || [], null);
    } catch (error: any) {
      setMessage(error.message || 'Unable to load offer sections.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  const selectSection = (section: OfferSection) => {
    setActiveId(section.id);
    setTitle(section.title);
    setSlug(section.slug || '');
    setSubtitle(section.subtitle || '');
    setIsActive(Number(section.is_active) === 1);
    setStartsAt(section.starts_at ? section.starts_at.slice(0, 16) : '');
    setEndsAt(section.ends_at ? section.ends_at.slice(0, 16) : '');
    setImageUrl(section.image_url || '');
    setCoverImageUrl(section.cover_image_url || '');
    setOutlet(section.outlet || '');
    setSelected(section.products.map((p) => Number(p.product_id)));
    setMessage('');
  };

  const createSection = async () => {
    const name = newTitle.trim();
    if (!name) return;
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/offer-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ title: name }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Unable to create section.');
      setNewTitle('');
      applySections(data.sections || [], Number(data.id));
      adminAlert({ type: 'success', title: 'Offer section created', message: 'Now add products to it and save.' });
    } catch (error: any) {
      setMessage(error.message || 'Unable to create section.');
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (activeId === null) return;
    setSaving(true);
    setMessage('');
    try {
      const current = sections.find((section) => section.id === activeId);
      const res = await fetch('/api/admin/offer-sections', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          id: activeId,
          title: title.trim(),
          slug: slug.trim(),
          subtitle: subtitle.trim(),
          is_active: isActive ? 1 : 0,
          order_index: current?.order_index ?? 0,
          starts_at: startsAt || null,
          ends_at: endsAt || null,
          image_url: imageUrl.trim() || null,
          cover_image_url: coverImageUrl.trim() || null,
          outlet: outlet.trim() || null,
          productIds: selected,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Unable to save offer section.');
      applySections(data.sections || [], activeId);
      adminAlert({ type: 'success', title: 'Offer section saved', message: 'The Offer page now uses this section.' });
    } catch (error: any) {
      setMessage(error.message || 'Unable to save offer section.');
    } finally {
      setSaving(false);
    }
  };

  const deleteSection = async () => {
    if (activeId === null) return;
    if (!window.confirm(`Delete the "${title}" offer section? Products themselves are not deleted.`)) return;
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch(`/api/admin/offer-sections?id=${activeId}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Unable to delete section.');
      applySections(data.sections || [], null);
      adminAlert({ type: 'success', title: 'Offer section deleted', message: '' });
    } catch (error: any) {
      setMessage(error.message || 'Unable to delete section.');
    } finally {
      setSaving(false);
    }
  };

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = !term
      ? products
      : products.filter((product) =>
          `${product.name} ${product.sku} ${product.brand_name || ''}`.toLowerCase().includes(term)
        );
    return list.slice(0, 200);
  }, [products, search]);

  const productById = useMemo(() => new Map(products.map((p) => [Number(p.id), p])), [products]);

  const toggleProduct = (id: number) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((productId) => productId !== id) : [...current, id]
    );
  };

  const reorderSelectedProduct = (targetProductId: number) => {
    if (draggedProductId === null || draggedProductId === targetProductId) return;
    const sourceIndex = selected.indexOf(draggedProductId);
    const targetIndex = selected.indexOf(targetProductId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const reordered = [...selected];
    const [dragged] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, dragged);
    setSelected(reordered);
    setDraggedProductId(null);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <header className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-600 dark:text-brand-400">
          <BadgePercent className="w-4 h-4" />
          Offer page merchandising
        </div>
        <h1 className="mt-2 text-3xl font-black text-slate-900 dark:text-white">Your offer sections</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
          Create your own offer sections, add any products you choose, and they appear on the
          storefront Offer page in the order you arrange them.
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              onClick={() => selectSection(section)}
              className={`px-3 py-2 text-xs font-bold border transition-colors focus-visible:ring-2 focus-visible:ring-sky-400 ${
                activeId === section.id
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                  : 'border-slate-300 text-slate-600 hover:border-slate-500 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-500'
              }`}
            >
              {section.title}
              {Number(section.is_active) !== 1
                ? ' (hidden)'
                : section.starts_at && new Date(section.starts_at).getTime() > Date.now()
                  ? ' (upcoming)'
                  : section.ends_at && new Date(section.ends_at).getTime() <= Date.now()
                    ? ' (ended)'
                    : section.ends_at
                      ? ' (live)'
                      : ''}
            </button>
          ))}
          {sections.length === 0 && !loading && (
            <p className="text-sm text-slate-500">No offer sections yet. Create your first one:</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && createSection()}
            placeholder="New section title, e.g. Eid Offer"
            className="border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
          />
          <button
            type="button"
            onClick={createSection}
            disabled={saving || !newTitle.trim()}
            className="inline-flex items-center gap-1.5 bg-orange-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            <Plus className="h-4 w-4" /> Add section
          </button>
        </div>
      </div>

      <MediaPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(url) => {
          if (pickerTarget === 'cover') setCoverImageUrl(url);
          else setImageUrl(url);
          setPickerOpen(false);
        }}
      />

      {message && (
        <p className="border-l-2 border-red-500 px-3 py-2 text-sm text-slate-600 dark:text-slate-300">{message}</p>
      )}

      {activeId !== null && (
        <>
          <section className="space-y-6 border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
            {/* 1 — Campaign basics */}
            <div>
              <h2 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-black text-white">1</span>
                Campaign basics
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Section title</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">URL slug</span>
                  <div className="mt-1 flex items-center border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:border-sky-500">
                    <span className="pl-3 text-sm text-slate-400">/offer/</span>
                    <input
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      placeholder="dealcember"
                      className="w-full bg-transparent px-1 py-2 text-sm text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                  <span className="mt-1 block text-[11px] text-slate-400">Custom link for this campaign. Empty = made from the title.</span>
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Subtitle (optional)</span>
                  <input
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="e.g. Up to 30% off, this week only"
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Outlet (optional)</span>
                  <input
                    value={outlet}
                    onChange={(e) => setOutlet(e.target.value)}
                    placeholder="e.g. All Outlet"
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400">Empty = “All Outlet” on the campaign card.</span>
                </label>
              </div>
            </div>

            {/* 2 — Schedule */}
            <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
              <h2 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-black text-white">2</span>
                Schedule &amp; countdown
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Campaign starts (optional)</span>
                  <input
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400">Before this time a “Starts in” countdown shows. Empty = starts immediately.</span>
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Campaign ends (optional)</span>
                  <input
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400">While live an “Ends in” countdown shows; after this time the section hides itself. Empty = no end.</span>
                </label>
              </div>
            </div>

            {/* 3 — Images */}
            <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
              <h2 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-black text-white">3</span>
                Images
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Campaign poster image</span>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="Image URL for the campaign card"
                      className="w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => { setPickerTarget('poster'); setPickerOpen(true); }}
                      className="shrink-0 border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Choose
                    </button>
                    {imageUrl && (
                      <button
                        type="button"
                        onClick={() => setImageUrl('')}
                        className="shrink-0 border border-red-300 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imageUrl} alt="Campaign poster preview" className="mt-2 h-24 w-auto border border-slate-200 object-cover dark:border-slate-700" />
                  )}
                  <span className="mt-1 block text-[11px] text-slate-400">Card image on the Offer page (4:3). Empty = nothing shown there.</span>
                </div>
                <div className="block">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Inside cover image</span>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={coverImageUrl}
                      onChange={(e) => setCoverImageUrl(e.target.value)}
                      placeholder="Wide cover image URL for the campaign page"
                      className="w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => { setPickerTarget('cover'); setPickerOpen(true); }}
                      className="shrink-0 border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Choose
                    </button>
                    {coverImageUrl && (
                      <button
                        type="button"
                        onClick={() => setCoverImageUrl('')}
                        className="shrink-0 border border-red-300 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {coverImageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={coverImageUrl} alt="Inside cover preview" className="mt-2 h-24 w-auto border border-slate-200 object-cover dark:border-slate-700" />
                  )}
                  <span className="mt-1 block text-[11px] text-slate-400">Wide image on top inside the campaign page (21:9). Empty = nothing shown there.</span>
                </div>
              </div>
            </div>

            {/* Visibility + actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5 dark:border-slate-800">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 accent-sky-700"
                />
                Visible on the Offer page
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={deleteSection}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 border border-red-300 px-3 py-2 text-xs font-bold text-red-600 transition-colors hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  <Trash2 className="h-4 w-4" /> Delete section
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || loading || !title.trim()}
                  className="inline-flex items-center gap-2 bg-sky-700 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-sky-600 active:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Saving…' : 'Save section'}
                </button>
              </div>
            </div>
          </section>


          <section className="border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Products in this section ({selected.length})
              </h2>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="text-xs font-semibold text-slate-500 underline-offset-2 hover:text-red-600 hover:underline focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  Remove all
                </button>
              )}
            </div>
            {selected.length === 0 ? (
              <p className="text-xs text-slate-500">
                No products yet. Search below and click a product to add it to this section.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {selected.map((productId) => {
                  const product = productById.get(productId);
                  return (
                    <div
                      key={productId}
                      draggable
                      onDragStart={() => setDraggedProductId(productId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => reorderSelectedProduct(productId)}
                      className="flex max-w-xs items-center gap-2 border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-slate-400" />
                      <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {product?.name || `Product #${productId}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleProduct(productId)}
                        aria-label="Remove product"
                        className="shrink-0 text-slate-400 hover:text-red-600 focus-visible:ring-2 focus-visible:ring-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-400">Drag to reorder. Selection order is display order.</p>
          </section>

          <section>
            <div className="relative mb-3 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products by name, SKU or brand…"
                className="w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 pl-9 pr-3 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
              />
            </div>
            <div className="grid max-h-[480px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProducts.map((product) => {
                const isSelected = selected.includes(Number(product.id));
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => toggleProduct(Number(product.id))}
                    className={`flex items-center gap-3 border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      isSelected
                        ? 'border-sky-600 bg-sky-50 dark:border-brand-500 dark:bg-brand-500/10'
                        : 'border-slate-200 bg-white hover:border-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600'
                    }`}
                  >
                    {product.primary_image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={product.primary_image} alt="" className="h-10 w-10 shrink-0 object-contain" loading="lazy" />
                    ) : (
                      <span className="h-10 w-10 shrink-0 bg-slate-100 dark:bg-slate-800" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {product.name}
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        {product.sku}
                        {product.selling_price ? ` · ৳${effectivePrice(product.selling_price, product.discount_price).toLocaleString()}` : ''}
                        {isSelected ? ' · added ✓' : ''}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {filteredProducts.length === 200 && (
              <p className="mt-2 text-[11px] text-slate-400">Showing first 200 matches — refine your search.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
