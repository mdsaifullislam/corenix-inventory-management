import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { ensureNewsletterTable } from '@/lib/newsletter';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('newsletter');
  if (featureBlocked) return featureBlocked;
  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: false, error: 'Enter a valid email address.' }, { status: 400 });
    }
    await ensureNewsletterTable();
    await query(
      `INSERT INTO newsletter_subscribers (email) VALUES (?) ON CONFLICT (email) DO NOTHING`,
      [email]
    );
    return NextResponse.json({ success: true, message: 'Subscribed successfully.' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Subscription failed.' },
      { status: 500 }
    );
  }
}
