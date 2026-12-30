import { queryOrThrow } from '@/lib/db';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { effectiveStockStatus, isInventorySynced } from '@/lib/inventory-sync-shared';
import {
  filterEvents,
  saleProfit,
  sortEvents,
  splitSerials,
  summarizeEvents,
  type HistoryEvent,
  type HistoryFilters,
  type HistorySummary,
} from '@/lib/product-history-shared';
import { serialStatusRankSql } from '@/lib/serial-sort-shared';
import { getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';

/**
 * Product History aggregation (staff only — the API route enforces it).
 * Reads existing tables only; every source query is isolated so a missing
 * optional table (e.g. partner_invoices on an old DB) degrades to "no
 * events from that source" with a warning, never a broken page.
 */

const n = (v: any): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const nn = (v: any): number | null => (v === null || v === undefined ? null : n(v));
const iso = (v: any): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : String(v);
};

async function safe<T = any>(label: string, warnings: string[], sql: string, params: any[] = []): Promise<T[]> {
  try {
    return (await queryOrThrow<T[]>(sql, params)) || [];
  } catch (e: any) {
    warnings.push(`${label}: ${e?.message || 'unavailable'}`);
    return [];
  }
}

export interface HistoryProductMatch {
  id: number;
  name: string;
  sku: string | null;
  model: string | null;
  slug: string | null;
  status: string | null;
  image: string | null;
  stockQty: number;
  matchedSerial: string | null;
}

const PRODUCT_SELECT = `
  p.id, p.name, p.sku, p.model, p.slug, p.status,
  (SELECT pi.image_url FROM product_images pi
    WHERE pi.product_id = p.id AND length(trim(pi.image_url)) > 0
    ORDER BY pi.is_primary DESC, pi.order_index ASC LIMIT 1) AS image,
  (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty,0)),0) FROM inventory
    WHERE product_id = p.id AND branch_id <> 4) AS stock_qty`;

/** Advanced search: name / SKU / model / barcode, or a serial number. */
export async function searchHistoryProducts(q: string): Promise<HistoryProductMatch[]> {
  const term = q.trim();
  if (!term) return [];
  const like = `%${term}%`;
  const warnings: string[] = [];
  const [byText, bySerial] = await Promise.all([
    safe<any>(
      'product search',
      warnings,
      `SELECT ${PRODUCT_SELECT}, NULL AS matched_serial FROM products p
        WHERE p.name ILIKE ? OR p.sku ILIKE ? OR p.model ILIKE ? OR p.barcode ILIKE ?
        ORDER BY (lower(p.sku) = lower(?)) DESC, p.name ASC LIMIT 20`,
      [like, like, like, like, term]
    ),
    safe<any>(
      'serial search',
      warnings,
      `SELECT ${PRODUCT_SELECT}, s.serial_number AS matched_serial
         FROM (
           SELECT product_id, serial_number FROM product_serials WHERE serial_number ILIKE ?
           UNION ALL SELECT product_id, serial_number FROM other_house_purchases
             WHERE serial_number ILIKE ? AND product_id IS NOT NULL
           UNION ALL SELECT product_id, serial_number FROM other_house_sales
             WHERE serial_number ILIKE ? AND product_id IS NOT NULL
           UNION ALL SELECT product_id, serial_number FROM order_items
             WHERE serial_number ILIKE ? AND product_id IS NOT NULL
           UNION ALL SELECT product_id, serial_number FROM rma_cases
             WHERE serial_number ILIKE ? AND product_id IS NOT NULL
         ) s JOIN products p ON p.id = s.product_id
        ORDER BY (lower(s.serial_number) = lower(?)) DESC, p.name ASC LIMIT 20`,
      [like, like, like, like, like, term]
    ),
  ]);
  const seen = new Map<number, HistoryProductMatch>();
  for (const r of [...bySerial, ...byText]) {
    const prev = seen.get(r.id);
    // matched_serial may be a stored list ("SN-1, SN-2"): normalize to
    // the exact searched serial when present, else the first serial.
    if (r.matched_serial) {
      const parts = splitSerials(r.matched_serial);
      r.matched_serial =
        parts.find((s) => s.toLowerCase() === term.toLowerCase()) || parts[0] || r.matched_serial;
    }
    if (
      prev?.matchedSerial &&
      !(r.matched_serial && r.matched_serial.toLowerCase() === term.toLowerCase() &&
        prev.matchedSerial.toLowerCase() !== term.toLowerCase())
    )
      continue;
    seen.set(r.id, {
      id: r.id,
      name: r.name,
      sku: r.sku,
      model: r.model,
      slug: r.slug,
      status: r.status,
      image: r.image,
      stockQty: n(r.stock_qty),
      matchedSerial: r.matched_serial || prev?.matchedSerial || null,
    });
  }
  return [...seen.values()].slice(0, 20);
}

