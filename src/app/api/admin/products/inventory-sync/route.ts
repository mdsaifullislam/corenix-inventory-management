import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { isInventorySynced } from '@/lib/inventory-sync-shared';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { logAudit } from '@/lib/audit';

/**
 * Toggle per-product inventory sync (single or bulk).
 * POST { ids: number[], sync: boolean }
 * Default is not synced; synced products derive In/Out of Stock from
 * sellable inventory. Manual stock_status is never overwritten.
 */
export async function POST(req: NextRequest) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const rawIds: any[] = Array.isArray(body.ids) ? body.ids : [];
    const ids: number[] = [
      ...new Set<number>(
        rawIds
          .map((n: any): number => parseInt(n, 10))
          .filter((n: number) => Number.isFinite(n) && n > 0)
      ),
    ].slice(0, 500);
    if (!ids.length || typeof body.sync !== 'boolean') {
      return NextResponse.json(
        { success: false, error: 'Provide ids (array) and sync (boolean)' },
        { status: 400 }
      );
    }
    const ready = await ensureInventorySyncColumn();
    if (!ready) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Inventory sync column is not ready yet. Run .\\scripts\\run-sql.ps1 scripts\\add-inventory-sync.sql as postgres, then restart.',
        },
        { status: 503 }
      );
    }
    const placeholders = ids.map(() => '?').join(', ');
    const rows = await query<any[]>(
      `SELECT id, slug, sync_with_inventory FROM products WHERE id IN (${placeholders})`,
      ids
    );
    const res: any = await query(
      `UPDATE products SET sync_with_inventory = ?, updated_at = NOW() WHERE id IN (${placeholders})`,
      [body.sync, ...ids]
    );
    await logAudit({
      module: 'Catalogue',
      action: body.sync ? 'Inventory Sync On' : 'Inventory Sync Off',
      recordId: ids.length === 1 ? Number(ids[0]) : null,
      newData: { ids, sync: body.sync },
    }).catch(() => undefined);
    revalidateStorefront((rows || []).map((r: any) => r.slug));
    return NextResponse.json({
      success: true,
      sync: body.sync,
      updated: res?.affectedRows ?? ids.length,
      products: (rows || []).map((r: any) => ({
        id: Number(r.id),
        sync_with_inventory: body.sync,
        was_synced: isInventorySynced(r.sync_with_inventory),
      })),
    });
  } catch (error: any) {
    console.error('Inventory sync toggle error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Server error' },
      { status: 500 }
    );
  }
}
