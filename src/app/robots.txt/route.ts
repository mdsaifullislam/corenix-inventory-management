import { NextResponse } from 'next/server';
import { SITE_URL } from '@/lib/site';

export async function GET() {
  const baseUrl = SITE_URL;

  const content = `User-agent: *
Allow: /
Allow: /products
Allow: /brand/
Allow: /pc-builder
Allow: /ups-calculator
Allow: /emi-calculator
Allow: /search
Allow: /stores
Allow: /about

Disallow: /admin
Disallow: /admin/*
Disallow: /shop/*
Disallow: /account
Disallow: /account/*
Disallow: /cart
Disallow: /checkout
# Product/media images are served from /api/media/<id>; allow them (longer
# match wins over /api/*) so Google Images can fetch and index them.
Allow: /api/media/
Disallow: /api/*

Sitemap: ${baseUrl}/sitemap.xml
`;

  return new NextResponse(content, {
    headers: {
      'Content-Type': 'text/plain',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
