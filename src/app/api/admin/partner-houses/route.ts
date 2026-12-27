import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { normName } from '@/lib/partner-invoices';
import { roundMoney } from '@/lib/partner-money';
import { ensureApprovalSchema } from '@/lib/approvals';
import {
  ensurePartyCreditDaysColumn, normalizeCreditDays, partyCode, PARTY_CREDIT_DAYS_SCRIPT,
} from '@/lib/partner-ledger';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Partner Houses directory. Stats come from partner_invoices (the invoice
// headers), grouped by whitespace-normalized house name so a spacing variant
// can never split a house's totals.

export async function GET() {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    await ensureApprovalSchema();
    // Best-effort: credit_days reads as 0 until the column exists
    // (scripts/add-party-credit-days.sql as postgres if ensure cannot).
    await ensurePartyCreditDaysColumn().catch(() => false);
    const houses = await query<any[]>(`SELECT * FROM partner_houses ORDER BY name ASC`);
    // Due is DERIVED per invoice (total - paid, clamped at 0), never the
    // stored due_amount: a drifted/overpaid header must not inflate or
    // negate a house's due. Clamp per invoice before summing, so one
    // overpaid invoice cannot offset another invoice's real due.
    const stats = await query<any[]>(`
      SELECT house_name, type,
        COUNT(*)::int AS invoices,
        COALESCE(SUM(total_amount), 0) AS total,
        COALESCE(SUM(paid_amount), 0) AS paid,
        COALESCE(SUM(GREATEST(0, total_amount - paid_amount)), 0) AS due
      FROM partner_invoices WHERE COALESCE(approval_status, 'approved') = 'approved' GROUP BY house_name, type`);

    // Accumulate, don't assign: two raw spellings that normalize to the
    // same house ("Ryans  Ltd" / "Ryans Ltd") arrive as separate GROUP BY
    // rows and must sum, or the later row silently replaces the earlier.
    const byHouse = new Map<string, any>();
    for (const s of stats || []) {
      const key = normName(s.house_name);
      if (!byHouse.has(key)) byHouse.set(key, { displayName: key });
      const entry = byHouse.get(key);
      const prev = entry[s.type] || { invoices: 0, total: 0, paid: 0, due: 0 };
      entry[s.type] = {
        invoices: prev.invoices + Number(s.invoices || 0),
        total: prev.total + Number(s.total || 0),
        paid: prev.paid + Number(s.paid || 0),
        due: prev.due + Number(s.due || 0),
      };
    }

    const merged = (houses || []).map((h: any) => {
      const st = byHouse.get(normName(h.name)) || {};
      const p = st.purchase || {};
      const s = st.sale || {};
      return {
        ...h,
        code: partyCode(h.id),
        credit_days: normalizeCreditDays(h.credit_days),
        total_purchase_invoices: Number(p.invoices || 0),
        total_purchase_amount: roundMoney(Number(p.total || 0)),
        total_purchase_paid: roundMoney(Number(p.paid || 0)),
        total_lend_due: roundMoney(Number(p.due || 0)),
        current_due: roundMoney(Number(p.due || 0)),
        total_sales_invoices: Number(s.invoices || 0),
        total_sales_amount: roundMoney(Number(s.total || 0)),
        total_sales_paid: roundMoney(Number(s.paid || 0)),
        total_sales_due: roundMoney(Number(s.due || 0)),
        total_transactions: Number(p.invoices || 0) + Number(s.invoices || 0),
      };
    });

    // Houses that appear on invoices but were never added to the directory
    // (e.g. typed into an invoice by a Store Manager, who cannot create
    // houses) still owe / are owed money — surface them flagged instead of
    // letting their totals vanish from this tab while counting in the
    // summary cards. Negative ids: no directory row to delete.
    const known = new Set((houses || []).map((h: any) => normName(h.name)));
    let syntheticId = 0;
    for (const [key, st] of byHouse) {
      if (known.has(key)) continue;
      const p = st.purchase || {};
      const s = st.sale || {};
      merged.push({
        id: --syntheticId,
        name: st.displayName,
        code: null,
        credit_days: 0,
        contact_person: null, phone: null, address: null, notes: null,
        unregistered: true,
        total_purchase_invoices: Number(p.invoices || 0),
        total_purchase_amount: roundMoney(Number(p.total || 0)),
        total_purchase_paid: roundMoney(Number(p.paid || 0)),
        total_lend_due: roundMoney(Number(p.due || 0)),
        current_due: roundMoney(Number(p.due || 0)),
        total_sales_invoices: Number(s.invoices || 0),
        total_sales_amount: roundMoney(Number(s.total || 0)),
        total_sales_paid: roundMoney(Number(s.paid || 0)),
        total_sales_due: roundMoney(Number(s.due || 0)),
        total_transactions: Number(p.invoices || 0) + Number(s.invoices || 0),
      });
    }
    merged.sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

    return NextResponse.json({ success: true, houses: merged });
  } catch (error: any) {
    console.error('Fetch partner houses error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch partner houses' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    const name = normName(body.name);
    if (!name) return NextResponse.json({ success: false, error: 'House name is required.' }, { status: 400 });
    // Column widths from the schema; a non-string field must 400, not 500
    // on .trim(). undefined/null stay allowed (nullable columns).
    const clean = (v: any, max: number, label: string) => {
      if (v == null || v === '') return { value: null as string | null };
      if (typeof v !== 'string') return { error: `${label} must be text.` };
      const t = v.trim();
      if (t.length > max) return { error: `${label} is too long (max ${max} characters).` };
      return { value: t || null };
    };
    if (name.length > 255) return NextResponse.json({ success: false, error: 'House name is too long (max 255 characters).' }, { status: 400 });
    const contact = clean(body.contactPerson ?? body.contact_person, 150, 'Contact person');
    const phone = clean(body.phone, 50, 'Phone');
    const address = clean(body.address, 2000, 'Address');
    const notes = clean(body.notes, 2000, 'Notes');
    for (const f of [contact, phone, address, notes]) {
      if ('error' in f) return NextResponse.json({ success: false, error: f.error }, { status: 400 });
    }
    // Credit allowed days for the party ledger. Absent/empty = 0 (none).
    const creditDaysRaw = body.creditDays ?? body.credit_days;
    let creditDays = 0;
    if (creditDaysRaw !== undefined && creditDaysRaw !== null && creditDaysRaw !== '') {
      creditDays = Number(creditDaysRaw);
      if (!Number.isInteger(creditDays) || creditDays < 0 || creditDays > 3650) {
        return NextResponse.json(
          { success: false, error: 'Credit days must be a whole number of days between 0 and 3650.' },
          { status: 400 }
        );
      }
    }

    const existing = await query<any[]>(`SELECT id, name FROM partner_houses`);
    if ((existing || []).some((h: any) => normName(h.name) === name)) {
      return NextResponse.json({ success: false, error: `A partner house named "${name}" already exists.` }, { status: 409 });
    }

    const hasCreditDays = await ensurePartyCreditDaysColumn().catch(() => false);
    if (!hasCreditDays && creditDays > 0) {
      // Never silently drop a value the user typed: the column needs the
      // postgres-run script first (same pattern as role menu access).
      return NextResponse.json(
        {
          success: false,
          error: `Credit days column is not ready. Run ${PARTY_CREDIT_DAYS_SCRIPT} as postgres, restart, then add the house again.`,
        },
        { status: 503 }
      );
    }
    const result: any = hasCreditDays
      ? await query(
          `INSERT INTO partner_houses (name, contact_person, phone, address, notes, credit_days) VALUES (?, ?, ?, ?, ?, ?)`,
          [name, contact.value, phone.value, address.value, notes.value, creditDays]
        )
      : await query(
          `INSERT INTO partner_houses (name, contact_person, phone, address, notes) VALUES (?, ?, ?, ?, ?)`,
          [name, contact.value, phone.value, address.value, notes.value]
        );
    return NextResponse.json({
      success: true,
      id: result.insertId,
      code: partyCode(result.insertId),
      credit_days: creditDays,
      message: 'Partner house added',
    });
  } catch (error: any) {
    console.error('Create partner house error:', error);
    return NextResponse.json({ success: false, error: 'Failed to add partner house' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ success: false, error: 'House ID is required.' }, { status: 400 });

    const house = await queryOne<any>(`SELECT * FROM partner_houses WHERE id = ?`, [id]);
    if (!house) return NextResponse.json({ success: false, error: 'House not found.' }, { status: 404 });

    const inv = await queryOne<any>(
      // btrim too: normName trims, so an invoice stored as " Ryans Ltd "
      // must still block the delete instead of being orphaned.
      `SELECT COUNT(*)::int AS c FROM partner_invoices WHERE btrim(regexp_replace(house_name, '\\s+', ' ', 'g')) = ?`,
      [normName(house.name)]
    );
    if (inv && inv.c > 0) {
      return NextResponse.json({ success: false, error: 'This house has invoices and cannot be deleted.' }, { status: 409 });
    }

    await query(`DELETE FROM partner_houses WHERE id = ?`, [id]);
    return NextResponse.json({ success: true, message: 'Partner house deleted' });
  } catch (error: any) {
    console.error('Delete partner house error:', error);
    return NextResponse.json({ success: false, error: 'Failed to delete partner house' }, { status: 500 });
  }
}
