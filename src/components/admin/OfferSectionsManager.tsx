'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { adminAlert } from '@/lib/admin-events';
import { effectivePrice } from '@/lib/pricing';
import { parseOfferTime } from '@/lib/offer-time';
import { ArrowLeft, BadgePercent, CalendarDays, ExternalLink, Eye, EyeOff, GripVertical, Image as ImageIcon, MapPin, Package, Pencil, Plus, Save, Search, Trash2 } from 'lucide-react';
import { MediaPicker } from '@/components/admin/lazy-admin';
import { useProductSearch } from '@/components/admin/useProductSearch';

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

type OfferStatus = 'live' | 'upcoming' | 'ended' | 'hidden';

function offerStatus(section: OfferSection): OfferStatus {
  if (Number(section.is_active) !== 1) return 'hidden';
  const now = Date.now();
  if ((parseOfferTime(section.starts_at) ?? 0) > now) return 'upcoming';
  const end = parseOfferTime(section.ends_at); if (end !== null && end <= now) return 'ended';
  return 'live';
}

const STATUS_BADGE: Record<OfferStatus, { label: string; background: string; color: string }> = {
  live: { label: 'Live', background: 'var(--pa-success-soft)', color: 'var(--pa-success)' },
  upcoming: { label: 'Upcoming', background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' },
  ended: { label: 'Ended', background: 'var(--pa-danger-soft)', color: 'var(--pa-danger)' },
  hidden: { label: 'Hidden', background: 'var(--pa-bg)', color: 'var(--pa-text-muted)' },
};

function formatDate(value: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value.slice(0, 10)
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function dateRange(section: OfferSection): string {
  if (section.starts_at && section.ends_at)
    return `${formatDate(section.starts_at)} – ${formatDate(section.ends_at)}`;
  if (section.starts_at) return `From ${formatDate(section.starts_at)}`;
  if (section.ends_at) return `Until ${formatDate(section.ends_at)}`;
  return 'Always on';
}

function sectionSlug(section: OfferSection): string {
  if (section.slug) return section.slug;
  return (
    section.title.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') ||
    'offer'
  );
}

export default function OfferSectionsManager() {
  const [sections, setSections] = useState<OfferSection[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [view, setView] = useState<'list' | 'setup'>('list');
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
  const [newTitle, setNewTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [draggedProductId, setDraggedProductId] = useState<number | null>(null);
  const {
    products: filteredProducts,
    knownById: productById,
    search,
    setSearch,
    searching,
    searchError,
    seedKnown,
    pageSize,
  } = useProductSearch();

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
      seedKnown(target.products);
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
  }, [activeId, seedKnown]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sectionsRes = await fetch('/api/admin/offer-sections', { cache: 'no-store' });
      const sectionsData = await sectionsRes.json();
      if (!sectionsRes.ok || !sectionsData.success) {
        throw new Error(sectionsData.error || 'Unable to load offer sections.');
      }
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
    seedKnown(section.products);
    setMessage('');
    setView('setup');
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
      setView('setup');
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

  const deleteSectionById = async (id: number, name: string) => {
    if (!window.confirm(`Delete the "${name}" offer section? Products themselves are not deleted.`)) return;
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch(`/api/admin/offer-sections?id=${id}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Unable to delete section.');
      applySections(data.sections || [], null);
      setView('list');
      adminAlert({ type: 'success', title: 'Offer section deleted', message: '' });
    } catch (error: any) {
      setMessage(error.message || 'Unable to delete section.');
    } finally {
      setSaving(false);
    }
  };

  const deleteSection = () => {
    if (activeId === null) return;
    deleteSectionById(activeId, title);
  };

  const toggleVisible = async (section: OfferSection) => {
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/offer-sections', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          id: section.id,
          title: section.title,
          slug: section.slug || '',
          subtitle: section.subtitle || '',
          is_active: Number(section.is_active) === 1 ? 0 : 1,
          order_index: section.order_index ?? 0,
          starts_at: section.starts_at || null,
          ends_at: section.ends_at || null,
          image_url: section.image_url || null,
          cover_image_url: section.cover_image_url || null,
          outlet: section.outlet || null,
          productIds: section.products.map((p) => Number(p.product_id)),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Unable to update visibility.');
      applySections(data.sections || [], activeId);
    } catch (error: any) {
      setMessage(error.message || 'Unable to update visibility.');
    } finally {
      setSaving(false);
    }
  };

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
      <header className="flex flex-wrap items-end justify-between gap-4 border-b pb-5" style={{ borderColor: 'var(--pa-border)' }}>
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--pa-primary)' }}>
            <BadgePercent className="w-4 h-4" />
            Offer page merchandising
          </div>
          <h1 className="mt-2 text-3xl font-bold" style={{ color: 'var(--pa-text)' }}>
            {view === 'list' ? 'Your offers' : title || 'Offer setup'}
          </h1>
          <p className="mt-2 max-w-2xl text-sm" style={{ color: 'var(--pa-text-muted)' }}>
            {view === 'list'
              ? 'All your offer campaigns in one place. Click an offer to set it up — schedule, images and products.'
              : 'Set up this campaign: basics, schedule, images and products. Save when done.'}
          </p>
        </div>
        {view === 'list' && (
          <div className="flex items-center gap-2">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createSection()}
              placeholder="New offer title, e.g. Eid Offer"
              className="paces-input w-56"
              aria-label="New offer title"
            />
            <button
              type="button"
              onClick={createSection}
              disabled={saving || !newTitle.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
              style={{ background: 'var(--pa-primary)', borderRadius: 'var(--pa-radius-control)' }}
            >
              <Plus className="h-4 w-4" /> New Offer
            </button>
          </div>
        )}
      </header>

      {view === 'setup' && (
        <button
          type="button"
          onClick={() => setView('list')}
          className="inline-flex items-center gap-1.5 text-sm font-bold hover:underline"
          style={{ color: 'var(--pa-primary)' }}
        >
          <ArrowLeft className="h-4 w-4" /> All offers
        </button>
      )}

      {view === 'list' && (
        loading ? (
          <p className="text-sm" style={{ color: 'var(--pa-text-muted)' }}>Loading offers…</p>
        ) : sections.length === 0 ? (
          <div className="paces-card flex flex-col items-center gap-2 px-6 py-14 text-center">
            <BadgePercent className="h-10 w-10" style={{ color: 'var(--pa-text-muted)' }} />
            <p className="text-base font-bold" style={{ color: 'var(--pa-text)' }}>No offers yet</p>
            <p className="max-w-sm text-sm" style={{ color: 'var(--pa-text-muted)' }}>
              Type a title above and click <strong>New Offer</strong> to create your first campaign,
              then set up its schedule, images and products.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {sections.map((section) => {
              const status = offerStatus(section);
              const badge = STATUS_BADGE[status];
              const slug = sectionSlug(section);
              return (
                <article key={section.id} className="paces-card flex flex-col overflow-hidden">
                  <button
                    type="button"
                    onClick={() => selectSection(section)}
                    className="relative block aspect-[4/3] w-full overflow-hidden text-left"
                    aria-label={`Set up ${section.title}`}
                  >
                    {section.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={section.image_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <span
                        className="flex h-full w-full flex-col items-center justify-center gap-1.5"
                        style={{ background: 'var(--pa-bg)', color: 'var(--pa-text-muted)' }}
                      >
                        <ImageIcon className="h-8 w-8" />
                        <span className="text-[11px] font-semibold">No poster image</span>
                      </span>
                    )}
                    <span
                      className="paces-badge absolute left-3 top-3"
                      style={{ background: badge.background, color: badge.color }}
                    >
                      {badge.label}
                    </span>
                  </button>
                  <div className="flex flex-1 flex-col gap-2 p-4">
                    <div>
                      <h2 className="truncate text-base font-bold" style={{ color: 'var(--pa-text)' }}>
                        {section.title}
                      </h2>
                      {section.subtitle && (
                        <p className="truncate text-[13px]" style={{ color: 'var(--pa-text-muted)' }}>
                          {section.subtitle}
                        </p>
                      )}
                    </div>
                    <ul className="space-y-1 text-[13px]" style={{ color: 'var(--pa-text-muted)' }}>
                      <li className="flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0" /> {dateRange(section)}
                      </li>
                      <li className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0" /> {section.outlet || 'All Outlet'}
                      </li>
                      <li className="flex items-center gap-1.5">
                        <Package className="h-3.5 w-3.5 shrink-0" />
                        {section.products.length} product{section.products.length === 1 ? '' : 's'}
                      </li>
                    </ul>
                    <a
                      href={`/offer/${slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 truncate text-[13px] font-semibold hover:underline"
                      style={{ color: 'var(--pa-primary)' }}
                    >
                      /offer/{slug} <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                    <div
                      className="mt-auto flex items-center gap-1.5 border-t pt-3"
                      style={{ borderColor: 'var(--pa-border)' }}
                    >
                      <button
                        type="button"
                        onClick={() => selectSection(section)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white"
                        style={{ background: 'var(--pa-primary)', borderRadius: 'var(--pa-radius-control)' }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Setup
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleVisible(section)}
                        disabled={saving}
                        title={Number(section.is_active) === 1 ? 'Hide from Offer page' : 'Show on Offer page'}
                        aria-label={Number(section.is_active) === 1 ? `Hide ${section.title}` : `Show ${section.title}`}
                        className="inline-flex items-center justify-center border px-2.5 py-2 disabled:opacity-50"
                        style={{ borderColor: 'var(--pa-border)', borderRadius: 'var(--pa-radius-control)', color: 'var(--pa-text-muted)' }}
                      >
                        {Number(section.is_active) === 1 ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSectionById(section.id, section.title)}
                        disabled={saving}
                        title="Delete offer"
                        aria-label={`Delete ${section.title}`}
                        className="inline-flex items-center justify-center border px-2.5 py-2 disabled:opacity-50"
                        style={{ borderColor: 'var(--pa-border)', borderRadius: 'var(--pa-radius-control)', color: 'var(--pa-danger)' }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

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

      {view === 'setup' && activeId !== null && (
        <>
          <section className="space-y-6 border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
            {/* 1 — Campaign basics */}
            <div>
              <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-bold text-white">1</span>
                Campaign basics
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Section title</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">URL slug</span>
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
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Subtitle (optional)</span>
                  <input
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="e.g. Up to 30% off, this week only"
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Outlet (optional)</span>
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
              <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-bold text-white">2</span>
                Schedule &amp; countdown
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Campaign starts (optional)</span>
                  <input
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => setStartsAt(e.target.value)}
                    className="mt-1 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white outline-none focus:border-sky-500"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400">Before this time a “Starts in” countdown shows. Empty = starts immediately.</span>
                </label>
                <label className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Campaign ends (optional)</span>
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
              <h2 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-700 text-[11px] font-bold text-white">3</span>
                Images
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="block">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Campaign poster image</span>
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
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">Inside cover image</span>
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
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700 dark:text-slate-200">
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
            {searchError ? (
              <p className="border-l-2 border-red-500 px-3 py-2 text-sm text-red-600 dark:text-red-400">
                Could not load products: {searchError}
              </p>
            ) : searching && filteredProducts.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">Searching products…</p>
            ) : !searching && filteredProducts.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">
                {search.trim() ? `No products match “${search.trim()}”.` : 'No products found.'}
              </p>
            ) : null}
            {searching && filteredProducts.length > 0 && (
              <p className="mb-2 text-[11px] text-slate-400">Searching…</p>
            )}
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
            {filteredProducts.length === pageSize && (
              <p className="mt-2 text-[11px] text-slate-400">Showing first {pageSize} matches — refine your search.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
