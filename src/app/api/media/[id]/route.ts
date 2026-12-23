import { NextRequest, NextResponse } from 'next/server';
import { getMediaFile } from '@/lib/media';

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

// Public image serving for the Image Manager library.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    return NextResponse.json({ success: false, error: 'Invalid image id' }, { status: 400 });
  }
  // ETag is deterministic per id and content is immutable: answer
  // revalidations with 304 without touching the DB or decoding base64.
  const etag = `"media-${numericId}"`;
  if (req.headers.get('if-none-match') === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  }
  const file = await getMediaFile(numericId);
  if (!file) {
    return NextResponse.json({ success: false, error: 'Image not found' }, { status: 404 });
  }
  const buffer = Buffer.from(file.data_base64, 'base64');
  const mimeType = String(file.mime_type || '').toLowerCase();
  const isInlineImage = INLINE_IMAGE_TYPES.has(mimeType);
  const isSvg = mimeType === 'image/svg+xml';
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': isInlineImage ? mimeType : 'application/octet-stream',
      'Content-Length': String(buffer.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"media-${file.id}"`,
      // SVG is XML that can carry <script>: inert inside <img>, but a
      // direct navigation to this URL would run it on the shop origin.
      // `sandbox` (no allow-scripts) neutralises that while keeping the
      // logo usable in <img>; disposition stays inline for the same reason.
      ...(isSvg
        ? {
            'Content-Security-Policy': 'sandbox',
            'Content-Disposition': 'inline',
          }
        : {}),
      ...(!isInlineImage ? { 'Content-Disposition': 'attachment' } : {}),
    },
  });
}
