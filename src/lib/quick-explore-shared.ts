export const QUICK_EXPLORE_LAYOUTS = ['mosaic', 'grid', 'carousel'] as const;
export const QUICK_EXPLORE_CARD_SIZES = ['standard', 'wide', 'tall', 'large'] as const;
export const QUICK_EXPLORE_GAPS = ['compact', 'comfortable', 'spacious'] as const;
export const QUICK_EXPLORE_HEIGHTS = ['compact', 'standard', 'tall'] as const;
export const QUICK_EXPLORE_IMAGE_POSITIONS = ['center', 'top', 'bottom', 'left', 'right'] as const;

export type QuickExploreLayout = (typeof QUICK_EXPLORE_LAYOUTS)[number];
export type QuickExploreCardSize = (typeof QUICK_EXPLORE_CARD_SIZES)[number];
export type QuickExploreGap = (typeof QUICK_EXPLORE_GAPS)[number];
export type QuickExploreHeight = (typeof QUICK_EXPLORE_HEIGHTS)[number];
export type QuickExploreImagePosition = (typeof QUICK_EXPLORE_IMAGE_POSITIONS)[number];

/**
 * Exact mosaic order, repeating every five visible cards:
 * left-top, middle-tall, right-top, left-bottom, right-bottom.
 * On mobile the same five cards become top pair, full-width middle,
 * bottom pair, so the middle card stays in the middle.
 */
export const QUICK_EXPLORE_MOSAIC_SLOTS = [
  'left-top',
  'middle-tall',
  'right-top',
  'left-bottom',
  'right-bottom',
] as const;

export type QuickExploreMosaicSlot = (typeof QUICK_EXPLORE_MOSAIC_SLOTS)[number];

export function quickExploreMosaicSlot(index: number): QuickExploreMosaicSlot {
  const normalized = ((Math.trunc(index) % QUICK_EXPLORE_MOSAIC_SLOTS.length) +
    QUICK_EXPLORE_MOSAIC_SLOTS.length) %
    QUICK_EXPLORE_MOSAIC_SLOTS.length;
  return QUICK_EXPLORE_MOSAIC_SLOTS[normalized];
}

export interface QuickExploreSectionConfig {
  enabled: boolean;
  heading: string;
  subheading: string;
  layout: QuickExploreLayout;
  columns: number;
  mobileColumns: number;
  gap: QuickExploreGap;
  cardHeight: QuickExploreHeight;
  rounded: boolean;
  showButton: boolean;
}

export interface QuickExploreCard {
  id?: number;
  title: string;
  subtitle: string;
  imageUrl: string;
  imageAlt: string;
  linkUrl: string;
  buttonText: string;
  size: QuickExploreCardSize;
  orderIndex: number;
  isActive: boolean;
  backgroundColor: string;
  textColor: string;
  overlayOpacity: number;
  imagePosition: QuickExploreImagePosition;
}

export const DEFAULT_QUICK_EXPLORE_SECTION: QuickExploreSectionConfig = {
  enabled: true,
  heading: 'Quick Explore',
  subheading: '',
  layout: 'mosaic',
  columns: 3,
  mobileColumns: 1,
  gap: 'comfortable',
  cardHeight: 'standard',
  rounded: true,
  showButton: true,
};

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return fallback;
}

function oneOf<T extends readonly string[]>(value: unknown, allowed: T, fallback: T[number]): T[number] {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T[number])
    : fallback;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
}

function colour(value: unknown, fallback: string): string {
  const candidate = text(value, 7);
  return /^#[0-9a-fA-F]{6}$/.test(candidate) ? candidate : fallback;
}

export function normalizeQuickExploreSection(input: any): QuickExploreSectionConfig {
  const source = input && typeof input === 'object' ? input : {};
  return {
    enabled: bool(source.enabled ?? source.is_enabled, DEFAULT_QUICK_EXPLORE_SECTION.enabled),
    heading: text(source.heading, 120),
    subheading: text(source.subheading, 240),
    layout: oneOf(source.layout, QUICK_EXPLORE_LAYOUTS, DEFAULT_QUICK_EXPLORE_SECTION.layout),
    columns: clampInt(source.columns, DEFAULT_QUICK_EXPLORE_SECTION.columns, 2, 5),
    mobileColumns: clampInt(source.mobileColumns ?? source.mobile_columns, 1, 1, 2),
    gap: oneOf(source.gap, QUICK_EXPLORE_GAPS, DEFAULT_QUICK_EXPLORE_SECTION.gap),
    cardHeight: oneOf(
      source.cardHeight ?? source.card_height,
      QUICK_EXPLORE_HEIGHTS,
      DEFAULT_QUICK_EXPLORE_SECTION.cardHeight
    ),
    rounded: bool(source.rounded, true),
    showButton: bool(source.showButton ?? source.show_button, true),
  };
}

export function normalizeQuickExploreCard(input: any, fallbackOrder = 0): QuickExploreCard {
  const source = input && typeof input === 'object' ? input : {};
  const id = Number(source.id);
  return {
    ...(Number.isInteger(id) && id > 0 ? { id } : {}),
    title: text(source.title, 120),
    subtitle: text(source.subtitle, 240),
    imageUrl: text(source.imageUrl ?? source.image_url, 2000),
    imageAlt: text(source.imageAlt ?? source.image_alt, 240),
    linkUrl: text(source.linkUrl ?? source.link_url, 2000),
    buttonText: text(source.buttonText ?? source.button_text, 60),
    size: oneOf(source.size, QUICK_EXPLORE_CARD_SIZES, 'standard'),
    orderIndex: clampInt(source.orderIndex ?? source.order_index, fallbackOrder, 0, 999),
    isActive: bool(source.isActive ?? source.is_active, true),
    backgroundColor: colour(source.backgroundColor ?? source.background_color, '#111827'),
    textColor: colour(source.textColor ?? source.text_color, '#ffffff'),
    overlayOpacity: clampInt(source.overlayOpacity ?? source.overlay_opacity, 45, 0, 90),
    imagePosition: oneOf(
      source.imagePosition ?? source.image_position,
      QUICK_EXPLORE_IMAGE_POSITIONS,
      'center'
    ),
  };
}

export function validateQuickExplore(
  section: QuickExploreSectionConfig,
  cards: QuickExploreCard[]
): string | null {
  if (cards.length > 24) return 'Quick Explore can contain at most 24 cards.';
  for (const [index, card] of cards.entries()) {
    if (!card.title) return `Card ${index + 1} needs a title.`;
    if (card.linkUrl && !isSafeQuickExploreLink(card.linkUrl)) {
      return `Card ${index + 1} link must start with /, http://, https://, mailto: or tel:.`;
    }
    if (card.imageUrl && !isSafeQuickExploreImage(card.imageUrl)) {
      return `Card ${index + 1} image must be an uploaded image, a site path, or an http(s) URL.`;
    }
  }
  if (section.enabled && !cards.some((card) => card.isActive)) {
    return 'Enable at least one Quick Explore card, or turn the section off.';
  }
  return null;
}

export function isSafeQuickExploreLink(value: string): boolean {
  return /^\/(?!\/)/.test(value) || /^(https?:\/\/|mailto:|tel:)/i.test(value);
}

export function isSafeQuickExploreImage(value: string): boolean {
  return /^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value);
}