export interface ProductHistoryDetail {
  product: {
    id: number;
    name: string;
    sku: string | null;
    model: string | null;
    slug: string | null;
    status: string | null;
    brandName: string | null;
    categoryName: string | null;
    image: string | null;
    sellingPrice: number;
    purchaseCost: number;
    viewsCount: number;
    salesCount: number;
    manualStatus: string | null;
    synced: boolean;
    websiteStatus: string;
    customStockQty: number | null;
    createdAt: string | null;
  };
  stockByBranch: { branchId: number; branchName: string; quantity: number; reserved: number; available: number }[];
  serials: { serial: string; branchName: string | null; status: string; soldAt: string | null }[];
  events: HistoryEvent[];
  summary: HistorySummary;
  branches: { id: number; name: string }[];
  warnings: string[];
}

export async function getProductHistory(
  productId: number,
  filters: HistoryFilters = {}
): Promise<ProductHistoryDetail | null> {
  const warnings: string[] = [];
  const syncReady = await ensureInventorySyncColumn().catch(() => false);
  const syncCols = syncReady
    ? 'p.sync_with_inventory, p.custom_stock_qty,'
    : 'FALSE AS sync_with_inventory, NULL AS custom_stock_qty,';
  const rows = await safe<any>(
    'product',
    warnings,
    `SELECT p.id, p.name, p.sku, p.model, p.slug, p.status, p.stock_status, ${syncCols}
            p.category_id, p.selling_price, p.purchase_cost, p.views_count, p.sales_count, p.created_at,
            b.name AS brand_name, c.name AS category_name,
            (SELECT pi.image_url FROM product_images pi
              WHERE pi.product_id = p.id AND length(trim(pi.image_url)) > 0
              ORDER BY pi.is_primary DESC, pi.order_index ASC LIMIT 1) AS image
       FROM products p
       LEFT JOIN brands b ON b.id = p.brand_id
       LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = ?`,
    [productId]
  );
  const sep = await getCategoryBrandSeparation().catch(() => null);
  const p = withTrueCategory(sep, rows)[0];
  if (!p) return null;

  const hasApprovalColumns =
    (
      await safe<any>(
        'approval columns check',
        warnings,
        `SELECT 1 AS ok FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'partner_invoices'
            AND column_name = 'approval_status'`
      )
    ).length > 0;
  const approvedOnly = hasApprovalColumns
    ? ` AND COALESCE(pi.approval_status, 'approved') = 'approved'`
    : '';
  const poApprovedOnly = hasApprovalColumns
    ? ` AND COALESCE(po.approval_status, 'approved') <> 'rejected'
        AND NOT (po.approval_status = 'pending' AND COALESCE(po.approval_kind, '') = 'purchase_order')`
    : '';
  const hasPartnerInvoices =
    (
      await safe<any>(
        'partner invoices check',
        warnings,
        `SELECT 1 AS ok FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'partner_invoices'`
      )
    ).length > 0;

  const [
    branches,
    stock,
    serialRows,
    housePurchases,
    houseSales,
    poLines,
    orderLines,
    transfers,
    rma,
    adjustments,
  ] = await Promise.all([
    safe<any>('branches', warnings, `SELECT id, name FROM branches ORDER BY id`),
    safe<any>(
      'stock',
      warnings,
      `SELECT i.branch_id, br.name AS branch_name, i.quantity, i.reserved_qty
         FROM inventory i LEFT JOIN branches br ON br.id = i.branch_id
        WHERE i.product_id = ? ORDER BY i.branch_id`,
      [productId]
    ),
    safe<any>(
      'serials',
      warnings,
      `SELECT ps.serial_number, ps.status, ps.sold_at, br.name AS branch_name
         FROM product_serials ps LEFT JOIN branches br ON br.id = ps.branch_id
        WHERE ps.product_id = ? ORDER BY ${serialStatusRankSql('ps.status')}, ps.serial_number LIMIT 500`,
      [productId]
    ),
    safe<any>(
      'house purchases',
      warnings,
      hasPartnerInvoices
        ? `SELECT ohp.*, pi.invoice_no AS header_invoice_no, pi.paid_amount AS header_paid,
                  pi.due_amount AS header_due, pi.payment_status AS header_status,
                  br.name AS branch_name
             FROM other_house_purchases ohp
             LEFT JOIN partner_invoices pi ON pi.id = ohp.invoice_id
             LEFT JOIN branches br ON br.id = ohp.branch_id
            WHERE ohp.product_id = ?${approvedOnly} ORDER BY ohp.created_at`
        : `SELECT ohp.*, br.name AS branch_name FROM other_house_purchases ohp
             LEFT JOIN branches br ON br.id = ohp.branch_id
            WHERE ohp.product_id = ?${approvedOnly} ORDER BY ohp.created_at`,
      [productId]
    ),
    safe<any>(
      'house sales',
      warnings,
      hasPartnerInvoices
        ? `SELECT ohs.*, pi.invoice_no AS header_invoice_no, pi.paid_amount AS header_paid,
                  pi.due_amount AS header_due, pi.payment_status AS header_status,
                  br.name AS branch_name
             FROM other_house_sales ohs
             LEFT JOIN partner_invoices pi ON pi.id = ohs.invoice_id
             LEFT JOIN branches br ON br.id = ohs.branch_id
            WHERE ohs.product_id = ? ORDER BY ohs.created_at`
        : `SELECT ohs.*, br.name AS branch_name FROM other_house_sales ohs
             LEFT JOIN branches br ON br.id = ohs.branch_id
            WHERE ohs.product_id = ? ORDER BY ohs.created_at`,
      [productId]
    ),
    safe<any>(
      'purchase orders',
      warnings,
      `SELECT poi.quantity, poi.received_qty, poi.unit_cost, poi.total_cost,
              po.po_number, po.status, po.total_amount, po.paid_amount, po.branch_id,
              po.created_at, po.updated_at, s.name AS supplier_name, s.phone AS supplier_phone,
              br.name AS branch_name
         FROM purchase_order_items poi
         JOIN purchase_orders po ON po.id = poi.purchase_order_id
         LEFT JOIN suppliers s ON s.id = po.supplier_id
         LEFT JOIN branches br ON br.id = po.branch_id
        WHERE poi.product_id = ?${poApprovedOnly} ORDER BY po.created_at`,
      [productId]
    ),
    safe<any>(
      'orders',
      warnings,
      `SELECT oi.quantity, oi.unit_price, oi.unit_cost, oi.total_price, oi.serial_number,
              o.id AS order_id, o.order_number, o.order_type, o.order_status, o.payment_status,
              o.payment_method, o.total_amount, o.paid_amount, o.due_amount, o.branch_id,
              o.created_at, o.shipping_address_json,
              c.name AS customer_name, c.phone AS customer_phone, br.name AS branch_name
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN branches br ON br.id = o.branch_id
        WHERE oi.product_id = ? ORDER BY o.created_at`,
      [productId]
    ),
    safe<any>(
      'transfers',
      warnings,
      `SELECT sti.quantity, sti.received_qty, sti.serials_json,
              st.transfer_number, st.status, st.from_branch_id, st.to_branch_id,
              st.created_at, st.received_at, st.notes,
              fb.name AS from_name, tb.name AS to_name
         FROM stock_transfer_items sti
         JOIN stock_transfers st ON st.id = sti.transfer_id
         LEFT JOIN branches fb ON fb.id = st.from_branch_id
         LEFT JOIN branches tb ON tb.id = st.to_branch_id
        WHERE sti.product_id = ? ORDER BY st.created_at`,
      [productId]
    ),
    safe<any>(
      'rma',
      warnings,
      `SELECT rma_number, customer_name, customer_phone, serial_number, problem_description,
              warranty_status, status, resolution_notes, total_rma_cost, received_at, closed_at, created_at
         FROM rma_cases WHERE product_id = ? ORDER BY created_at`,
      [productId]
    ),
    safe<any>(
      'stock adjustments',
      warnings,
      `SELECT it.transaction_type, it.quantity, it.reference_type, it.reference_id,
              it.unit_cost, it.notes, it.branch_id, it.created_at, br.name AS branch_name
         FROM inventory_transactions it
         LEFT JOIN branches br ON br.id = it.branch_id
        WHERE it.product_id = ?
          AND COALESCE(it.reference_type,'') NOT IN
              ('other_house_purchase','other_house_sale','order','pos_order','purchase_order')
        ORDER BY it.created_at`,
      [productId]
    ),
  ]);

  const events: HistoryEvent[] = [];

  for (const r of housePurchases) {
    const invoiceNo = r.header_invoice_no || r.invoice_no || r.tracking_number || null;
    events.push({
      id: `hp-${r.id}`,
      type: 'house_purchase',
      date: iso(r.created_at),
      title: `Purchased from ${r.house_name || 'house'}`,
      party: r.house_name,
      partyPhone: r.house_phone,
      branchId: nn(r.branch_id),
      branchName: r.branch_name,
      quantity: n(r.quantity),
      qtyDelta: n(r.quantity),
      unitPrice: nn(r.unit_cost),
      totalAmount: nn(r.total_cost),
      paidAmount: nn(r.paid_amount),
      dueAmount: nn(r.due_amount),
      paymentStatus: r.payment_status,
      paymentMethod: r.payment_method,
      profit: null,
      serials: splitSerials(r.serial_number),
      reference: invoiceNo,
      href: invoiceNo ? `/admin/purchases/invoice-view?no=${encodeURIComponent(invoiceNo)}` : '/admin/purchases',
      status: r.status,
      notes: r.notes,
    });
  }

  for (const r of houseSales) {
    const invoiceNo = r.header_invoice_no || r.invoice_no || null;
    events.push({
      id: `hs-${r.id}`,
      type: 'house_sale',
      date: iso(r.created_at),
      title: `Sold to ${r.house_name || 'house'}`,
      party: r.house_name,
      partyPhone: r.house_phone,
      branchId: nn(r.branch_id),
      branchName: r.branch_name,
      quantity: n(r.quantity),
      qtyDelta: -n(r.quantity),
      unitPrice: nn(r.unit_price),
      totalAmount: nn(r.total_amount),
      paidAmount: nn(r.paid_amount),
      dueAmount: nn(r.due_amount),
      paymentStatus: r.payment_status,
      paymentMethod: r.payment_method,
      profit: saleProfit(r.unit_price, r.cost_price, n(r.quantity)),
      serials: splitSerials(r.serial_number),
      reference: invoiceNo,
      href: invoiceNo ? `/admin/purchases/invoice-view?no=${encodeURIComponent(invoiceNo)}` : '/admin/purchases',
      status: r.status,
      notes: r.notes,
    });
  }

  for (const r of poLines) {
    const received = n(r.received_qty);
    events.push({
      id: `po-${r.po_number}-${r.created_at}`,
      type: 'po_receipt',
      date: iso(r.updated_at || r.created_at),
      title: received > 0 ? `Received from ${r.supplier_name || 'supplier'}` : `Ordered from ${r.supplier_name || 'supplier'} (not received yet)`,
      party: r.supplier_name,
      partyPhone: r.supplier_phone,
      branchId: nn(r.branch_id),
      branchName: r.branch_name,
      quantity: received || n(r.quantity),
      qtyDelta: received,
      unitPrice: nn(r.unit_cost),
      totalAmount: nn(r.total_cost),
      paidAmount: null,
      dueAmount: null,
      paymentStatus: null,
      paymentMethod: null,
      profit: null,
      serials: [],
      reference: r.po_number,
      href: '/admin/purchases',
      status: r.status,
      notes: received > 0 && received < n(r.quantity) ? `Ordered ${n(r.quantity)}, received ${received}` : null,
    });
  }

  for (const r of orderLines) {
    let customer = r.customer_name;
    let phone = r.customer_phone;
    if (!customer && r.shipping_address_json) {
      try {
        const addr = typeof r.shipping_address_json === 'string' ? JSON.parse(r.shipping_address_json) : r.shipping_address_json;
        customer = addr?.name || addr?.full_name || null;
        phone = phone || addr?.phone || null;
      } catch { /* guest address not JSON */ }
    }
    const isPos = String(r.order_type || '').toLowerCase() === 'pos';
    events.push({
      id: `ord-${r.order_id}-${r.serial_number || ''}`,
      type: isPos ? 'pos_sale' : 'online_order',
      date: iso(r.created_at),
      title: isPos ? 'Sold at POS' : 'Online order',
      party: customer || 'Guest / walk-in',
      partyPhone: phone,
      branchId: nn(r.branch_id),
      branchName: r.branch_name,
      quantity: n(r.quantity),
      qtyDelta: -n(r.quantity),
      unitPrice: nn(r.unit_price),
      totalAmount: nn(r.total_price),
      paidAmount: nn(r.paid_amount),
      dueAmount: nn(r.due_amount),
      paymentStatus: r.payment_status,
      paymentMethod: r.payment_method,
      profit: saleProfit(r.unit_price, r.unit_cost, n(r.quantity)),
      serials: splitSerials(r.serial_number),
      reference: r.order_number,
      href: '/admin/orders',
      status: r.order_status,
      notes: null,
    });
  }

  for (const r of transfers) {
    events.push({
      id: `tr-${r.transfer_number}-${r.created_at}`,
      type: 'transfer',
      date: iso(r.received_at || r.created_at),
      title: `Transferred ${r.from_name || 'branch'} → ${r.to_name || 'branch'}`,
      party: null,
      partyPhone: null,
      branchId: nn(r.from_branch_id),
      branchName: r.from_name,
      toBranchId: nn(r.to_branch_id),
      toBranchName: r.to_name,
      quantity: n(r.quantity),
      qtyDelta: 0,
      unitPrice: null,
      totalAmount: null,
      paidAmount: null,
      dueAmount: null,
      paymentStatus: null,
      paymentMethod: null,
      profit: null,
      serials: splitSerials(r.serials_json),
      reference: r.transfer_number,
      href: '/admin/inventory/transfer',
      status: r.status,
      notes: r.notes,
    });
  }

  for (const r of rma) {
    events.push({
      id: `rma-${r.rma_number}`,
      type: 'rma',
      date: iso(r.created_at),
      title: `RMA — ${r.problem_description || 'service case'}`,
      party: r.customer_name,
      partyPhone: r.customer_phone,
      branchId: null,
      branchName: null,
      quantity: 1,
      qtyDelta: 0,
      unitPrice: null,
      totalAmount: nn(r.total_rma_cost),
      paidAmount: null,
      dueAmount: null,
      paymentStatus: r.warranty_status,
      paymentMethod: null,
      profit: null,
      serials: splitSerials(r.serial_number),
      reference: r.rma_number,
      href: '/admin/rma',
      status: r.status,
      notes: r.resolution_notes,
    });
  }

  for (const r of adjustments) {
    events.push({
      id: `adj-${r.created_at}-${r.transaction_type}-${r.quantity}`,
      type: 'adjustment',
      date: iso(r.created_at),
      title: `Stock ${String(r.transaction_type || 'adjustment').replace(/_/g, ' ')}`,
      party: null,
      partyPhone: null,
      branchId: nn(r.branch_id),
      branchName: r.branch_name,
      quantity: Math.abs(n(r.quantity)),
      qtyDelta: n(r.quantity),
      unitPrice: nn(r.unit_cost),
      totalAmount: null,
      paidAmount: null,
      dueAmount: null,
      paymentStatus: null,
      paymentMethod: null,
      profit: null,
      serials: [],
      reference: r.reference_type ? `${r.reference_type} #${r.reference_id ?? ''}` : null,
      href: '/admin/inventory',
      status: null,
      notes: r.notes,
    });
  }

  const stockByBranch = stock.map((r: any) => ({
    branchId: n(r.branch_id),
    branchName: r.branch_name || `Branch ${r.branch_id}`,
    quantity: n(r.quantity),
    reserved: n(r.reserved_qty),
    available: n(r.quantity) - n(r.reserved_qty),
  }));
  const sellable = stockByBranch
    .filter((s) => s.branchId !== 4)
    .reduce((sum, s) => sum + s.available, 0);

  const sorted = sortEvents(events);
  return {
    product: {
      id: p.id,
      name: p.name,
      sku: p.sku,
      model: p.model,
      slug: p.slug,
      status: p.status,
      brandName: p.brand_name,
      categoryName: p.category_name,
      image: p.image,
      sellingPrice: n(p.selling_price),
      purchaseCost: n(p.purchase_cost),
      viewsCount: n(p.views_count),
      salesCount: n(p.sales_count),
      manualStatus: p.stock_status,
      synced: isInventorySynced(p.sync_with_inventory),
      websiteStatus: effectiveStockStatus({
        stock_status: p.stock_status,
        sync_with_inventory: p.sync_with_inventory,
        total_stock: sellable,
      }),
      customStockQty: nn(p.custom_stock_qty),
      createdAt: iso(p.created_at),
    },
    stockByBranch,
    serials: serialRows.map((r: any) => ({
      serial: r.serial_number,
      branchName: r.branch_name,
      status: r.status,
      soldAt: iso(r.sold_at),
    })),
    events: filterEvents(sorted, filters),
    summary: summarizeEvents(sorted),
    branches: branches.map((b: any) => ({ id: b.id, name: b.name })),
    warnings,
  };
}
