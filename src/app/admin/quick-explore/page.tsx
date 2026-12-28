'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  LayoutGrid,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { MediaPicker } from '@/components/admin/lazy-admin';
import QuickExplore from '@/components/home/QuickExplore';
import { adminAlert } from '@/lib/admin-events';
import {
  DEFAULT_QUICK_EXPLORE_SECTION,
  normalizeQuickExploreCard,
  quickExploreMosaicSlot,
  type QuickExploreCard,
  type QuickExploreMosaicSlot,
  type QuickExploreSectionConfig,
} from '@/lib/quick-explore-shared';

const MOSAIC_SLOT_LABELS: Record<QuickExploreMosaicSlot, string> = {
  'left-top': 'Left top',
  'middle-tall': 'Middle tall',
  'right-top': 'Right top',
  'left-bottom': 'Left bottom',
  'right-bottom': 'Right bottom',
};

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-600 dark:border-slate-700 dark:text-white';
const labelCls = 'mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400';

function blankCard(orderIndex: number): QuickExploreCard {
  return normalizeQuickExploreCard(
    {
      title: 'New category',
      linkUrl: '/products',
      buttonText: 'Explore Now',
      orderIndex,
      isActive: true,
    },
    orderIndex
  );
}

export default function AdminQuickExplorePage() {
  const [section, setSection] = useState<QuickExploreSectionConfig>(DEFAULT_QUICK_EXPLORE_SECTION);
  const [cards, setCards] = useState<QuickExploreCard[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const snapshot = useMemo(() => JSON.stringify({ section, cards }), [section, cards]);
  const dirty = Boolean(savedSnapshot && snapshot !== savedSnapshot);

  const applyData = useCallback((data: any) => {
    const nextSection = data.section || DEFAULT_QUICK_EXPLORE_SECTION;
    const nextCards = Array.isArray(data.cards) ? data.cards : [];
    setSection(nextSection);
    setCards(nextCards);
    setSavedSnapshot(JSON.stringify({ section: nextSection, cards: nextCards }));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/quick-explore', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error([data.error, data.hint].filter(Boolean).join(' ') || 'Could not load Quick Explore.');
      }
      applyData(data);
    } catch (err: any) {
      setError(err.message || 'Could not load Quick Explore.');
    } finally {
      setLoading(false);
    }
  }, [applyData]);

  useEffect(() => {
    load();
  }, [load]);

  const updateSection = <K extends keyof QuickExploreSectionConfig>(
    key: K,
    value: QuickExploreSectionConfig[K]
  ) => setSection((prev) => ({ ...prev, [key]: value }));

  const updateCard = <K extends keyof QuickExploreCard>(
    index: number,
    key: K,
    value: QuickExploreCard[K]
  ) =>
    setCards((prev) =>
      prev.map((card, cardIndex) => (cardIndex === index ? { ...card, [key]: value } : card))
    );

  const moveCard = (from: number, to: number) => {
    if (to < 0 || to >= cards.length || from === to) return;
    setCards((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next.map((card, index) => ({ ...card, orderIndex: index }));
    });
  };

  const save = async (resetDefaults = false) => {
    if (
      resetDefaults &&
      !window.confirm('Restore Quick Explore cards from your current categories? Your card edits will be replaced.')
    ) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/admin/quick-explore', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          resetDefaults
            ? { section, cards, resetDefaults: true }
            : {
                section,
                cards: cards.map((card, index) => ({ ...card, orderIndex: index })),
              }
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error([data.error, data.hint].filter(Boolean).join(' ') || 'Could not save Quick Explore.');
      }
      applyData(data);
      adminAlert({
        type: 'success',
        title: 'Quick Explore saved',
        message: 'The homepage section now uses these cards and layout.',
        duration: 5000,
      });
    } catch (err: any) {
      setError(err.message || 'Could not save Quick Explore.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-slate-500">Loading Quick Explore…</div>;
  }

  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            <LayoutGrid className="h-6 w-6" /> Quick Explore
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500 dark:text-slate-400">
            Homepage category cards replacing the PC Builder banner. Change every card, image, link,
            order, size and layout here — no code change needed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => save(true)}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
          >
            <RotateCcw className="h-4 w-4" /> Restore category defaults
          </button>
          <button
            type="button"
            onClick={() => save(false)}
            disabled={saving || !dirty}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-5 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}{' '}
          <button type="button" onClick={load} className="font-bold underline">
            Retry
          </button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-navy-900">
            <div className="mb-4 flex items-center justify-between gap-4">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Section & layout</h2>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={section.enabled}
                  onChange={(event) => updateSection('enabled', event.target.checked)}
                  className="h-4 w-4 accent-emerald-700"
                />
                Show on homepage
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Heading</label>
                <input
                  className={inputCls}
                  value={section.heading}
                  onChange={(event) => updateSection('heading', event.target.value)}
                  placeholder="Blank hides heading"
                />
              </div>
              <div>
                <label className={labelCls}>Subheading</label>
                <input
                  className={inputCls}
                  value={section.subheading}
                  onChange={(event) => updateSection('subheading', event.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div>
                <label className={labelCls}>Layout</label>
                <select
                  className={inputCls}
                  value={section.layout}
                  onChange={(event) => updateSection('layout', event.target.value as QuickExploreSectionConfig['layout'])}
                >
                  <option value="mosaic">Mosaic (2 + 1 tall + 2)</option>
                  <option value="grid">Regular grid</option>
                  <option value="carousel">Horizontal carousel</option>
                </select>
                {section.layout === 'mosaic' && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Card order sets the exact position: 1 left top, 2 middle tall, 3 right
                    top, 4 left bottom, 5 right bottom. The pattern repeats every five
                    cards. On mobile it becomes a top pair, full-width middle, then a
                    bottom pair.
                  </p>
                )}
              </div>
              <div>
                <label className={labelCls}>Card height</label>
                <select
                  className={inputCls}
                  value={section.cardHeight}
                  onChange={(event) =>
                    updateSection('cardHeight', event.target.value as QuickExploreSectionConfig['cardHeight'])
                  }
                >
                  <option value="compact">Compact</option>
                  <option value="standard">Standard</option>
                  <option value="tall">Tall</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Desktop columns</label>
                <select
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-50`}
                  value={section.columns}
                  disabled={section.layout === 'mosaic'}
                  title={
                    section.layout === 'mosaic'
                      ? 'Mosaic always uses the exact 2 + 1 tall + 2 layout'
                      : undefined
                  }
                  onChange={(event) => updateSection('columns', Number(event.target.value))}
                >
                  {[2, 3, 4, 5].map((value) => (
                    <option key={value} value={value}>
                      {value} columns
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Mobile columns</label>
                <select
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-50`}
                  value={section.mobileColumns}
                  disabled={section.layout === 'mosaic'}
                  title={
                    section.layout === 'mosaic'
                      ? 'Mosaic mobile always uses a top pair, full-width middle and bottom pair'
                      : undefined
                  }
                  onChange={(event) => updateSection('mobileColumns', Number(event.target.value))}
                >
                  <option value={1}>1 column</option>
                  <option value={2}>2 columns</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Gap</label>
                <select
                  className={inputCls}
                  value={section.gap}
                  onChange={(event) => updateSection('gap', event.target.value as QuickExploreSectionConfig['gap'])}
                >
                  <option value="compact">Compact</option>
                  <option value="comfortable">Comfortable</option>
                  <option value="spacious">Spacious</option>
                </select>
              </div>
              <div className="flex items-end gap-5 pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={section.rounded}
                    onChange={(event) => updateSection('rounded', event.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Rounded corners
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={section.showButton}
                    onChange={(event) => updateSection('showButton', event.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Show button text
                </label>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-navy-900">
            <div className="mb-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">Cards</h2>
                <p className="text-xs text-slate-500">Drag a card header or use arrows to change order.</p>
              </div>
              <button
                type="button"
                disabled={cards.length >= 24}
                onClick={() => setCards((prev) => [...prev, blankCard(prev.length)])}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900"
              >
                <Plus className="h-4 w-4" /> Add card
              </button>
            </div>

            <div className="space-y-4">
              {cards.map((card, index) => (
                <article
                  key={card.id ?? `new-${index}`}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) moveCard(dragIndex, index);
                    setDragIndex(null);
                  }}
                  className={`rounded-xl border p-4 ${
                    card.isActive
                      ? 'border-slate-200 dark:border-slate-700'
                      : 'border-dashed border-slate-300 opacity-70 dark:border-slate-700'
                  }`}
                >
                  <div
                    draggable
                    onDragStart={() => setDragIndex(index)}
                    onDragEnd={() => setDragIndex(null)}
                    className="mb-4 flex cursor-grab flex-wrap items-center justify-between gap-3"
                  >
                    <strong className="text-sm text-slate-900 dark:text-white">
                      {index + 1}. {card.title || 'Untitled card'}
                      {section.layout === 'mosaic' && card.isActive && (
                        <span className="ml-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          {MOSAIC_SLOT_LABELS[
                            quickExploreMosaicSlot(
                              cards.slice(0, index).filter((item) => item.isActive).length
                            )
                          ]}
                        </span>
                      )}
                    </strong>
                    <div className="flex items-center gap-1">
                      <button type="button" title="Move up" onClick={() => moveCard(index, index - 1)} className="rounded-md border border-slate-200 p-2 dark:border-slate-700">
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button type="button" title="Move down" onClick={() => moveCard(index, index + 1)} className="rounded-md border border-slate-200 p-2 dark:border-slate-700">
                        <ArrowDown className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title={card.isActive ? 'Hide card' : 'Show card'}
                        onClick={() => updateCard(index, 'isActive', !card.isActive)}
                        className="rounded-md border border-slate-200 p-2 dark:border-slate-700"
                      >
                        {card.isActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        title="Duplicate card"
                        disabled={cards.length >= 24}
                        onClick={() =>
                          setCards((prev) => {
                            const next = [...prev];
                            next.splice(index + 1, 0, { ...card, id: undefined, title: `${card.title} copy` });
                            return next.map((item, itemIndex) => ({ ...item, orderIndex: itemIndex }));
                          })
                        }
                        className="rounded-md border border-slate-200 p-2 disabled:opacity-50 dark:border-slate-700"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Delete card"
                        onClick={() =>
                          setCards((prev) =>
                            prev
                              .filter((_, cardIndex) => cardIndex !== index)
                              .map((item, itemIndex) => ({ ...item, orderIndex: itemIndex }))
                          )
                        }
                        className="rounded-md border border-rose-200 p-2 text-rose-600 dark:border-rose-900"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Title</label>
                      <input className={inputCls} value={card.title} onChange={(e) => updateCard(index, 'title', e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Subtitle</label>
                      <input className={inputCls} value={card.subtitle} onChange={(e) => updateCard(index, 'subtitle', e.target.value)} placeholder="Optional" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Image</label>
                      <div className="flex gap-2">
                        <input
                          className={inputCls}
                          value={card.imageUrl}
                          onChange={(e) => updateCard(index, 'imageUrl', e.target.value)}
                          placeholder="Upload, pick from Image Manager, or paste image URL"
                        />
                        <button
                          type="button"
                          onClick={() => setPickerIndex(index)}
                          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-bold dark:border-slate-700"
                        >
                          <ImageIcon className="h-4 w-4" /> Pick / upload
                        </button>
                      </div>
                      {card.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={card.imageUrl} alt="" className="mt-2 h-24 w-full rounded-lg object-cover" />
                      )}
                    </div>
                    <div>
                      <label className={labelCls}>Image alt text</label>
                      <input className={inputCls} value={card.imageAlt} onChange={(e) => updateCard(index, 'imageAlt', e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Link</label>
                      <input className={inputCls} value={card.linkUrl} onChange={(e) => updateCard(index, 'linkUrl', e.target.value)} placeholder="/category-slug or https://…" />
                    </div>
                    <div>
                      <label className={labelCls}>Button text</label>
                      <input className={inputCls} value={card.buttonText} onChange={(e) => updateCard(index, 'buttonText', e.target.value)} placeholder="Explore Now" />
                    </div>
                    <div>
                      <label className={labelCls}>Card size</label>
                      <select
                        className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-50`}
                        value={card.size}
                        disabled={section.layout === 'mosaic'}
                        title={
                          section.layout === 'mosaic'
                            ? 'Card order sets the exact mosaic position and size'
                            : undefined
                        }
                        onChange={(e) => updateCard(index, 'size', e.target.value as QuickExploreCard['size'])}
                      >
                        <option value="standard">Standard</option>
                        <option value="wide">Wide (2 columns)</option>
                        <option value="tall">Tall (2 rows)</option>
                        <option value="large">Large (2 × 2)</option>
                      </select>
                      {section.layout === 'mosaic' && (
                        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                          Position sets the size in mosaic layout.
                        </p>
                      )}
                    </div>
                    <div>
                      <label className={labelCls}>Image position</label>
                      <select className={inputCls} value={card.imagePosition} onChange={(e) => updateCard(index, 'imagePosition', e.target.value as QuickExploreCard['imagePosition'])}>
                        <option value="center">Center</option>
                        <option value="top">Top</option>
                        <option value="bottom">Bottom</option>
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Dark overlay: {card.overlayOpacity}%</label>
                      <input
                        type="range"
                        min={0}
                        max={90}
                        value={card.overlayOpacity}
                        onChange={(e) => updateCard(index, 'overlayOpacity', Number(e.target.value))}
                        className="w-full accent-emerald-700"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Background colour</label>
                      <input type="color" className="h-10 w-full cursor-pointer rounded-lg border border-slate-300 bg-transparent p-1 dark:border-slate-700" value={card.backgroundColor} onChange={(e) => updateCard(index, 'backgroundColor', e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Text colour</label>
                      <input type="color" className="h-10 w-full cursor-pointer rounded-lg border border-slate-300 bg-transparent p-1 dark:border-slate-700" value={card.textColor} onChange={(e) => updateCard(index, 'textColor', e.target.value)} />
                    </div>
                  </div>
                </article>
              ))}
              {cards.length === 0 && (
                <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
                  No cards yet. Add one or restore category defaults.
                </p>
              )}
            </div>
          </section>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-navy-950">
            <div className="border-b border-slate-200 px-5 py-3 text-sm font-extrabold text-slate-900 dark:border-slate-800 dark:text-white">
              Live preview
            </div>
            <div className="[zoom:0.82] [&>section]:px-5 [&>section]:py-6">
              <QuickExplore section={section} cards={cards} />
            </div>
            {!section.enabled && (
              <p className="px-5 pb-5 text-sm text-slate-500">Section is off — it will not show on the homepage.</p>
            )}
          </div>
        </aside>
      </div>

      <MediaPicker
        open={pickerIndex !== null}
        onClose={() => setPickerIndex(null)}
        section="general"
        title="Choose Quick Explore image"
        onSelect={(url, item) => {
          if (pickerIndex !== null) {
            updateCard(pickerIndex, 'imageUrl', url);
            if (item.alt_text) updateCard(pickerIndex, 'imageAlt', item.alt_text);
          }
          setPickerIndex(null);
        }}
      />
    </div>
  );
}
