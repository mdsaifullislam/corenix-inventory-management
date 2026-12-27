import {
  LayoutDashboard,
  Package,
  Layers,
  Tag,
  Sliders,
  SlidersHorizontal,
  Warehouse,
  ArrowRightLeft,
  Building2,
  ShoppingCart,
  ShoppingBasket,
  Eye,
  Receipt,
  Truck,
  Store,
  Wrench,
  DollarSign,
  BarChart3,
  Search,
  Mail,
  Users,
  CheckSquare,
  RefreshCw,
  FileText,
  Database,
  LayoutTemplate,
  Cpu,
  MessageSquareWarning,
  Star,
  Settings,
  Images,
  Bell,
  BadgePercent,
  CreditCard,
  ChartArea,
  ChartLine,
  ChartColumn,
  ChartPie,
  ChartCandlestick,
  ClipboardList,
  Pencil,
  History,
  Grid3x3,
  Gauge,
  Activity,
  type LucideIcon,
} from 'lucide-react';
import type { FeatureKey } from '@/lib/format';

/**
 * Admin sidebar menu — the REAL Bytex admin sections, grouped Paces-style.
 * To add a menu item: add an entry to a group (children nest up to 3 levels).
 * Role flags mirror the previous sidebar's access rules.
 */
export interface AdminMenuItem {
  label: string;
  href?: string;
  icon?: LucideIcon;
  badge?: string;
  /** Extra search aliases (synonyms/Bangla terms) matched by sidebar search. */
  keywords?: string;
  superAdminOnly?: boolean;
  purchaseAccess?: boolean;
  purchaseManageOnly?: boolean;
  financeAccess?: boolean;
  hrOrAdminOnly?: boolean;
  /** Approvals section: Admin/Super Admin, or role ticked this menu. */
  approverOnly?: boolean;
  /** Edit section: Admin/Super Admin only — cannot be ticked for a role. */
  adminOnly?: boolean;
  /** Feature toggle governing this item: hidden when the module is off. */
  feature?: FeatureKey;
  children?: AdminMenuItem[];
}

export interface AdminMenuGroup {
  label: string;
  items: AdminMenuItem[];
}

