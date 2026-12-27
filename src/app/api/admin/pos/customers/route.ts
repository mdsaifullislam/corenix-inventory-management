import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { getCurrentUser , hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { isPosPlaceholderEmail } from '@/lib/pos-sale-shared';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const featureBlocked = await guardFeatureApi('pos');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    // Explicit RBAC menu selection without POS ticked = no POS API.
    if (!hasMenuAccess(user, MENU_ACCESS_GROUPS.pos)) {
      return NextResponse.json({ success: false, error: 'Forbidden: your role has no POS menu access.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();

    let sql = `
      SELECT 
        c.id,
        c.name,
        c.phone,
        c.email,
        COALESCE(c.address, ca.address_line1, '') as address,
        COALESCE(c.reward_points, 0) as reward_points,
        c.created_at
      FROM customers c
      LEFT JOIN LATERAL (
        SELECT address_line1 FROM customer_addresses
        WHERE customer_id = c.id AND is_default = 1
        ORDER BY id LIMIT 1
      ) ca ON true
    `;

    const params: any[] = [];

    if (q) {
      sql += ` WHERE (c.name ILIKE ? OR c.phone ILIKE ? OR c.email ILIKE ? OR c.address ILIKE ?) `;
      const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    sql += ` ORDER BY c.updated_at DESC, c.id DESC LIMIT 20`;

    const customers = await query<any[]>(sql, params);

    return NextResponse.json({
      success: true,
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name || '',
        phone: c.phone || '',
        // POS-created counter records carry a placeholder email; never show it.
        email: isPosPlaceholderEmail(c.email) ? '' : c.email || '',
        address: c.address || '',
        reward_points: c.reward_points || 0,
      })),
    });
  } catch (error: any) {
    console.error('Customer search error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to search customers' },
      { status: 500 }
    );
  }
}
