import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser, getCurrentCustomer, isSuperAdmin } from '@/lib/auth';
import { amountInWords } from '@/lib/quote-config';
import { formatMoney, getActiveFormat, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { getSiteSettings } from '@/lib/site-settings';
import { invoicePdfResponse, fmtPdfDateTime } from '@/lib/pdf/server';
import type { PdfTotalLine } from '@/lib/pdf/report-types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Order invoice / POS receipt PDF, loaded from the database by order id —
 * client-sent prices are never trusted.
 *
 * Access: staff (branch-checked like the POS order view), the owning
 * customer session, or a guest who supplies the phone number on the order
 * (checkout confirmation screen, right after placing the order).
 */
export async function POST(req: NextRequest) {
  try {
    setActiveFormat(formatConfigFromSettings(await getSiteSettings()));
    const body = await req.json().catch(() => null);
    const orderId = Number(body?.orderId);
    if (!orderId) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 400 });
    }

    const order = await queryOne<any>(
      `SELECT o.*, b.name AS branch_name, b.code AS branch_code,
              u.name AS cashier_name
       FROM orders o
       LEFT JOIN branches b ON o.branch_id = b.id
       LEFT JOIN users u ON o.created_by = u.id
       WHERE o.id = ?`,
      [orderId]
    );
    if (!order) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    }

    let shipping: any = {};
    try {
      shipping =
        typeof order.shipping_address_json === 'string'
          ? JSON.parse(order.shipping_address_json)
          : order.shipping_address_json || {};
    } catch {
      shipping = {};
    }

    // --- Authorization ---
    const staff = await getCurrentUser().catch(() => null);
    let allowed = false;
    if (staff) {
      allowed = isSuperAdmin(staff) || !staff.branch_id || order.branch_id === staff.branch_id;
    }
    if (!allowed) {
      const customer = await getCurrentCustomer().catch(() => null);
      if (customer && order.customer_id && Number(order.customer_id) === Number(customer.id)) {
        allowed = true;
      } else if (
        customer &&
        ((customer.phone && shipping.phone && String(shipping.phone) === String(customer.phone)) ||
          (customer.email && shipping.email &&
            String(shipping.email).toLowerCase() === String(customer.email).toLowerCase()))
      ) {
        allowed = true;
      }
    }
    if (!allowed && body?.phone && shipping.phone) {
      const digits = (v: any) => String(v).replace(/\D/g, '').slice(-11);
      allowed = digits(body.phone) !== '' && digits(body.phone) === digits(shipping.phone);
    }
    if (!allowed) {
      return NextResponse.json(
        { error: 'Please log in to view this invoice.' },
        { status: 401 }
      );
    }

    const items = await query<any[]>(
      `SELECT oi.product_name, oi.sku, oi.unit_price, oi.quantity, oi.total_price,
              oi.warranty_details, oi.serial_number,
              (SELECT r.serial_number FROM rma_cases r
                WHERE r.order_id = oi.order_id AND r.product_id = oi.product_id LIMIT 1) AS rma_serial
       FROM order_items oi
       WHERE oi.order_id = ?
       ORDER BY oi.id ASC`,
      [orderId]
    );

    const isPos = order.order_type === 'pos';
    let approvedBy: string | undefined;
    if (order.approval_reviewed_by) {
      const reviewer = await queryOne<any>('SELECT name FROM users WHERE id = ?', [
        order.approval_reviewed_by,
      ]).catch(() => null);
      approvedBy = reviewer?.name || undefined;
    } else if (!order.approval_status || order.approval_status === 'approved') {
      approvedBy = order.cashier_name || undefined;
    }
    const total = Number(order.total_amount || 0);
    const totals: PdfTotalLine[] = [
      { label: 'Subtotal', value: formatMoney(order.subtotal || total, { symbol: false, decimals: 2 }) },
    ];
    if (Number(order.shipping_fee) > 0) {
      totals.push({ label: 'Delivery Fee', value: formatMoney(order.shipping_fee, { symbol: false, decimals: 2 }) });
    }
    if (Number(order.discount_amount) > 0) {
      totals.push({ label: 'Discount', value: `− ${formatMoney(order.discount_amount, { symbol: false, decimals: 2 })}` });
    }
    if (Number(order.tax_amount) > 0) {
      totals.push({ label: `Tax / ${getActiveFormat().taxLabel}`, value: formatMoney(order.tax_amount, { symbol: false, decimals: 2 }) });
    }
    totals.push({
      label: isPos ? 'Total Amount Paid' : 'Grand Total',
      value: formatMoney(total, { symbol: false, decimals: 2 }),
      bold: true,
      green: true,
    });
    if (Number(order.due_amount) > 0) {
      totals.push({ label: 'Due', value: formatMoney(order.due_amount, { symbol: false, decimals: 2 }) });
    }

    const customerLines = [
      shipping.full_name || shipping.name || 'Valued Customer',
      ...(shipping.phone ? [`Phone: ${shipping.phone}`] : []),
      ...(shipping.email ? [`Email: ${shipping.email}`] : []),
      ...([shipping.address_line1 || shipping.address, shipping.city].filter(Boolean).length
        ? [[shipping.address_line1 || shipping.address, shipping.city].filter(Boolean).join(', ')]
        : []),
    ];

    return await invoicePdfResponse({
      title: 'Invoice',
      docNumber: String(order.order_number || orderId),
      date: fmtPdfDateTime(order.created_at),
      customerTitle: 'Customer Name',
      customerLines,
      party: {
        name: shipping.full_name || shipping.name || 'Valued Customer',
        contact: shipping.phone || undefined,
        address: [shipping.address_line1 || shipping.address, shipping.city].filter(Boolean).join(', ') || undefined,
        salesPerson: order.cashier_name || undefined,
      },
      status: order.approval_status || order.order_status || 'Approved',
      approvedBy,
      billedBy: order.cashier_name || undefined,
      challanNo: String(order.order_number || orderId),
      salesMode: Number(order.due_amount || 0) > 0 ? 'Credit' : 'Cash',
      printedBy: staff?.name || order.cashier_name || undefined,
      meta: [
        ...(order.branch_name ? [{ label: 'Branch', value: String(order.branch_name) }] : []),
        {
          label: 'Payment',
          value: `${String(order.payment_method || 'cash').replace(/_/g, ' ').toUpperCase()} (${String(order.payment_status || '').toUpperCase()})`,
        },
      ],
      items: (items || []).map((it) => ({
        name: String(it.product_name || 'Item'),
        sku: it.sku || undefined,
        serials: it.serial_number || it.rma_serial ? [String(it.serial_number || it.rma_serial)] : undefined,
        warranty: it.warranty_details || undefined,
        qty: Number(it.quantity || 1),
        unit: 'PCS',
        unitPrice: Number(it.unit_price || 0),
        discount: 0,
        total: Number(it.total_price || Number(it.unit_price || 0) * Number(it.quantity || 1)),
      })),
      totals,
      amountInWords: amountInWords(total),
      signatures: ['Received By', 'Checked By', 'Authorized By'],
      filename: `Invoice-${order.order_number || orderId}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the invoice PDF.' },
      { status: 500 }
    );
  }
}
