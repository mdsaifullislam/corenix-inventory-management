import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { SITE_URL } from '@/lib/site';
import { getFeatures } from '@/lib/feature-guard';
import { filterTrueCategories, getCategoryBrandSeparation } from '@/lib/category-brand-separation';

// Regenerate at most hourly instead of 5 DB queries per crawler hit.
export const revalidate = 3600;

// Google image sitemap extension: each published product <url> also lists
// its product_images as <image:image> entries (primary first), so product
// photos are discoverable in image search. See MEDIA_SYSTEM.md § Sitemap.
// Cap per product keeps one product with a huge gallery from bloating the
// file (Google allows up to 1,000 images per URL; the catalogue is ~1–2).
const MAX_IMAGES_PER_PRODUCT = 10;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// product_images.image_url is a mix in the wild: external https URLs
// (the bulk of the Dec-2026 catalogue), /api/media/<id> library URLs and
// legacy /uploads/... paths. Image <loc> must be absolute.
function absoluteImageUrl(baseUrl: string, imageUrl: string): string {
  const url = imageUrl.trim();
  if (/^https?:\/\//i.test(url)) return url;
  return `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function GET() {
  const baseUrl = SITE_URL;
  const features = await getFeatures();

  const urls: string[] = [
    `<url><loc>${baseUrl}</loc><priority>1.0</priority><changefreq>daily</changefreq></url>`,
    `<url><loc>${baseUrl}/products</loc><priority>0.9</priority><changefreq>daily</changefreq></url>`,
    ...(features.pc_builder ? [`<url><loc>${baseUrl}/pc-builder</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>`,] : []),
    `<url><loc>${baseUrl}/ups-calculator</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>`,
    ...(features.emi ? [`<url><loc>${baseUrl}/emi-calculator</loc><priority>0.9</priority><changefreq>weekly</changefreq></url>`,] : []),
    ...(features.rma ? [`<url><loc>${baseUrl}/rma</loc><priority>0.8</priority><changefreq>weekly</changefreq></url>`,] : []),
    `<url><loc>${baseUrl}/stores</loc><priority>0.7</priority><changefreq>monthly</changefreq></url>`,
  ];

  try {
    const [products, categories, brands, seoPages] = await Promise.all([
      query<any[]>(`SELECT slug, updated_at FROM products WHERE status = 'published'`),
      query<any[]>(`SELECT id, slug, updated_at FROM categories WHERE is_active = 1`),
      query<any[]>(`SELECT slug, updated_at FROM brands WHERE is_active = 1`),
      query<any[]>(`SELECT slug, created_at FROM seo_landing_pages WHERE is_published = 1`),
    ]);

    // Product images, grouped by product slug. Isolated in its own
    // try/catch: if product_images is missing/unreadable the sitemap
    // still serves every page URL exactly as before, just without the
    // image entries — image data must never take the sitemap down.
    const imagesBySlug = new Map<string, string[]>();
    try {
      const imageRows = await query<any[]>(
        `SELECT p.slug, p.name, pi.image_url, pi.alt_text
         FROM product_images pi
         JOIN products p ON p.id = pi.product_id
         WHERE p.status = 'published'
           AND pi.image_url IS NOT NULL AND pi.image_url <> ''
         ORDER BY pi.is_primary DESC, pi.order_index ASC, pi.id ASC`
      );
      for (const row of imageRows || []) {
        if (!row?.slug || !row?.image_url) continue;
        const entries = imagesBySlug.get(row.slug) || [];
        if (entries.length >= MAX_IMAGES_PER_PRODUCT) continue;
        const title = String(row.alt_text || row.name || '').trim();
        entries.push(
          `<image:image><image:loc>${escapeXml(absoluteImageUrl(baseUrl, String(row.image_url)))}</image:loc>` +
            (title ? `<image:title>${escapeXml(title)}</image:title>` : '') +
            `</image:image>`
        );
        imagesBySlug.set(row.slug, entries);
      }
    } catch {
      // No image entries this generation; page URLs below are unaffected.
    }

    const sep = await getCategoryBrandSeparation().catch(() => null);
    for (const c of sep ? filterTrueCategories(sep, categories || []) : categories || []) {
      urls.push(`<url><loc>${escapeXml(`${baseUrl}/${c.slug}`)}</loc>${c.updated_at ? `<lastmod>${new Date(c.updated_at).toISOString()}</lastmod>` : ''}<priority>0.85</priority><changefreq>daily</changefreq></url>`);
    }

    for (const b of brands || []) {
      urls.push(`<url><loc>${escapeXml(`${baseUrl}/brand/${b.slug}`)}</loc>${b.updated_at ? `<lastmod>${new Date(b.updated_at).toISOString()}</lastmod>` : ''}<priority>0.8</priority><changefreq>weekly</changefreq></url>`);
    }

    for (const p of products || []) {
      const images = imagesBySlug.get(p.slug) || [];
      urls.push(
        `<url><loc>${escapeXml(`${baseUrl}/${p.slug}`)}</loc>` +
          `${p.updated_at ? `<lastmod>${new Date(p.updated_at).toISOString()}</lastmod>` : ''}` +
          `<priority>0.8</priority><changefreq>daily</changefreq>` +
          images.join('') +
          `</url>`
      );
    }

    for (const sp of seoPages || []) {
      urls.push(`<url><loc>${escapeXml(`${baseUrl}/${sp.slug}`)}</loc><priority>0.85</priority><changefreq>weekly</changefreq></url>`);
    }
  } catch (err) {
    // Graceful fallback if database is not reachable during build
  }

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join('\n')}
</urlset>`;

  return new NextResponse(sitemapXml, {
    headers: {
      'Content-Type': 'application/xml',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
