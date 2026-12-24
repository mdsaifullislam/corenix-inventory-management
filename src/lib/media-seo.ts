// Pure SEO helpers for the media system: filenames, alt text and the
// virtual folder path a file lives at (e.g.
// /products/graphics-cards/asus/1234). No DB, no sharp — unit-tested by
// src/lib/__tests__/run-media-tests.mjs and safe to import from client
// components for live filename/alt previews.

const MAX_SEGMENT_LENGTH = 80;
const MAX_FILENAME_BASE_LENGTH = 100;
const MAX_ALT_LENGTH = 125;

const KNOWN_IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg', 'bmp', 'tif', 'tiff', 'heic', 'heif',
]);

/**
 * Lowercase ASCII slug: diacritics stripped, "&" -> "and", apostrophes
 * dropped ("men's" -> "mens"), every other run of non [a-z0-9] becomes a
 * single "-". Model numbers survive untouched ("RTX 5090" -> "rtx-5090").
 */
export function slugifyMediaSegment(input: string): string {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * One folder-path segment, safe against traversal: "/" and "." can never
 * survive slugification, so "..", "../etc" and "a/b" collapse to a plain
 * segment ("" for pure dots/slashes). Returns `fallback` when nothing
 * usable remains.
 */
export function sanitizeFolderSegment(segment: string, fallback = ''): string {
  const slug = slugifyMediaSegment(String(segment ?? '')).slice(0, MAX_SEGMENT_LENGTH).replace(/-+$/g, '');
  if (!slug || slug === '.' || slug === '..') return fallback;
  return slug;
}

function sanitizeExtension(ext: string): string {
  const clean = String(ext ?? '').trim().toLowerCase().replace(/^\.+/, '').replace(/[^a-z0-9]/g, '');
  if (clean === 'jpeg') return 'jpg';
  return clean;
}

function stripKnownExtension(name: string): string {
  const m = name.match(/^(.*)\.([a-zA-Z0-9]{2,5})$/);
  if (m && KNOWN_IMAGE_EXTENSIONS.has(m[2].toLowerCase())) return m[1];
  return name;
}

/**
 * SEO filename from a product name (or any base string):
 * seoFilename('ASUS ROG Astral RTX 5090 OC 32GB', 'webp')
 *   -> 'asus-rog-astral-rtx-5090-oc-32gb.webp'
 * A trailing image extension on the base is replaced, not doubled.
 * Pass ext '' for no extension. Never returns an empty name.
 */
export interface SeoFilenameContext {
  productName?: string | null;
  product?: { name?: string | null; sku?: string | null } | null;
  name?: string | null;
  sku?: string | null;
  brand?: string | { name?: string | null } | null;
  brandName?: string | null;
  originalFilename?: string | null;
  filename?: string | null;
  ext?: string | null;
  extension?: string | null;
}

function nameOf(value: string | { name?: string | null; slug?: string | null } | null | undefined): string {
  if (!value) return '';
  return typeof value === 'string' ? value : String(value.name || value.slug || '');
}

export function seoFilename(
  base: string | SeoFilenameContext,
  ext: string = 'webp',
  opts: { maxBaseLength?: number; fallback?: string } = {}
): string {
  let baseText: string;
  if (base && typeof base === 'object') {
    baseText =
      base.productName ||
      base.product?.name ||
      base.name ||
      stripKnownExtension(String(base.originalFilename || base.filename || ''));
    const sku = base.sku || base.product?.sku;
    if (sku && baseText && !baseText.toLowerCase().includes(String(sku).toLowerCase())) {
      baseText = `${baseText} ${sku}`;
    }
    ext = base.ext || base.extension || ext;
  } else {
    baseText = String(base ?? '');
  }
  const maxBase = opts.maxBaseLength ?? MAX_FILENAME_BASE_LENGTH;
  let slug = slugifyMediaSegment(stripKnownExtension(baseText));
  if (slug.length > maxBase) {
    slug = slug.slice(0, maxBase).replace(/-[^-]*$/, '').replace(/-+$/g, '') || slug.slice(0, maxBase);
  }
  if (!slug) slug = slugifyMediaSegment(opts.fallback || 'image') || 'image';
  const cleanExt = sanitizeExtension(ext);
  return cleanExt ? `${slug}.${cleanExt}` : slug;
}

/**
 * Make `filename` unique against `existing` (case-insensitive) by adding
 * -2, -3, ... before the extension. Returns the name unchanged when free.
 */
export function uniqueSeoFilename(filename: string, existing: Iterable<string>): string {
  const taken = new Set(Array.from(existing, (n) => String(n).toLowerCase()));
  if (!taken.has(filename.toLowerCase())) return filename;
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Alias matching the "unique filename suffix" wording. */
export const uniqueFilename = uniqueSeoFilename;

export interface AltTextInput {
  productName?: string | null;
  product?: { name?: string | null } | null;
  name?: string | null;
  brand?: string | { name?: string | null } | null;
  brandName?: string | null;
  category?: string | { name?: string | null } | null;
  categoryName?: string | null;
  /** e.g. 'Front View', 'Side Panel', 'Box Contents' */
  variantLabel?: string | null;
  /** Fallback subject when there is no product, e.g. 'Homepage Banner' */
  section?: string | null;
}

function cleanAltPart(value: string | null | undefined): string {
  return stripKnownExtension(String(value ?? ''))
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—,.:;]+|[\s\-–—,.:;]+$/g, '')
    .trim();
}