export const ADMIN_MENU: AdminMenuGroup[] = [
  {
    label: 'Main',
    items: [
      { label: 'Executive Dashboard', href: '/admin', icon: LayoutDashboard, keywords: 'home overview summary sales today' },
      {
        label: 'Products Catalogue',
        keywords: 'product item catalogue catalog sync website stock status',
        href: '/admin/products',
        icon: Package,
        children: [
          { label: 'All Products', href: '/admin/products', keywords: 'product list item sync inventory website' },
          { label: 'Add New Product', href: '/admin/products/create', keywords: 'create new item upload' },
          { label: 'Categories', href: '/admin/categories', icon: Layers, keywords: 'category group' },
          { label: 'Brands', href: '/admin/brands', icon: Tag, keywords: 'brand manufacturer' },
          { label: 'Product Options', href: '/admin/options', icon: SlidersHorizontal, keywords: 'variant color switch option' },
          { label: 'Dynamic Attributes', href: '/admin/attributes', icon: Sliders, keywords: 'specification spec attribute field custom' },
          { label: 'Image Manager', href: '/admin/media', icon: Images, keywords: 'image photo media picture upload gallery' },
        ],
      },
      { label: 'Product Reviews', href: '/admin/reviews', feature: 'reviews', icon: Star, keywords: 'review rating feedback' },
      { label: 'Stock Notifications', href: '/admin/stock-notifications', icon: Bell, keywords: 'notify alert out of stock request' },
    ],
  },
  {
    label: 'Inventory',
    items: [
      {
        label: 'Multi-Branch Inventory',
        keywords: 'stock branch warehouse shop serial quantity challan transfer',
        href: '/admin/inventory',
        icon: Warehouse,
        children: [
          { label: 'Inventory', href: '/admin/inventory', keywords: 'stock quantity serial barcode warehouse branch available sold' },
          { label: 'Stock Transfer', href: '/admin/inventory/transfer', icon: ArrowRightLeft, keywords: 'challan transfer dispatch receive branch serial delivery note edit' },
          { label: 'Branches & Locations', href: '/admin/branches', icon: Building2, keywords: 'branch shop warehouse outlet location' },
        ],
      },
      {
        label: 'Purchases & Procurement',
        keywords: 'purchase buy house ledger invoice due payable supplier procurement challan',
        href: '/admin/purchases',
        icon: Truck,
        purchaseAccess: true,
        children: [
          { label: 'Purchases', href: '/admin/purchases', keywords: 'purchase buy invoice ledger house due payment edit', purchaseAccess: true },
          { label: 'Other House & Lend', href: '/admin/purchases/other-house', feature: 'partner_purchasing', icon: Store, keywords: 'house ledger lend due payable receivable sell to house purchase invoice payment collection', purchaseAccess: true },
          { label: 'Suppliers Management', href: '/admin/suppliers', icon: Building2, keywords: 'supplier distributor vendor', purchaseManageOnly: true },
        ],
      },
    ],
  },
  {
    label: 'Sales',
    items: [
      { label: 'Customer Orders', href: '/admin/orders', icon: ShoppingCart, keywords: 'order invoice customer sale online pos receipt print edit' },
      { label: 'Point of Sale (POS)', href: '/admin/pos', feature: 'pos', icon: Receipt, keywords: 'pos counter sale invoice receipt customer serial checkout edit' },
      { label: 'Customer Complaints', href: '/admin/complaints', feature: 'complaint', icon: MessageSquareWarning, keywords: 'complaint customer issue' },
      { label: 'RMA & Service Center', href: '/admin/rma', feature: 'rma', icon: Wrench, keywords: 'rma warranty service repair received return' },
      { label: 'Expenses & Finance', href: '/admin/expenses', icon: DollarSign, keywords: 'expense finance cost money', financeAccess: true },
    ],
  },
  {
    label: 'Reports',
    items: [
      { label: 'Sales & Profit Report', href: '/admin/reports', icon: BarChart3, keywords: 'report sales profit analysis income detailed audit', financeAccess: true },
      { label: 'Staff Sales Report', href: '/admin/reports/staff', icon: Users, keywords: 'report staff salesman sales performance who sold', financeAccess: true },
      { label: 'Branch Performance Report', href: '/admin/reports/branch', icon: Building2, keywords: 'report branch showroom performance sales', financeAccess: true },
      { label: 'Product Profit Report', href: '/admin/reports/product', icon: Package, keywords: 'report product profitability top products profit', financeAccess: true },
      { label: 'Other House Sales Report', href: '/admin/reports/other-house', feature: 'partner_purchasing', icon: Store, keywords: 'report other house lend sales party', financeAccess: true },
      { label: 'Stock Report', href: '/admin/stock-report', icon: ClipboardList, keywords: 'report stock print quantity category brand serial warehouse' },
      { label: 'Party Ledger Report', href: '/admin/reports/party-ledger', feature: 'partner_purchasing', icon: Receipt, keywords: 'report party ledger house statement due payable receivable balance', purchaseAccess: true },
      { label: 'Product History Report', href: '/admin/product-history', icon: History, keywords: 'report history serial purchased sold customer invoice transfer rma trace' },
      { label: 'Visitors Report', href: '/admin/visitors', feature: 'visitor_analytics', icon: Users, keywords: 'report visitors traffic analytics page views people visited unique session' },
      { label: 'Product Views Report', href: '/admin/product-views', feature: 'visitor_analytics', icon: Eye, keywords: 'report views visited traffic popular seen' },
      { label: 'Abandoned Carts Report', href: '/admin/abandoned-carts', icon: ShoppingBasket, keywords: 'report abandoned cart guest checkout not bought' },
    ],
  },
  {
    label: 'Storefront',
    items: [
      {
        label: 'SEO & Landing Pages',
        keywords: 'seo landing search newsletter pages',
        href: '/admin/seo',
        icon: Search,
        children: [
          { label: 'SEO', href: '/admin/seo', keywords: 'seo meta landing' },
          { label: 'Search Insights', href: '/admin/search-insights', keywords: 'search keyword zero result correction' },
          { label: 'Newsletter', href: '/admin/newsletter', feature: 'newsletter', icon: Mail, keywords: 'newsletter subscriber email' },
          { label: 'Site Pages', href: '/admin/site-pages', icon: FileText, keywords: 'page policy about terms refund privacy warranty footer' },
        ],
      },
      { label: 'Banners & Slider', href: '/admin/banners', icon: LayoutTemplate, keywords: 'banner slider hero image' },
      { label: 'Landing Page Products', href: '/admin/landing-products', icon: LayoutTemplate, keywords: 'landing home featured section' },
      { label: 'Quick Explore', href: '/admin/quick-explore', icon: LayoutTemplate, keywords: 'quick explore homepage home category cards mosaic banner section' },
      { label: 'Offer Sections', href: '/admin/offers', feature: 'offers', icon: BadgePercent, keywords: 'offer campaign discount deal sale countdown special price' },
      { label: 'PC Builder', href: '/admin/pc-builder', feature: 'pc_builder', icon: Cpu, keywords: 'pc builder build quotation quote component' },
      { label: 'EMI Calculator', href: '/admin/emi-calculator', feature: 'emi', icon: CreditCard, keywords: 'emi installment bank card monthly charge' },
      { label: 'Site Settings', href: '/admin/settings', icon: Settings, keywords: 'settings site name logo phone footer' },
    ],
  },
  {
    label: 'Charts',
    items: [
      {
        label: 'Apex Charts',
        icon: ChartArea,
        children: [
          { label: 'Area', href: '/admin/charts/apex/area', icon: ChartArea },
          { label: 'Line', href: '/admin/charts/apex/line', icon: ChartLine },
          { label: 'Bar', href: '/admin/charts/apex/bar', icon: ChartColumn },
          { label: 'Column', href: '/admin/charts/apex/column', icon: ChartColumn },
          { label: 'Mixed', href: '/admin/charts/apex/mixed', icon: Activity },
          { label: 'Pie / Donut', href: '/admin/charts/apex/pie', icon: ChartPie },
          { label: 'Radial Bar', href: '/admin/charts/apex/radialbar', icon: Gauge },
          { label: 'Heatmap', href: '/admin/charts/apex/heatmap', icon: Grid3x3 },
          { label: 'Candlestick', href: '/admin/charts/apex/candlestick', icon: ChartCandlestick },
          { label: 'Sparklines', href: '/admin/charts/apex/sparklines', icon: Activity },
        ],
      },
    ],
  },
  {
    label: 'System',
    items: [
      { label: 'Users & Staff RBAC', href: '/admin/users', icon: Users, keywords: 'user staff role permission login edit', hrOrAdminOnly: true },
      {
        label: 'Edit',
        icon: Pencil,
        keywords: 'edit change correct fix record',
        adminOnly: true,
        children: [
          { label: 'Edit Purchases', href: '/admin/edit/purchases', icon: Truck, keywords: 'edit purchase invoice house price', adminOnly: true },
          { label: 'Edit Sales', href: '/admin/edit/sales', icon: ShoppingCart, keywords: 'edit sale pos sell house invoice customer discount', adminOnly: true },
          { label: 'Edit Transfers', href: '/admin/edit/transfers', icon: ArrowRightLeft, keywords: 'edit transfer challan branch quantity', adminOnly: true },
          { label: 'Edit Users', href: '/admin/edit/users', icon: Users, keywords: 'edit user staff role branch phone', adminOnly: true },
          { label: 'Edit Products', href: '/admin/edit/products', icon: Package, keywords: 'edit product price stock name sku', adminOnly: true },
        ],
      },
      {
        label: 'Approvals',
        feature: 'approvals',
        icon: CheckSquare,
        keywords: 'approval approve pending purchase transfer sales users',
        approverOnly: true,
        children: [
          { label: 'Purchase Approvals', href: '/admin/approvals/purchase', feature: 'approvals', icon: CheckSquare, keywords: 'approval approve purchase pending operator po purchase order edit', approverOnly: true },
          { label: 'Transfer Approvals', href: '/admin/approvals/transfer', feature: 'approvals', icon: ArrowRightLeft, keywords: 'approval approve transfer pending challan stock move edit', approverOnly: true },
          { label: 'Sales Approvals', href: '/admin/approvals/sales', feature: 'approvals', icon: CheckSquare, keywords: 'approval approve sales pos sell house pending edit', approverOnly: true },
          { label: 'Users Approvals', href: '/admin/approvals/users', feature: 'approvals', icon: Users, keywords: 'approval approve new user staff pending edit', approverOnly: true },
        ],
      },
      { label: 'ERP Integration Sync', href: '/admin/erp', icon: RefreshCw, keywords: 'erp sync integration' },
      { label: 'Enterprise Audit Trail', href: '/admin/activity-log', icon: FileText, keywords: 'audit log activity history', superAdminOnly: true },
      { label: 'Database Tables', href: '/admin/db-tables', icon: Database, keywords: 'database table db pgadmin data', superAdminOnly: true },
    ],
  },
];

