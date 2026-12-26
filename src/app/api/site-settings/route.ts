import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getSiteSettings } from '@/lib/site-settings';

export const dynamic = 'force-dynamic';

export interface PublicBranch {
  id: number;
  name: string;
  address: string;
  phone: string;
  email: string;
}

// Public: the current company/site name, the editable storefront
// settings (tagline, contact, socials, popular searches, payment
// methods, newsletter copy — blank means "hide it"), and the active
// branch locations from the branches table (footer "Branch location").
// Used by client components such as the navbar, footer, product page
// WhatsApp button and POS receipts. Branch columns verified against
// src/app/api/admin/branches/route.ts (id, name, code, type, address,
// phone, email, is_active).
export async function GET() {
  const settings = await getSiteSettings();

  let branches: PublicBranch[] = [];
  try {
    const rows = await query<any[]>(
      `SELECT id, name, address, phone, email FROM branches
       WHERE COALESCE(is_active, 1) = 1
       ORDER BY CASE type WHEN 'warehouse' THEN 0 WHEN 'shop' THEN 1 WHEN 'rma_center' THEN 2 ELSE 3 END, id ASC
       LIMIT 10`
    );
    branches = (rows || [])
      .map((b) => ({
        id: Number(b.id),
        name: String(b.name || '').trim(),
        address: String(b.address || '').trim(),
        phone: String(b.phone || '').trim(),
        email: String(b.email || '').trim(),
      }))
      .filter((b) => b.name || b.address);
  } catch {
    // No branches table / unreachable DB: footer simply shows no
    // locations rather than invented addresses.
    branches = [];
  }

  return NextResponse.json(
    { success: true, name: settings.site_name, settings, branches },
    { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=120' } }
  );
}
