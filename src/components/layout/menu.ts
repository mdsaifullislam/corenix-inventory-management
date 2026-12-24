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
  History,
  Grid3x3,
  Gauge,
  Activity,
  type LucideIcon,
} from 'lucide-react';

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
  superAdminOnly?: boolean;
  purchaseAccess?: boolean;
  purchaseManageOnly?: boolean;
  financeAccess?: boolean;
  hrOrAdminOnly?: boolean;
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
      { label: 'Executive Dashboard', href: '/admin', icon: LayoutDashboard },
      {
        label: 'Products Catalogue',
        href: '/admin/products',
        icon: Package,
        children: [
          { label: 'All Products', href: '/admin/products' },
          { label: 'Add New Product', href: '/admin/products/create' },
          { label: 'Categories', href: '/admin/categories', icon: Layers },
          { label: 'Brands', href: '/admin/brands', icon: Tag },
          { label: 'Product Options', href: '/admin/options', icon: SlidersHorizontal },
          { label: 'Dynamic Attributes', href: '/admin/attributes', icon: Sliders },
          { label: 'Image Manager', href: '/admin/media', icon: Images },
        ],
      },
      { label: 'Product Reviews', href: '/admin/reviews', icon: Star },
      { label: 'Stock Notifications', href: '/admin/stock-notifications', icon: Bell },
    ],
  },
  {
    label: 'Inventory',
    items: [
      {
        label: 'Multi-Branch Inventory',
        href: '/admin/inventory',
        icon: Warehouse,
        children: [
          { label: 'Inventory', href: '/admin/inventory' },
          { label: 'Stock Transfer', href: '/admin/inventory/transfer', icon: ArrowRightLeft },
          { label: 'Branches & Locations', href: '/admin/branches', icon: Building2 },
        ],
      },
      { label: 'Stock Report', href: '/admin/stock-report', icon: ClipboardList },
      { label: 'Product History', href: '/admin/product-history', icon: History },
      {
        label: 'Purchases & Procurement',
        href: '/admin/purchases',
        icon: Truck,
        purchaseAccess: true,
        children: [
          { label: 'Purchases', href: '/admin/purchases', purchaseAccess: true },
          { label: 'Other House & Lend', href: '/admin/purchases/other-house', icon: Store, purchaseAccess: true },
          { label: 'Suppliers Management', href: '/admin/suppliers', icon: Building2, purchaseManageOnly: true },
        ],
      },
    ],
  },
  {
    label: 'Sales',
    items: [
      { label: 'Customer Orders', href: '/admin/orders', icon: ShoppingCart },
      { label: 'Abandoned Carts', href: '/admin/abandoned-carts', icon: ShoppingBasket },
      { label: 'Product Views', href: '/admin/product-views', icon: Eye },
      { label: 'Point of Sale (POS)', href: '/admin/pos', icon: Receipt },
      { label: 'Customer Complaints', href: '/admin/complaints', icon: MessageSquareWarning },
      { label: 'RMA & Service Center', href: '/admin/rma', icon: Wrench },
      { label: 'Expenses & Finance', href: '/admin/expenses', icon: DollarSign, financeAccess: true },
      { label: 'Reports & Profit Analysis', href: '/admin/reports', icon: BarChart3, financeAccess: true },
    ],
  },
  {
    label: 'Storefront',
    items: [
      {
        label: 'SEO & Landing Pages',
        href: '/admin/seo',
        icon: Search,
        children: [
          { label: 'SEO', href: '/admin/seo' },
          { label: 'Search Insights', href: '/admin/search-insights' },
          { label: 'Newsletter', href: '/admin/newsletter', icon: Mail },
          { label: 'Site Pages', href: '/admin/site-pages', icon: FileText },
        ],
      },
      { label: 'Banners & Slider', href: '/admin/banners', icon: LayoutTemplate },
      { label: 'Landing Page Products', href: '/admin/landing-products', icon: LayoutTemplate },
      { label: 'Offer Sections', href: '/admin/offers', icon: BadgePercent },
      { label: 'PC Builder', href: '/admin/pc-builder', icon: Cpu },
      { label: 'EMI Calculator', href: '/admin/emi-calculator', icon: CreditCard },
      { label: 'Site Settings', href: '/admin/settings', icon: Settings },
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
      { label: 'Users & Staff RBAC', href: '/admin/users', icon: Users, hrOrAdminOnly: true },
      { label: 'Operator Approvals', href: '/admin/approvals', icon: CheckSquare },
      { label: 'ERP Integration Sync', href: '/admin/erp', icon: RefreshCw },
      { label: 'Enterprise Audit Trail', href: '/admin/activity-log', icon: FileText, superAdminOnly: true },
      { label: 'Database Tables', href: '/admin/db-tables', icon: Database, superAdminOnly: true },
    ],
  },
];

export interface StaffRoleFlags {
  isSuperAdmin: boolean;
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
  return {
    isSuperAdmin,
    canManagePurchases,
    canAccessPurchases: canManagePurchases || isStoreManager,
    isHrOrAdmin,
  };
}

export function filterMenuByRole(groups: AdminMenuGroup[], flags: StaffRoleFlags): AdminMenuGroup[] {
  const allowed = (item: AdminMenuItem): boolean => {
    if (item.superAdminOnly && !flags.isSuperAdmin) return false;
    if (item.purchaseManageOnly && !flags.canManagePurchases) return false;
    if (item.purchaseAccess && !flags.canAccessPurchases) return false;
    if (item.financeAccess && !flags.canManagePurchases) return false;
    if (item.hrOrAdminOnly && !flags.isHrOrAdmin) return false;
    return true;
  };
  const walk = (items: AdminMenuItem[]): AdminMenuItem[] =>
    items
      .filter(allowed)
      .map((item) => (item.children ? { ...item, children: walk(item.children) } : item))
      .filter((item) => item.href || (item.children && item.children.length > 0));
  return groups
    .map((group) => ({ ...group, items: walk(group.items) }))
    .filter((group) => group.items.length > 0);
}
