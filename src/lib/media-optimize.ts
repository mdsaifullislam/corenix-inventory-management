import sharp from 'sharp';
import { createHash } from 'node:crypto';

/**
 * Image validation + variant generation (thumb/listing/detail x webp/avif)
 * and the DB processing pipeline that fills media_variants.
 *
 * The pure parts (detectImageFormat, planVariants, validateImage,
 * optimizeImage) have no DB dependency — ./db is imported dynamically
 * inside processMediaFile/processPendingMedia only, so unit tests can
 * load this module without a database.
 */

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
/** Decompression-bomb guard: reject absurd pixel counts before decoding. */
export const MAX_IMAGE_PIXELS = 100_000_000;

export const VARIANT_SPECS = [
  { variant: 'thumb', maxDimension: 300 },
  { variant: 'listing', maxDimension: 600 },
  { variant: 'detail', maxDimension: 1000 },
  // Default storefront image: full-size WebP (capped for banners/zoom).
  { variant: 'full', maxDimension: 1920 },
] as const;

export type MediaVariantName = (typeof VARIANT_SPECS)[number]['variant'];
export type MediaVariantFormat = 'webp' | 'avif';
export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'gif' | 'svg';

export interface DetectedImage {
  format: DetectedImageFormat;
  mimeType: string;
  extension: string;
}

const FORMAT_INFO: Record<DetectedImageFormat, DetectedImage> = {
  jpeg: { format: 'jpeg', mimeType: 'image/jpeg', extension: 'jpg' },
  png: { format: 'png', mimeType: 'image/png', extension: 'png' },
  webp: { format: 'webp', mimeType: 'image/webp', extension: 'webp' },
  avif: { format: 'avif', mimeType: 'image/avif', extension: 'avif' },
  gif: { format: 'gif', mimeType: 'image/gif', extension: 'gif' },
  svg: { format: 'svg', mimeType: 'image/svg+xml', extension: 'svg' },
};

/** sha256 hex of the file bytes — the duplicate-detection key. */
export function contentHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Magic-byte sniffing only (no decode). Returns null for anything that is
 * not JPEG/PNG/WebP/AVIF/GIF/SVG — the declared filename/mime is never
 * trusted. SVG is text, so it is recognized by an <svg root after an
 * optional BOM/XML prolog/comments/doctype.
 */
export function detectImageFormat(buffer: Buffer): DetectedImage | null {
  if (!buffer || buffer.length < 4) return null;
  const b = buffer;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return FORMAT_INFO.jpeg;
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return FORMAT_INFO.png;
  }
  if (
    b.length >= 12 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return FORMAT_INFO.webp;
  }
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6))) {
    return FORMAT_INFO.gif;
  }
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') return FORMAT_INFO.avif;
    return null; // heic/heif/mp4 etc. are not accepted uploads
  }
  // SVG: skip BOM + whitespace, then allow <?xml ...?>, <!-- -->, <!DOCTYPE ...>
  let text = b.toString('utf8', 0, Math.min(b.length, 4096));
  text = text.replace(/^\uFEFF/, '').trimStart();
  for (let i = 0; i < 4; i++) {
    const prolog = text.match(/^(<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*/i);
    if (!prolog) break;
    text = text.slice(prolog[0].length);
  }
  if (/^<svg[\s>]/i.test(text)) return FORMAT_INFO.svg;
  return null;
}

