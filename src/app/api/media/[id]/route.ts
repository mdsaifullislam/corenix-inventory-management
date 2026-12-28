import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { query } from '@/lib/db';
import { ensureSchema, probeSchema, isTrashedRow } from '../../admin/media/_shared';

// Public image serving for the Image Manager library.
//   GET /api/media/<id>                              auto WebP (full variant)
//   GET /api/media/<id>?variant=thumb|listing|detail|full resized variant
//   GET /api/media/<id>?format=webp|avif|original    converted / original
// Variants come from media_variants when the optimiser has stored them,
// otherwise they are generated on the fly with sharp from the original.
// Responses are immutable-cached for a year with an ETag; trashed files
// answer 404 so a trashed image disappears from the storefront at once.

export const dynamic = 'force-dynamic';

// media-optimize VARIANT_SPECS: thumb 300 / listing 600 / detail 1000 / full 1920.
// card/medium/large are MEDIA_SYSTEM.md-era aliases for listing/detail.
const VARIANT_WIDTHS: Record<string, number> = {
  thumb: 300,
  thumbnail: 300,
  listing: 600,
  card: 600,
  medium: 600,
  detail: 1000,
  large: 1000,
  full: 1920,
};
const VARIANT_CANONICAL: Record<string, string> = {
  thumbnail: 'thumb',
  card: 'listing',
  medium: 'listing',
  large: 'detail',
};
const FORMATS = new Set(['webp', 'avif', 'original']);
const FORMAT_MIME: Record<string, string> = { webp: 'image/webp', avif: 'image/avif' };