export interface StaffRoleFlags {
  isSuperAdmin: boolean;
  isAdmin: boolean;
  canManagePurchases: boolean;
  canAccessPurchases: boolean;
  isHrOrAdmin: boolean;
}

export function roleFlagsFromUser(user: {
  role_name?: string;
  role_slug?: string;
  role_id?: number;
} | null): StaffRoleFlags {
  const roleSlug = (user?.role_slug || '').toLowerCase().replace(/_/g, '-');
  const roleName = (user?.role_name || '').toLowerCase();
  const isSuperAdmin = Boolean(
    user &&
      (roleSlug === 'super-admin' ||
        roleSlug === 'superadmin' ||
        roleName.includes('super admin') ||
        user.role_id === 1)
  );
  const canManagePurchases = Boolean(
    isSuperAdmin ||
      roleSlug === 'admin' ||
      roleSlug === 'accounts-manager' ||
      roleSlug === 'account-manager' ||
      roleSlug === 'hr' ||
      roleSlug === 'hr-manager' ||
      roleSlug === 'purchase-manager' ||
      roleName.includes('account') ||
      roleName.includes('admin') ||
      roleName.includes('hr') ||
      roleName.includes('purchase manager')
  );
  const isStoreManager = Boolean(
    roleSlug === 'shop-manager' ||
      roleSlug === 'store-manager' ||
      roleName.includes('shop manager') ||
      roleName.includes('store manager')
  );
  const isHrOrAdmin = Boolean(
    isSuperAdmin ||
      roleSlug === 'admin' ||
      roleSlug === 'hr' ||
      roleSlug === 'hr-manager' ||
      roleName.includes('admin') ||
      roleName.includes('hr')
  );
  const isAdmin = Boolean(
    isSuperAdmin || roleSlug === 'admin' || roleName.trim() === 'admin'
  );
  return {
    isSuperAdmin,
    isAdmin,
    canManagePurchases,
    canAccessPurchases: canManagePurchases || isStoreManager,
    isHrOrAdmin,
  };
}

