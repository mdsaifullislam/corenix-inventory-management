'use client';

import React, { useEffect, useRef } from 'react';
import { Check, RotateCcw, Settings2, X } from 'lucide-react';
import {
  SKINS,
  useAdminTheme,
  type AdminThemeSettings,
  type Skin,
} from '@/lib/theme-store';

/**
 * Live theme customizer (right offcanvas, floating gear button).
 * Every option applies instantly via the zustand store + CSS variables,
 * persists to localStorage, and can be reset.
 */

const SKIN_LABELS: Record<Skin, string> = {
  default: 'Default',
  minimal: 'Minimal',
  modern: 'Modern',
  material: 'Material',
  saas: 'SaaS',
  flat: 'Flat',
  soft: 'Soft',
  mono: 'Mono',
  zen: 'Zen',
  elegant: 'Elegant',
};

function Thumb({ variant }: { variant: string }) {
  // Tiny original layout sketch: sidebar bar + topbar + content blocks.
  const dark = variant.includes('dark');
  const gradient = variant.includes('gradient');
  const gray = variant.includes('gray');
  const image = variant.includes('image');
  const sidebarBg = gradient || image
    ? 'linear-gradient(180deg,#4338ca,#6366f1)'
    : dark
      ? '#1e293b'
      : gray
        ? '#cbd5e1'
        : '#e2e8f0';
  const topBg = variant.startsWith('topbar-gradient')
    ? 'linear-gradient(90deg,#4338ca,#6366f1)'
    : variant.startsWith('topbar-dark')
      ? '#1e293b'
      : variant.startsWith('topbar-gray')
        ? '#cbd5e1'
        : '#ffffff';
  const bodyBg = variant === 'scheme-dark' ? '#16203a' : '#f4f6fb';
  const condensed = variant.includes('condensed') || variant.includes('on-hover');
  const compact = variant.includes('compact');
  return (
    <span
      className="relative block h-14 w-full overflow-hidden rounded-md border"
      style={{ borderColor: 'var(--pa-border)', background: bodyBg }}
      aria-hidden="true"
    >
      <span
        className="absolute inset-y-0 start-0"
        style={{ width: condensed ? '18%' : compact ? '26%' : '32%', background: sidebarBg }}
      />
      <span
        className="absolute end-0 top-0 h-[22%]"
        style={{ insetInlineStart: condensed ? '18%' : compact ? '26%' : '32%', background: topBg }}
      />
      <span
        className="absolute rounded-sm bg-white/90 shadow-sm"
        style={{ insetInlineStart: '38%', top: '34%', width: '26%', height: '24%' }}
      />
      <span
        className="absolute rounded-sm bg-white/70 shadow-sm"
        style={{ insetInlineStart: '68%', top: '34%', width: '26%', height: '24%' }}
      />
      <span
        className="absolute rounded-sm bg-white/80 shadow-sm"
        style={{ insetInlineStart: '38%', top: '66%', width: '56%', height: '22%' }}
      />
    </span>
  );
}

interface Option<T extends string> {
  value: T;
  label: string;
  thumb: string;
}

function OptionGroup<T extends string>({
  title,
  options,
  value,
  onChange,
  columns = 3,
}: {
  title: string;
  options: Array<Option<T>>;
  value: T;
  onChange: (v: T) => void;
  columns?: number;
}) {
  return (
    <fieldset>
      <legend className="paces-label pb-2">{title}</legend>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        role="radiogroup"
        aria-label={title}
      >
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.value)}
              className="paces-focus relative rounded-xl p-1.5 text-center transition-all duration-200 hover:-translate-y-0.5"
              style={{
                border: `2px solid ${selected ? 'var(--pa-primary)' : 'var(--pa-border)'}`,
                background: selected ? 'var(--pa-primary-soft)' : 'var(--pa-surface)',
              }}
            >
              <Thumb variant={opt.thumb} />
              <span
                className="mt-1.5 block text-[11px] font-semibold"
                style={{ color: selected ? 'var(--pa-primary)' : 'var(--pa-text-2)' }}
              >
                {opt.label}
              </span>
              {selected && (
                <span
                  className="absolute -end-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-white shadow"
                  style={{ background: 'var(--pa-primary)' }}
                  aria-hidden="true"
                >
                  <Check className="h-3 w-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="paces-focus flex w-full items-center justify-between rounded-lg px-1 py-1.5 text-[13px] font-medium"
      style={{ color: 'var(--pa-text-2)' }}
    >
      {label}
      <span
        className="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200"
        style={{ background: checked ? 'var(--pa-primary)' : 'var(--pa-border)' }}
        aria-hidden="true"
      >
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-200"
          style={{ insetInlineStart: checked ? '22px' : '2px' }}
        />
      </span>
    </button>
  );
}

