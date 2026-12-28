import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { availableQtySql } from '@/lib/branch-stock';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    // ?slim=1: dropdown callers (admin topbar on every page) need only
    // id/name/is_active — skip the staff/stock/active-order aggregates.
    if (req.nextUrl.searchParams.get('slim') === '1') {
      const branches = await query<any[]>(
        `SELECT id, name, is_active FROM branches ORDER BY id ASC`
      );
      return NextResponse.json({ success: true, branches: branches || [] });
    }
    const branches = await query<any[]>(
      `SELECT b.*,
              (SELECT COUNT(*) FROM users WHERE branch_id = b.id) as staff_count,
              (SELECT COALESCE(SUM(${availableQtySql('inventory')}), 0) FROM inventory WHERE branch_id = b.id) as total_units,
              (SELECT COUNT(*) FROM orders WHERE branch_id = b.id AND order_status IN ('pending', 'confirmed', 'processing', 'shipped')) as active_orders
       FROM branches b
       ORDER BY b.id ASC`
    );

    return NextResponse.json({ success: true, branches: branches || [] });
  } catch (error: any) {
    console.error('Fetch branches error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch branches' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const { name, code, type = 'shop', address, phone, email, isActive = true } = body;

    if (!name || !code || !address || !phone) {
      return NextResponse.json(
        { success: false, error: 'Name, Code, Address, and Phone are required.' },
        { status: 400 }
      );
    }

    const cleanCode = code.toUpperCase().trim();

    // Check duplicate code
    const existing = await queryOne<any>(`SELECT id FROM branches WHERE code = ?`, [cleanCode]);
    if (existing) {
      return NextResponse.json(
        { success: false, error: 'A location with this branch code already exists.' },
        { status: 409 }
      );
    }

    const result = await query<any>(
      `INSERT INTO branches (name, code, type, address, phone, email, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [name.trim(), cleanCode, type, address.trim(), phone.trim(), email ? email.trim() : null, isActive ? 1 : 0]
    );

    const newId = (result as any).insertId;

    await logAudit({
      module: 'branches',
      action: 'create_branch',
      recordId: newId,
      newData: { name, code: cleanCode, type, address, phone },
    });

    return NextResponse.json({ success: true, message: 'Branch location created successfully', branchId: newId });
  } catch (error: any) {
    console.error('Create branch error:', error);
    return NextResponse.json({ success: false, error: 'Failed to create branch' }, { status: 500 });
  }
}