/**
 * Factual alt text, brand not duplicated when the product name already
 * starts with it, category appended only when not already in the name:
 *   { brand: 'ASUS', productName: 'ROG Astral RTX 5090',
 *     category: 'Graphics Card', variantLabel: 'Front View' }
 *   -> 'ASUS ROG Astral RTX 5090 Graphics Card - Front View'
 * Capped at 125 chars on a word boundary.
 */
export function generateAltText(input: AltTextInput): string {
  const brand = cleanAltPart(nameOf(input.brand) || input.brandName);
  const product = cleanAltPart(input.productName || input.product?.name || input.name);
  const category = cleanAltPart(nameOf(input.category) || input.categoryName);
  const variant = cleanAltPart(input.variantLabel);
  const section = cleanAltPart(input.section);

  let subject = product || section;
  if (brand && subject) {
    const lowerSubject = subject.toLowerCase();
    const lowerBrand = brand.toLowerCase();
    if (lowerSubject !== lowerBrand && !lowerSubject.startsWith(`${lowerBrand} `)) {
      subject = `${brand} ${subject}`;
    }
  } else if (brand && !subject) {
    subject = brand;
  }
  if (!subject) subject = category || 'Product Image';

  if (category && product && !subject.toLowerCase().includes(category.toLowerCase())) {
    subject = `${subject} ${category}`;
  }

  let alt = variant ? `${subject} - ${variant}` : subject;
  if (alt.length > MAX_ALT_LENGTH) {
    alt = alt.slice(0, MAX_ALT_LENGTH).replace(/\s+\S*$/, '').replace(/[\s\-–—,.:;]+$/g, '');
  }
  return alt || 'Product Image';
}

export interface MissingAltTextInput extends AltTextInput {
  filename?: string | null;
  originalFilename?: string | null;
  seoFilename?: string | null;
  folderPath?: string | null;
  folderName?: string | null;
}

const GENERIC_ALT_WORDS = new Set([
  'image', 'images', 'img', 'photo', 'photos', 'picture', 'pictures', 'pic',
  'file', 'upload', 'uploads', 'media', 'untitled', 'screenshot', 'screen',
  'shot', 'dsc', 'pxl', 'whatsapp', 'download', 'copy', 'final', 'new',
]);
const GENERIC_FOLDER_SEGMENTS = new Set([
  'product', 'products', 'product-images', 'gallery', 'category', 'categories',
  'brand', 'brands', 'general', 'misc', 'other', 'upload', 'uploads',
  'uncategorized', 'media', 'images',
]);
const ALT_ACRONYMS = new Set([
  'ai', 'amd', 'argb', 'asus', 'atx', 'cpu', 'ddr4', 'ddr5', 'gpu', 'hdd',
  'hdmi', 'hp', 'intel', 'lcd', 'led', 'lg', 'msi', 'nvme', 'oled', 'pc',
  'psu', 'ram', 'rgb',
  'rtx', 'sata', 'ssd', 'usb', 'wifi',
]);

function humanizeAltWords(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ALT_ACRONYMS.has(lower)) return lower === 'wifi' ? 'WiFi' : lower.toUpperCase();
      if (/^[a-z]+$/.test(word)) return word[0].toUpperCase() + word.slice(1);
      return word;
    })
    .join(' ');
}

function meaningfulAltText(value: string | null | undefined): string {
  const cleaned = cleanAltPart(
    stripKnownExtension(String(value ?? '').replace(/whats\s*app/gi, 'whatsapp'))
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[-_+.]+/g, ' ')
      .replace(/\b\d{8,}\b/g, ' ')
      .replace(/\b[0-9a-f]{16,}\b/gi, ' ')
  );
  const words = cleaned.split(/\s+/).filter(Boolean);
  const meaningful = words.filter((word) => {
    const lower = word.toLowerCase();
    return !GENERIC_ALT_WORDS.has(lower) && !['at', 'am', 'pm'].includes(lower) && !/^\d+$/.test(word);
  });
  if (!meaningful.length) return '';
  return humanizeAltWords(cleaned);
}

