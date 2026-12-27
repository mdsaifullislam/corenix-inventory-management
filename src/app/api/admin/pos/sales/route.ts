import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { getCurrentUser, isSuperAdmin , hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { ensureApprovalSchema, hasApprovalColumns } from '@/lib/approvals';

const likePattern = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`;

export async function GET(req: NextRequest) {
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

    await ensureApprovalSchema();
    const approvalColumnsReady = await hasApprovalColumns('orders', ['approval_status']);
    const { searchParams } = new URL(req.url);
    const search = searchParams.get('q')?.trim() || '';
    const requestedBranchId = searchParams.get('branchId') ? Number(searchParams.get('branchId')) : null;
    const paymentMethod = searchParams.get('paymentMethod');
    const dateRange = searchParams.get('dateRange'); // 'today' | '7days' | '30days' | 'all'
    const rawLimit = Number(searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;

    // Branch filtering
    let branchId = requestedBranchId;
    if (!isSuperAdmin(user) && user.branch_id) {
      branchId = user.branch_id;
    }

    let sql = `
      SELECT
        o.id,
        o.order_number,
        o.branch_id,
        o.customer_id,
        o.order_type,
        o.order_status,
        o.payment_status,
        ${approvalColumnsReady ? 'o.approval_status' : `'approved' AS approval_status`},
        o.payment_method,
        o.subtotal,
        o.discount_amount,
        o.tax_amount,
        o.total_amount,
        o.paid_amount,
        o.gross_profit,
        o.shipping_address_json,
        o.notes,
        o.created_by,
        o.created_at,
        b.name as branch_name,
        b.code as branch_code,
        u.name as cashier_name
      FROM orders o
      LEFT JOIN branches b ON o.branch_id = b.id
      LEFT JOIN users u ON o.created_by = u.id
      WHERE o.order_type = 'pos'
    `;

    const params: any[] = [];

    if (branchId) {
      sql += ` AND o.branch_id = ?`;
      params.push(branchId);
    }

    if (paymentMethod && paymentMethod !== 'all') {
      sql += ` AND o.payment_method = ?`;
      params.push(paymentMethod);
    }

    if (dateRange && dateRange !== 'all') {
      if (dateRange === 'today') {
        sql += ` AND DATE(o.created_at) = CURRENT_DATE`;
      } else if (dateRange === '7days') {
        sql += ` AND o.created_at >= NOW() - INTERVAL '7 days'`;
      } else if (dateRange === '30days') {
        sql += ` AND o.created_at >= NOW() - INTERVAL '30 days'`;
      }
    }

    if (search) {
      sql += ` AND (
        o.order_number ILIKE ? OR
        o.shipping_address_json ILIKE ? OR
        o.notes ILIKE ? OR
        o.id IN (
          SELECT order_id FROM order_items
          WHERE product_name ILIKE ? OR sku ILIKE ? OR serial_number ILIKE ?
        )
      )`;
      const wild = likePattern(search);
      params.push(wild, wild, wild, wild, wild, wild);
    }

    sql += ` ORDER BY o.id DESC LIMIT ?`;
    params.push(limit);

    const orders = await query<any[]>(sql, params);

    // Fetch line items for these orders
    const orderIds = orders.map((o) => o.id);
    let itemsByOrder: Record<number, any[]> = {};

    if (orderIds.length > 0) {
      const placeholders = orderIds.map(() => '?').join(',');
      const items = await query<any[]>(
        `SELECT
          oi.id,
          oi.order_id,
          oi.product_id,
          oi.product_name,
          oi.sku,
          oi.unit_price,
          oi.unit_cost,
          oi.quantity,
          oi.total_price,
          oi.total_cost,
          oi.warranty_details,
          oi.serial_number,
          oi.barcode
        FROM order_items oi
        WHERE oi.order_id IN (${placeholders})`,
        orderIds
      );

      for (const it of items) {
        if (!itemsByOrder[it.order_id]) {
          itemsByOrder[it.order_id] = [];
        }
        itemsByOrder[it.order_id].push(it);
      }
    }

    const enhancedOrders = orders.map((o) => {
      let customerInfo = {
        name: 'Walk-in Customer',
        phone: '01700000000',
        email: '',
        address: '',
      };
      try {
        if (typeof o.shipping_address_json === 'string') {
          const parsed = JSON.parse(o.shipping_address_json);
          customerInfo = {
            name: parsed.full_name || parsed.name || 'Walk-in Customer',
            phone: parsed.phone || 'N/A',
            email: parsed.email || '',
            address: parsed.address || '',
          };
        } else if (o.shipping_address_json) {
          const parsed = o.shipping_address_json;
          customerInfo = {
            name: parsed.full_name || parsed.name || 'Walk-in Customer',
            phone: parsed.phone || 'N/A',
            email: parsed.email || '',
            address: parsed.address || '',
          };
        }
      } catch {}

      return {
        ...o,
        customer: customerInfo,
        items: itemsByOrder[o.id] || [],
        subtotal: Number(o.subtotal || 0),
        discount_amount: Number(o.discount_amount || 0),
        tax_amount: Number(o.tax_amount || 0),
        total_amount: Number(o.total_amount),
        paid_amount: Number(o.paid_amount || 0),
        gross_profit: Number(o.gross_profit || 0),
      };
    });

    return NextResponse.json({
      success: true,
      orders: enhancedOrders,
    });
  } catch (error: any) {
    console.error('Fetch POS sales error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch POS sales history' }, { status: 500 });
  }
}
