import { NextRequest, NextResponse } from 'next/server';
import { requireStaff, getCurrentUser, canManagePurchases } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';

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

export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const suppliers = await query<any[]>(
      `SELECT s.*,
              (SELECT COUNT(*) FROM purchase_orders WHERE supplier_id = s.id) as total_pos,
              (SELECT COALESCE(SUM(total_amount), 0) FROM purchase_orders WHERE supplier_id = s.id) as total_purchased
       FROM suppliers s
       ORDER BY s.is_active DESC, s.name ASC`
    );

    return NextResponse.json({ success: true, suppliers: suppliers || [] });
  } catch (error: any) {
    console.error('Fetch suppliers error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch suppliers' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const body = await req.json();
    const { name, code, contactPerson, phone, email, address, paymentTerms = 'Net 30', taxId } = body;

    if ([name, code, phone].some((v) => typeof v !== 'string' || !v.trim())) {
      return NextResponse.json({ success: false, error: 'Name, Code, and Phone are required.' }, { status: 400 });
    }

    const cleanCode = code.toUpperCase().trim();

    // Check duplicate code
    const existing = await queryOne<any>(`SELECT id FROM suppliers WHERE code = ?`, [cleanCode]);
    if (existing) {
      return NextResponse.json({ success: false, error: 'A supplier with this code already exists.' }, { status: 409 });
    }

    const result = await query<any>(
      `INSERT INTO suppliers (name, code, contact_person, phone, email, address, payment_terms, tax_id, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [name.trim(), cleanCode, typeof contactPerson === 'string' ? contactPerson.trim() : '', phone.trim(), typeof email === 'string' && email.trim() ? email.trim() : null, typeof address === 'string' && address.trim() ? address.trim() : null, typeof paymentTerms === 'string' && paymentTerms.trim() ? paymentTerms.trim() : 'Net 30', typeof taxId === 'string' && taxId.trim() ? taxId.trim() : null]
    );

    const newId = (result as any).insertId;

    await logAudit({
      module: 'suppliers',
      action: 'create_supplier',
      recordId: newId,
      newData: { name, code: cleanCode, contactPerson, phone },
    });

    return NextResponse.json({ success: true, message: 'Supplier registered successfully', supplierId: newId });
  } catch (error: any) {
    console.error('Create supplier error:', error);
    return NextResponse.json({ success: false, error: 'Failed to create supplier' }, { status: 500 });
  }
}