// Only these stored mime types are ever served inline as images. Anything
// else in the row (legacy/corrupt data) is downgraded to a download so a
// stored text/html payload can never execute on this origin.
const INLINE_IMAGE_TYPES = new Set([
  'image/webp',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

const CACHE = 'public, max-age=31536000, immutable';

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((v) => v.trim().replace(/^W\//, ''))
    .includes(etag);
}

async function serve(req: NextRequest, params: Promise<{ id: string }>, headOnly: boolean) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return NextResponse.json({ success: false, error: 'Invalid image id' }, { status: 400 });
  }
  const sp = req.nextUrl.searchParams;
  const variantRaw = (sp.get('variant') || '').toLowerCase();
  const variant = VARIANT_CANONICAL[variantRaw] || variantRaw;
  const format = (sp.get('format') || '').toLowerCase();
  if (variant && !(variant in VARIANT_WIDTHS) && variant !== 'original') {
    return NextResponse.json(
      { success: false, error: `Unknown variant "${variant}". Expected thumb, listing, detail, full or original.` },
      { status: 400 }
    );
  }
  if (format && !FORMATS.has(format)) {
    return NextResponse.json(
      { success: false, error: `Unknown format "${format}". Expected webp, avif or original.` },
      { status: 400 }
    );
  }

  await ensureSchema();
  const schema = await probeSchema();

  const extraCols = [schema.hashCol, schema.deletedAtCol, schema.trashedFlagCol, schema.statusCol, schema.updatedAtCol]
    .filter((c): c is string => Boolean(c));
  // Metadata first: ETag/304 and stored-variant hits must not drag the
  // original base64 (often MBs) out of the DB for every thumbnail.
  const rows = await query<any[]>(
    `SELECT id, filename, mime_type, size_bytes, width, height${
      extraCols.length ? `, ${[...new Set(extraCols)].join(', ')}` : ''
    } FROM media_files WHERE id = ?`,
    [numericId]
  );
  const file = rows?.[0];
  if (!file || isTrashedRow(schema, file)) {
    return NextResponse.json(
      { success: false, error: 'Image not found' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const storedMime = String(file.mime_type || '').toLowerCase();
  const isSvg = storedMime === 'image/svg+xml';
  const isGif = storedMime === 'image/gif';
  // Auto-WebP: a bare /api/media/<id> serves the full WebP variant for
  // raster uploads. Original stays available via ?format=original, and
  // clients whose Accept header rules WebP out get the original bytes.
  // SVG (vector) and GIF (possibly animated) are served as stored.
  const accept = req.headers.get('accept') || '';
  const acceptsWebp = !accept || accept.includes('image/webp') || accept.includes('*/*');
  const autoWebp = !variant && !format && !isSvg && !isGif && acceptsWebp;
  const effectiveVariant = autoWebp ? 'full' : variant;
  const effectiveFormat = autoWebp ? 'webp' : format;
  const wantsTransform =
    !isSvg && ((effectiveVariant && effectiveVariant !== 'original') || (effectiveFormat && effectiveFormat !== 'original'));

  const version =
    (schema.hashCol && file[schema.hashCol]) ||
    `${file.size_bytes || 0}-${schema.updatedAtCol ? file[schema.updatedAtCol] || '' : ''}`;
  const etag = `"media-${numericId}-${effectiveVariant || 'original'}-${effectiveFormat || 'original'}-${String(version).slice(0, 32)}"`;
  if (etagMatches(req.headers.get('if-none-match'), etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': CACHE, Vary: 'Accept' },
    });
  }

  // 1) Stored variant from the optimiser, when available.
  if (wantsTransform && schema.tables.has('media_variants') && schema.variantMediaCol && schema.variantDataCol) {
    try {
      const conditions = [`${schema.variantMediaCol} = ?`];
      const values: any[] = [numericId];
      if (schema.variantNameCol && effectiveVariant) {
        conditions.push(`${schema.variantNameCol} = ?`);
        values.push(effectiveVariant);
      }
      if (schema.variantCols.has('format')) {
        // Variant with no explicit format defaults to the stored WebP.
        conditions.push('format = ?');
        values.push(effectiveFormat && effectiveFormat !== 'original' ? effectiveFormat : 'webp');
      }
      const variantRows = await query<any[]>(
        `SELECT ${schema.variantDataCol} AS data_base64${
          schema.variantCols.has('mime_type') ? ', mime_type' : ''
        }${schema.variantCols.has('format') ? ', format' : ''}
         FROM media_variants WHERE ${conditions.join(' AND ')} LIMIT 1`,
        values
      );
      const stored = variantRows?.[0];
      if (stored?.data_base64) {
        const buffer = Buffer.from(stored.data_base64, 'base64');
        const mime =
          String(stored.mime_type || '').toLowerCase() ||
          FORMAT_MIME[String(stored.format || effectiveFormat)] ||
          'image/webp';
        return respond(buffer, mime, etag, file.filename, headOnly);
      }
    } catch {
      /* fall through to on-the-fly generation */
    }
  }

  const dataRows = await query<any[]>(
    `SELECT data_base64 FROM media_files WHERE id = ?`,
    [numericId]
  );
  if (!dataRows?.[0]?.data_base64) {
    return NextResponse.json(
      { success: false, error: 'Image data missing' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const original = Buffer.from(dataRows[0].data_base64, 'base64');

  // 2) Original bytes (legacy path, SVG, animated GIF at original size).
  if (!wantsTransform) {
    const isInlineImage = INLINE_IMAGE_TYPES.has(storedMime);
    return respond(
      original,
      isInlineImage ? storedMime : 'application/octet-stream',
      etag,
      file.filename,
      headOnly,
      { attachment: !isInlineImage, svg: isSvg }
    );
  }

  // 3) On-the-fly resize/convert.
  try {
    const width = effectiveVariant && effectiveVariant !== 'original' ? VARIANT_WIDTHS[effectiveVariant] : undefined;
    let pipeline = sharp(original, { animated: false }).rotate();
    if (width) pipeline = pipeline.resize({ width, withoutEnlargement: true, fit: 'inside' });
    let outMime: string;
    if (effectiveFormat === 'avif') {
      pipeline = pipeline.avif({ quality: 50, effort: 4 });
      outMime = 'image/avif';
    } else if (effectiveFormat === 'webp' || !effectiveFormat) {
      // A variant with no explicit format defaults to WebP.
      pipeline = pipeline.webp({ quality: 82 });
      outMime = 'image/webp';
    } else {
      // format=original with a variant: keep the stored format family.
      if (storedMime === 'image/png') { pipeline = pipeline.png(); outMime = 'image/png'; }
      else if (storedMime === 'image/avif') { pipeline = pipeline.avif({ quality: 50, effort: 4 }); outMime = 'image/avif'; }
      else { pipeline = pipeline.jpeg({ quality: 85 }); outMime = 'image/jpeg'; }
    }
    const buffer = await pipeline.toBuffer();
    return respond(buffer, outMime, etag, file.filename, headOnly);
  } catch {
    // Unreadable stored bytes: serve the original rather than 500, the
    // inline-type guard in respond() still applies via storedMime check.
    const isInlineImage = INLINE_IMAGE_TYPES.has(storedMime);
    return respond(
      original,
      isInlineImage ? storedMime : 'application/octet-stream',
      etag,
      file.filename,
      headOnly,
      { attachment: !isInlineImage, svg: isSvg }
    );
  }
}

function respond(
  buffer: Buffer,
  mimeType: string,
  etag: string,
  filename: string | null,
  headOnly: boolean,
  opts: { attachment?: boolean; svg?: boolean } = {}
) {
  const safeName = String(filename || 'image').replace(/["\r\n]/g, '');
  return new NextResponse(headOnly ? null : new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': mimeType,
      'Content-Length': String(buffer.length),
      'Cache-Control': CACHE,
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
      Vary: 'Accept',
      'Content-Disposition': `${opts.attachment ? 'attachment' : 'inline'}; filename="${safeName}"`,
      // SVG is XML that can carry <script>: inert inside <img>, but a
      // direct navigation to this URL would run it on the shop origin.
      // `sandbox` (no allow-scripts) neutralises that while keeping the
      // logo usable in <img>.
      ...(opts.svg ? { 'Content-Security-Policy': 'sandbox' } : {}),
    },
  });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return serve(req, ctx.params, false);
}

export async function HEAD(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return serve(req, ctx.params, true);
}