/** Every menu href in the tree (deduped, menu order). */
export const ALL_MENU_HREFS: string[] = (() => {
  const hrefs: string[] = [];
  const walk = (items: AdminMenuItem[]) => {
    for (const item of items) {
      if (item.href && !hrefs.includes(item.href)) hrefs.push(item.href);
      if (item.children) walk(item.children);
    }
  };
  ADMIN_MENU.forEach((group) => walk(group.items));
  return hrefs;
})();

/** An item's own href plus every descendant href (for checkbox trees). */
export function menuSubtreeHrefs(item: AdminMenuItem): string[] {
  const hrefs: string[] = [];
  const walk = (node: AdminMenuItem) => {
    if (node.href && !hrefs.includes(node.href)) hrefs.push(node.href);
    (node.children || []).forEach(walk);
  };
  walk(item);
  return hrefs;
}

export function filterMenuByRole(
  groups: AdminMenuGroup[],
  flags: StaffRoleFlags,
  menuAccess?: string[] | null,
  features?: Partial<Record<FeatureKey, boolean>>
): AdminMenuGroup[] {
  // Explicit RBAC menu selection (roles.menu_access) is the authority
  // for what the sidebar shows — ticking Purchases for a custom role
  // really grants it. Super-Admin-only sections stay super-only, and
  // sensitive APIs keep their own server-side role checks. Roles with
  // no selection stored (null) keep the legacy flag rules, so existing
  // staff see exactly what they saw before.
  const restricted = !flags.isSuperAdmin && Array.isArray(menuAccess);
  // Legacy combined Approvals tick grants both split sections.
  const accessSet = new Set(menuAccess || []);
  if (accessSet.delete('/admin/approvals')) {
    accessSet.add('/admin/approvals/purchase');
    accessSet.add('/admin/approvals/transfer');
  }
  const allowed = (item: AdminMenuItem): boolean => {
    // Feature toggle off hides the module for every role (incl. Super
    // Admin); Site Settings stays visible so it can be re-enabled.
    if (item.feature && features && features[item.feature] === false) return false;
    if (item.superAdminOnly && !flags.isSuperAdmin) return false;
    if (item.adminOnly && !flags.isAdmin) return false;
    if (restricted) return true; // href check happens in walk()
    if (item.purchaseManageOnly && !flags.canManagePurchases) return false;
    if (item.purchaseAccess && !flags.canAccessPurchases) return false;
    if (item.financeAccess && !flags.canManagePurchases) return false;
    if (item.hrOrAdminOnly && !flags.isHrOrAdmin) return false;
    if (item.approverOnly && !flags.isAdmin && !restricted) return false;
    return true;
  };
  const walk = (items: AdminMenuItem[]): AdminMenuItem[] =>
    items
      .filter(allowed)
      .map((item) => (item.children ? { ...item, children: walk(item.children) } : item))
      .filter((item) => {
        const hasVisibleChildren = Boolean(item.children && item.children.length > 0);
        if (restricted) {
          // Keep a parent when any child is ticked, even if the
          // parent's own href was not ticked separately.
          return hasVisibleChildren || Boolean(item.href && accessSet.has(item.href)) || Boolean(item.approverOnly && flags.isAdmin) || Boolean(item.adminOnly && flags.isAdmin);
        }
        return Boolean(item.href) || hasVisibleChildren;
      });
  return groups
    .map((group) => ({ ...group, items: walk(group.items) }))
    .filter((group) => group.items.length > 0);
}