function folderAltText(folderPath?: string | null, folderName?: string | null): string {
  const segments = String(folderPath || '')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => {
      const lower = segment.toLowerCase();
      return segment && !GENERIC_FOLDER_SEGMENTS.has(lower) && !/^\d+$/.test(segment);
    });
  // The deepest two meaningful segments carry the context (usually
  // category/brand); root sections such as banners/logos stay useful.
  const fromPath = segments.slice(-2).map((segment) => meaningfulAltText(segment)).filter(Boolean);
  if (fromPath.length) return [...new Set(fromPath)].join(' ');
  return meaningfulAltText(folderName);
}

/**
 * Alt text for an existing library file with blank alt. Priority is
 * factual context only: linked product (+ brand/category), then the
 * cleaned filename, then its folder. Generic camera/upload filenames
 * (IMG_2041, WhatsApp Image …) fall through to the folder instead of
 * becoming meaningless alt text. No claims are invented.
 */
export function generateMissingAltText(input: MissingAltTextInput): string {
  if (input.productName || input.product?.name || input.name) {
    return generateAltText(input);
  }
  const fromFilename =
    meaningfulAltText(input.originalFilename) ||
    meaningfulAltText(input.seoFilename) ||
    meaningfulAltText(input.filename);
  const fromFolder = folderAltText(input.folderPath, input.folderName);
  const section = meaningfulAltText(input.section);
  let alt = fromFilename || fromFolder || section;
  if (fromFilename && fromFolder && !fromFilename.toLowerCase().includes(fromFolder.toLowerCase())) {
    // A short filename often needs its folder context ("front-view" in
    // /banners/eid-sale); a descriptive filename stands on its own.
    if (fromFilename.split(/\s+/).length <= 3) alt = `${fromFolder} ${fromFilename}`;
  }
  if (!alt && (input.brand || input.brandName || input.category || input.categoryName)) {
    alt = generateAltText(input);
  }
  if (alt.length > MAX_ALT_LENGTH) {
    alt = alt.slice(0, MAX_ALT_LENGTH).replace(/\s+\S*$/, '').replace(/[\s\-–—,.:;]+$/g, '');
  }
  return alt || 'Image';
}

export interface FolderPathInput {
  /** Category chain root-first, names or slugs; a '/'-joined string also works. */
  categoryPath?: Array<string | null | undefined> | string | null;
  /** Single category (name/slug or row) when there is no chain. */
  category?: string | { name?: string | null; slug?: string | null } | null;
  brand?: string | { name?: string | null; slug?: string | null } | null;
  productId?: number | string | null;
  /**
   * Top-level section: 'products' (default when product/category/brand is
   * given), or e.g. 'banners', 'brands', 'categories', 'blog'.
   */
  section?: string | null;
  /** Overrides the section/root segment entirely. */
  root?: string | null;
}

/**
 * Virtual folder path for a file, every segment sanitized:
 *   buildFolderPath({ categoryPath: ['Components', 'Graphics Cards'],
 *                     brand: 'ASUS', productId: 1234 })
 *     -> '/products/components/graphics-cards/asus/1234'
 *   buildFolderPath({ section: 'banners' }) -> '/banners'
 *   buildFolderPath({}) -> '/uncategorized'
 */
export function buildFolderPath(input: FolderPathInput = {}): string {
  const categorySegments = (
    Array.isArray(input.categoryPath)
      ? input.categoryPath
      : String(input.categoryPath ?? '').split('/')
  )
    .map((s) => sanitizeFolderSegment(String(s ?? '')))
    .filter(Boolean);
  if (!categorySegments.length && input.category) {
    const single =
      typeof input.category === 'string'
        ? input.category
        : input.category.slug || input.category.name || '';
    const seg = sanitizeFolderSegment(single);
    if (seg) categorySegments.push(seg);
  }

  const brand = sanitizeFolderSegment(
    typeof input.brand === 'string' ? input.brand : input.brand?.slug || input.brand?.name || ''
  );
  const productSegment =
    input.productId === null || input.productId === undefined || input.productId === ''
      ? ''
      : sanitizeFolderSegment(String(input.productId));

  const section = sanitizeFolderSegment(String(input.root ?? input.section ?? ''));
  const hasProductContext = categorySegments.length > 0 || !!brand || !!productSegment;
  const root = section || (hasProductContext ? 'products' : '');

  const segments = [root, ...categorySegments, brand, productSegment].filter(Boolean);
  return segments.length ? `/${segments.join('/')}` : '/uncategorized';
}

/**
 * Split a folder path (or pass segments through) into sanitized segments.
 * Empty, '.' and '..' segments are dropped, so traversal input can never
 * escape the tree: parseFolderPath('/products/../brands//') -> ['products', 'brands'].
 */
export function parseFolderPath(path: string | Array<string | null | undefined>): string[] {
  const raw = Array.isArray(path) ? path : String(path ?? '').split('/');
  return raw.map((s) => sanitizeFolderSegment(String(s ?? ''))).filter(Boolean);
}