export default function ThemeCustomizer() {
  const open = useAdminTheme((s) => s.customizerOpen);
  const setOpen = useAdminTheme((s) => s.setCustomizerOpen);
  const set = useAdminTheme((s) => s.set);
  const reset = useAdminTheme((s) => s.reset);
  const skin = useAdminTheme((s) => s.skin);
  const scheme = useAdminTheme((s) => s.scheme);
  const topbarColor = useAdminTheme((s) => s.topbarColor);
  const sidenavColor = useAdminTheme((s) => s.sidenavColor);
  const sidebarSize = useAdminTheme((s) => s.sidebarSize);
  const layoutWidth = useAdminTheme((s) => s.layoutWidth);
  const direction = useAdminTheme((s) => s.direction);
  const layoutPosition = useAdminTheme((s) => s.layoutPosition);
  const showSidebarUser = useAdminTheme((s) => s.showSidebarUser);
  const showPromoCard = useAdminTheme((s) => s.showPromoCard);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.querySelector<HTMLElement>('button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  const patch = (p: Partial<AdminThemeSettings>) => set(p);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open theme customizer"
        title="Theme customizer"
        className="paces-focus fixed end-5 top-1/2 z-40 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-white shadow-lg transition-transform duration-200 hover:rotate-45 print:hidden"
        style={{ background: 'var(--pa-primary)' }}
      >
        <Settings2 className="h-5 w-5" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/45 backdrop-blur-[2px]"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Theme customizer"
        aria-hidden={!open}
        className={`fixed inset-y-0 end-0 z-[70] flex w-[340px] max-w-[92vw] flex-col transition-transform duration-300 ${
          open ? 'translate-x-0' : 'translate-x-full rtl:-translate-x-full'
        }`}
        style={{
          background: 'var(--pa-surface)',
          color: 'var(--pa-text)',
          boxShadow: 'var(--pa-shadow-pop)',
          visibility: open ? 'visible' : 'hidden',
        }}
      >
        <div
          className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: 'var(--pa-border-width) solid var(--pa-border)' }}
        >
          <div>
            <h2 className="text-[15px] font-bold">Theme Customizer</h2>
            <p className="text-xs" style={{ color: 'var(--pa-text-muted)' }}>
              Applies live and is saved on this device.
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={reset}
              className="paces-focus flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
              style={{ color: 'var(--pa-text-2)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close customizer"
              className="paces-focus rounded-lg p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <OptionGroup
            title="Skin"
            columns={3}
            value={skin}
            onChange={(v) => patch({ skin: v })}
            options={SKINS.map((s) => ({ value: s, label: SKIN_LABELS[s], thumb: `skin-${s}` }))}
          />
          <OptionGroup
            title="Color Scheme"
            value={scheme}
            onChange={(v) => patch({ scheme: v })}
            options={[
              { value: 'light', label: 'Light', thumb: 'scheme-light' },
              { value: 'dark', label: 'Dark', thumb: 'scheme-dark' },
              { value: 'system', label: 'System', thumb: 'scheme-system' },
            ]}
          />
          <OptionGroup
            title="Topbar Color"
            columns={4}
            value={topbarColor}
            onChange={(v) => patch({ topbarColor: v })}
            options={[
              { value: 'light', label: 'Light', thumb: 'topbar-light' },
              { value: 'dark', label: 'Dark', thumb: 'topbar-dark' },
              { value: 'gray', label: 'Gray', thumb: 'topbar-gray' },
              { value: 'gradient', label: 'Gradient', thumb: 'topbar-gradient' },
            ]}
          />
          <OptionGroup
            title="Sidenav Color"
            columns={3}
            value={sidenavColor}
            onChange={(v) => patch({ sidenavColor: v })}
            options={[
              { value: 'light', label: 'Light', thumb: 'sidenav-light' },
              { value: 'dark', label: 'Dark', thumb: 'sidenav-dark' },
              { value: 'gray', label: 'Gray', thumb: 'sidenav-gray' },
              { value: 'gradient', label: 'Gradient', thumb: 'sidenav-gradient' },
              { value: 'image', label: 'Image', thumb: 'sidenav-image' },
            ]}
          />
          <OptionGroup
            title="Sidebar Size"
            columns={3}
            value={sidebarSize}
            onChange={(v) => patch({ sidebarSize: v })}
            options={[
              { value: 'default', label: 'Default', thumb: 'size-default' },
              { value: 'compact', label: 'Compact', thumb: 'size-compact' },
              { value: 'condensed', label: 'Condensed', thumb: 'size-condensed' },
              { value: 'on-hover', label: 'On-Hover', thumb: 'size-on-hover' },
              { value: 'offcanvas', label: 'Offcanvas', thumb: 'size-offcanvas' },
            ]}
          />
          <OptionGroup
            title="Layout Width"
            columns={2}
            value={layoutWidth}
            onChange={(v) => patch({ layoutWidth: v })}
            options={[
              { value: 'fluid', label: 'Fluid', thumb: 'width-fluid' },
              { value: 'boxed', label: 'Boxed', thumb: 'width-boxed' },
            ]}
          />
          <OptionGroup
            title="Direction"
            columns={2}
            value={direction}
            onChange={(v) => patch({ direction: v })}
            options={[
              { value: 'ltr', label: 'LTR', thumb: 'dir-ltr' },
              { value: 'rtl', label: 'RTL', thumb: 'dir-rtl' },
            ]}
          />
          <OptionGroup
            title="Layout Position"
            columns={2}
            value={layoutPosition}
            onChange={(v) => patch({ layoutPosition: v })}
            options={[
              { value: 'fixed', label: 'Fixed', thumb: 'pos-fixed' },
              { value: 'scrollable', label: 'Scrollable', thumb: 'pos-scrollable' },
            ]}
          />
          <fieldset>
            <legend className="paces-label pb-1">Sidebar Extras</legend>
            <Toggle
              label="Show sidebar user info"
              checked={showSidebarUser}
              onChange={(v) => patch({ showSidebarUser: v })}
            />
            <Toggle
              label="Show promo card"
              checked={showPromoCard}
              onChange={(v) => patch({ showPromoCard: v })}
            />
          </fieldset>
        </div>
      </div>
    </>
  );
}