function svgLooksUnsafe(buffer: Buffer): boolean {
  const text = buffer.toString('utf8');
  return (
    /<script[\s>]/i.test(text) ||
    /\son\w+\s*=/i.test(text) ||
    /(?:href|xlink:href)\s*=\s*["']\s*javascript:/i.test(text) ||
    /<foreignObject[\s>]/i.test(text)
  );
}

export type ValidateImageResult =
  | {
      ok: true;
      format: DetectedImageFormat;
      mimeType: string;
      extension: string;
      width: number | null;
      height: number | null;
      hasAlpha: boolean;
      animated: boolean;
      sizeBytes: number;
      warnings: string[];
    }
  | {
      ok: false;
      code:
        | 'empty'
        | 'too_large'
        | 'unsupported_type'
        | 'mime_mismatch'
        | 'unsafe_svg'
        | 'corrupted'
        | 'too_many_pixels';
      error: string;
    };

/**
 * Full upload validation: size cap, magic bytes, declared-mime agreement,
 * then a sharp metadata decode so truncated/corrupt files are rejected
 * before they are stored. Width/height are EXIF-orientation corrected.
 */
export async function validateImage(
  buffer: Buffer,
  filename?: string | null,
  mimeType?: string | null
): Promise<ValidateImageResult> {
  // Tolerate the (buffer, mime, filename) call order: a mime type always
  // contains '/', a filename (almost) never does.
  if (filename && filename.includes('/') && !(mimeType && mimeType.includes('/'))) {
    [filename, mimeType] = [mimeType, filename];
  }
  if (!buffer || buffer.length === 0) {
    return { ok: false, code: 'empty', error: 'File is empty.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'too_large',
      error: `File too large. Maximum allowed size is ${MAX_IMAGE_BYTES / (1024 * 1024)} MB.`,
    };
  }
  const detected = detectImageFormat(buffer);
  if (!detected) {
    return {
      ok: false,
      code: 'unsupported_type',
      error: 'Only JPEG, PNG, WebP, AVIF, GIF and SVG images are accepted.',
    };
  }
  const warnings: string[] = [];
  const declared = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (declared && declared !== 'application/octet-stream') {
    const declaredNormalized = declared === 'image/jpg' ? 'image/jpeg' : declared;
    if (declaredNormalized !== detected.mimeType) {
      return {
        ok: false,
        code: 'mime_mismatch',
        error: `File content is ${detected.mimeType} but was declared as ${declared}.`,
      };
    }
  }
  if (filename) {
    const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
    if (ext && ext !== detected.extension && !(detected.format === 'jpeg' && ext === 'jpeg')) {
      warnings.push(`Filename extension .${ext} does not match content (${detected.mimeType}).`);
    }
  }
  if (detected.format === 'svg' && svgLooksUnsafe(buffer)) {
    return {
      ok: false,
      code: 'unsafe_svg',
      error: 'SVG contains script or event handlers and was rejected.',
    };
  }

  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(buffer, { failOn: 'error', limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  } catch (err: any) {
    const message = String(err?.message || err);
    if (/pixel limit|exceeds/i.test(message)) {
      return { ok: false, code: 'too_many_pixels', error: 'Image dimensions are too large.' };
    }
    return { ok: false, code: 'corrupted', error: 'Image file is corrupted or truncated.' };
  }
  // sharp reports AVIF as 'heif'; everything else must agree with the sniff.
  const sharpFormat = meta.format === 'heif' ? 'avif' : meta.format;
  if (sharpFormat && sharpFormat !== detected.format) {
    return { ok: false, code: 'corrupted', error: 'Image file is corrupted or truncated.' };
  }
  let width = meta.width ?? null;
  let height = meta.height ?? null;
  if (detected.format !== 'svg' && (!width || !height)) {
    return { ok: false, code: 'corrupted', error: 'Image file is corrupted or truncated.' };
  }
  if (width && height && width * height > MAX_IMAGE_PIXELS) {
    return { ok: false, code: 'too_many_pixels', error: 'Image dimensions are too large.' };
  }
  // EXIF orientations 5-8 transpose the image.
  if (meta.orientation && meta.orientation >= 5 && width && height) {
    [width, height] = [height, width];
  }
  return {
    ok: true,
    format: detected.format,
    mimeType: detected.mimeType,
    extension: detected.extension,
    width,
    height,
    hasAlpha: !!meta.hasAlpha,
    animated: (meta.pages ?? 1) > 1,
    sizeBytes: buffer.length,
    warnings,
  };
}

export interface PlannedVariant {
  variant: MediaVariantName;
  maxDimension: number;
  width: number;
  height: number;
}

/**
 * Fit-inside sizing, never upscale: the larger side is capped at
 * maxDimension, aspect preserved, small originals keep their own size
 * (the variant is still generated — re-encoding to webp/avif shrinks it).
 */
export function planVariantSize(
  width: number,
  height: number,
  maxDimension: number
): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, maxDimension / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export function planVariants(width: number, height: number): PlannedVariant[] {
  return VARIANT_SPECS.map((spec) => ({
    variant: spec.variant,
    maxDimension: spec.maxDimension,
    ...planVariantSize(width, height, spec.maxDimension),
  }));
}

export interface OptimizedVariant {
  variant: MediaVariantName;
  format: MediaVariantFormat;
  width: number;
  height: number;
  size: number;
  buffer: Buffer;
}

export interface OptimizeImageResult {
  /** EXIF-orientation corrected original dimensions. */
  width: number;
  height: number;
  format: DetectedImageFormat;
  hasAlpha: boolean;
  animated: boolean;
  originalSize: number;
  variants: OptimizedVariant[];
  /** Size of the full WebP (the main optimized image), bytes. */
  optimizedSize: number;
  /** optimizedSize vs originalSize, percent saved (can be negative). */
  savingsPercent: number;
}

export interface OptimizeImageOptions {
  qualityWebp?: number;
  qualityAvif?: number;
  variants?: MediaVariantName[];
  formats?: MediaVariantFormat[];
}

/**
 * Generate thumb/listing/detail/full in WebP (q80) and AVIF (q55).
 * Transparency is preserved (both formats carry alpha; nothing is
 * flattened onto a background). EXIF rotation is baked in. Animated
 * GIF/WebP variants use the first frame — the original stays untouched
 * at /api/media/<id>. SVG is rasterized at each variant size.
 * Throws on unsupported/corrupt input; validate first for a clean error.
 */
export async function optimizeImage(
  buffer: Buffer,
  opts: OptimizeImageOptions = {}
): Promise<OptimizeImageResult> {
  const validation = await validateImage(buffer);
  if (!validation.ok) throw new Error(validation.error);
  const width = validation.width ?? 1000;
  const height = validation.height ?? 1000;
  const qualityWebp = opts.qualityWebp ?? 80;
  const qualityAvif = opts.qualityAvif ?? 55;
  const formats: MediaVariantFormat[] = opts.formats ?? ['webp', 'avif'];
  const planned = planVariants(width, height).filter(
    (p) => !opts.variants || opts.variants.includes(p.variant)
  );

  const variants: OptimizedVariant[] = [];
  // Sequential encodes: 6 parallel sharp pipelines on a 15 MB original
  // spike memory on the shop laptop for no user-visible gain.
  for (const plan of planned) {
    for (const format of formats) {
      const inputOptions: NonNullable<Parameters<typeof sharp>[1]> = {
        animated: false,
        failOn: 'error',
        limitInputPixels: MAX_IMAGE_PIXELS,
      };
      if (validation.format === 'svg' && validation.width) {
        // Rasterize the vector at (at least) the target size, not at its
        // nominal size then upscale the pixels.
        inputOptions.density = Math.min(
          600,
          Math.max(72, Math.ceil((72 * plan.width) / validation.width))
        );
      }
      let pipeline = sharp(buffer, inputOptions)
        .rotate()
        .resize({
          width: plan.width,
          height: plan.height,
          fit: 'inside',
          withoutEnlargement: true,
        });
      pipeline =
        format === 'webp'
          ? pipeline.webp({ quality: qualityWebp, effort: 4 })
          : pipeline.avif({ quality: qualityAvif, effort: 3 });
      const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
      variants.push({
        variant: plan.variant,
        format,
        width: info.width,
        height: info.height,
        size: data.length,
        buffer: data,
      });
    }
  }

  const fullWebp = variants.find((v) => v.variant === 'full' && v.format === 'webp')
    || variants.find((v) => v.variant === 'detail' && v.format === 'webp');
  const optimizedSize = fullWebp
    ? fullWebp.size
    : variants.reduce((min, v) => Math.min(min, v.size), buffer.length);
  return {
    width,
    height,
    format: validation.format,
    hasAlpha: validation.hasAlpha,
    animated: validation.animated,
    originalSize: buffer.length,
    variants,
    optimizedSize,
    savingsPercent:
      buffer.length > 0 ? Math.round((1 - optimizedSize / buffer.length) * 100) : 0,
  };
}

export type ProcessMediaResult =
  | {
      ok: true;
      id: number;
      status: 'done' | 'skipped';
      reason?: 'already_done' | 'trashed';
      variants?: Array<{ variant: string; format: string; width: number; height: number; size: number }>;
      optimizedSize?: number;
      originalSize?: number;
    }
  | { ok: false; id: number; status: 'failed' | 'not_found' | 'schema_not_ready'; error: string };

/**
 * (Re)generate and store all variants for one media file and stamp its
 * optimization_status. Retryable: 'failed' rows keep processing_error and
 * a later call (or processPendingMedia) tries again. Already-'done'
 * files are skipped unless opts.force. Never throws for a bad image —
 * the failure is recorded on the row and returned.
 */
export async function processMediaFile(
  id: number,
  opts: { force?: boolean } = {}
): Promise<ProcessMediaResult> {
  const { queryOrThrow } = await import('./db');
  const { ensureMediaSchema } = await import('./media-db');
  if (!(await ensureMediaSchema())) {
    return {
      ok: false,
      id,
      status: 'schema_not_ready',
      error: 'Media schema not ready. Run scripts/add-media-system.sql as postgres.',
    };
  }
  const rows = await queryOrThrow<any[]>(
    `SELECT id, filename, mime_type, size_bytes, data_base64,
            optimization_status, content_hash, original_size, deleted_at
       FROM media_files WHERE id = ?`,
    [id]
  );
  const file = rows?.[0];
  if (!file) return { ok: false, id, status: 'not_found', error: 'Media file not found.' };
  if (file.deleted_at && !opts.force) {
    return { ok: true, id, status: 'skipped', reason: 'trashed' };
  }
  if (
    (file.optimization_status === 'done' || file.optimization_status === 'completed') &&
    !opts.force
  ) {
    const existing = await queryOrThrow<any[]>(
      `SELECT COUNT(*) AS c FROM media_variants
        WHERE media_id = ? AND variant = 'full' AND format = 'webp'`,
      [id]
    );
    if (Number(existing?.[0]?.c || 0) > 0) {
      return { ok: true, id, status: 'skipped', reason: 'already_done' };
    }
  }

  await queryOrThrow(
    `UPDATE media_files SET optimization_status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [id]
  );
  try {
    const buffer = Buffer.from(file.data_base64, 'base64');
    const result = await optimizeImage(buffer);
    for (const v of result.variants) {
      await queryOrThrow(
        `INSERT INTO media_variants (media_id, variant, format, width, height, size_bytes, data_base64)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (media_id, variant, format) DO UPDATE SET
           width = EXCLUDED.width, height = EXCLUDED.height,
           size_bytes = EXCLUDED.size_bytes, data_base64 = EXCLUDED.data_base64,
           created_at = CURRENT_TIMESTAMP`,
        [id, v.variant, v.format, v.width, v.height, v.size, v.buffer.toString('base64')]
      );
    }
    await queryOrThrow(
      `UPDATE media_files SET
         width = ?, height = ?,
         optimization_status = 'done', processing_error = NULL,
         content_hash = COALESCE(content_hash, ?),
         original_size = COALESCE(original_size, ?),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [result.width, result.height, contentHash(buffer), buffer.length, id]
    );
    return {
      ok: true,
      id,
      status: 'done',
      variants: result.variants.map((v) => ({
        variant: v.variant,
        format: v.format,
        width: v.width,
        height: v.height,
        size: v.size,
      })),
      optimizedSize: result.optimizedSize,
      originalSize: result.originalSize,
    };
  } catch (err: any) {
    const message = String(err?.message || err).slice(0, 1000);
    await queryOrThrow(
      `UPDATE media_files SET optimization_status = 'failed', processing_error = ?,
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [message, id]
    ).catch(() => {});
    return { ok: false, id, status: 'failed', error: message };
  }
}

/**
 * Backfill/retry sweep: process up to `limit` pending or failed files,
 * oldest first, sequentially. Safe to call repeatedly.
 */
export async function processPendingMedia(
  limit = 20
): Promise<{ processed: number; done: number; failed: number; ids: number[] }> {
  const { queryOrThrow } = await import('./db');
  const { ensureMediaSchema } = await import('./media-db');
  const summary = { processed: 0, done: 0, failed: 0, ids: [] as number[] };
  if (!(await ensureMediaSchema())) return summary;
  const safeLimit = Math.min(Math.max(1, Math.floor(limit) || 20), 200);
  const rows = await queryOrThrow<any[]>(
    `SELECT mf.id FROM media_files mf
      WHERE mf.deleted_at IS NULL
        AND (
          COALESCE(mf.optimization_status, 'pending') IN ('pending', 'failed')
          OR NOT EXISTS (
            SELECT 1 FROM media_variants mv
             WHERE mv.media_id = mf.id AND mv.variant = 'full' AND mv.format = 'webp'
          )
        )
      ORDER BY mf.id ASC LIMIT ${safeLimit}`
  );
  for (const row of rows || []) {
    const result = await processMediaFile(Number(row.id), { force: true });
    summary.processed++;
    summary.ids.push(Number(row.id));
    if (result.ok && result.status === 'done') summary.done++;
    else if (!result.ok) summary.failed++;
  }
  return summary;
}

/**
 * Convert a raster data URL to a WebP data URL (server-side guard for
 * small inline uploads such as PC Builder icons). SVG and animated GIF
 * are returned unchanged; invalid input returns null.
 */
export async function convertDataUrlToWebp(
  dataUrl: string,
  maxDimension = 800
): Promise<string | null> {
  const match = String(dataUrl || '').match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  if (mime === 'image/webp' || mime === 'image/svg+xml') return dataUrl;
  const buffer = Buffer.from(match[2], 'base64');
  const validation = await validateImage(buffer, undefined, mime);
  if (!validation.ok) return null;
  if (validation.animated) return dataUrl;
  try {
    const out = await sharp(buffer, { animated: false, failOn: 'error', limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
    return `data:image/webp;base64,${out.toString('base64')}`;
  } catch {
    return null;
  }
}
