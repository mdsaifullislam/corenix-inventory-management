import type { FeatureKey } from './format';

/**
 * Pure feature-toggle routing map (no DB imports, edge/client safe).
 *
 * Single source of truth for which page/API path prefixes belong to
 * which toggleable module. Used by middleware (early block), the
 * admin shell (direct-URL message) and documentation/tests. The
 * authoritative checks live server-side in feature-guard.ts (layout
 * guards + API guards), so a middleware fetch failure can never
 * re-enable a disabled module.
 *
 * Defaults: every feature ON (parseFeatureToggles treats anything
 * other than explicit `false` as on) = pre-toggle behaviour.
 * /admin/settings and the site-settings APIs are deliberately absent:
 * an admin must always be able to re-enable a module.
 */

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  pc_builder: 'PC Builder',
  compare: 'Compare',
  wishlist: 'Wishlist',
  reviews: 'Reviews',
  rma: 'RMA',
  complaint: 'Complaints',
  emi: 'EMI',
  newsletter: 'Newsletter',
  popup: 'Promotion popup',
  visitor_analytics: 'Visitor analytics',
  partner_purchasing: 'Partner purchasing',
  approvals: 'Approvals',
  offers: 'Offers',
  pos: 'Point of Sale (POS)',
};

/** Page path prefixes per feature (segment-prefix matched). */
export const FEATURE_PAGE_PREFIXES: Partial<Record<FeatureKey, string[]>> = {
  pc_builder: ['/pc-builder', '/admin/pc-builder'],
  compare: ['/compare'],
  wishlist: ['/wishlist'],
  reviews: ['/admin/reviews'],
  rma: ['/rma', '/admin/rma'],
  complaint: ['/complaint', '/admin/complaints'],
  emi: ['/emi-calculator', '/admin/emi-calculator'],
  newsletter: ['/admin/newsletter'],
  // popup has no page: display is gated in PromotionPopup/homepage.
  visitor_analytics: ['/admin/visitors', '/admin/product-views'],
  partner_purchasing: [
    '/admin/purchases/other-house',
    '/admin/reports/other-house',
    '/admin/reports/party-ledger',
  ],
  approvals: ['/admin/approvals'],
  offers: ['/offer', '/admin/offers'],
  pos: ['/admin/pos'],
};

/** API path prefixes per feature (segment-prefix matched). */
export const FEATURE_API_PREFIXES: Partial<Record<FeatureKey, string[]>> = {
  pc_builder: ['/api/pc-builder', '/api/admin/pc-builder', '/api/quote/pdf'],
  compare: ['/api/products/compare'],
  wishlist: ['/api/products/wishlist'],
  // /api/products/<id>/reviews is dynamic — matched by pattern below.
  reviews: ['/api/admin/reviews'],
  rma: ['/api/rma', '/api/admin/rma', '/api/pdf/rma-receipt'],
  complaint: ['/api/complaints', '/api/admin/complaints'],
  emi: ['/api/emi-config', '/api/admin/emi-config'],
  newsletter: ['/api/newsletter', '/api/admin/newsletter'],
  visitor_analytics: [
    '/api/analytics/pageview',
    '/api/admin/product-views',
    // /api/products/<id>/view is dynamic — matched by pattern below.
  ],
  partner_purchasing: [
    '/api/admin/purchases/other-house',
    '/api/admin/partner-houses',
  ],
  approvals: ['/api/admin/approvals'],
  offers: ['/api/admin/offer-sections'],
  pos: ['/api/admin/pos'],
};

const DYNAMIC_API_PATTERNS: Array<{ feature: FeatureKey; pattern: RegExp }> = [
  { feature: 'reviews', pattern: /^\/api\/products\/[^/]+\/reviews(?:\/|$)/ },
  { feature: 'visitor_analytics', pattern: /^\/api\/products\/[^/]+\/view(?:\/|$)/ },
];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

/**
 * The feature governing a pathname, or null when the path is not part
 * of a toggleable module. Longest prefix wins so e.g.
 * /admin/purchases/other-house (partner) beats any shorter match.
 */
export function featureForPath(pathname: string): FeatureKey | null {
  const path = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  // Never gate the re-enable path, whatever the map says.
  if (
    // Admin full-edit lives under approvals/ but is the separate Edit
    // section (admin-only, applies immediately): never toggle-gated.
    matchesPrefix(path, '/api/admin/approvals/edit') ||
    matchesPrefix(path, '/admin/settings') ||
    matchesPrefix(path, '/api/admin/site-settings') ||
    matchesPrefix(path, '/api/site-settings')
  ) {
    return null;
  }
  let best: { feature: FeatureKey; length: number } | null = null;
  const consider = (feature: FeatureKey, prefix: string) => {
    if (matchesPrefix(path, prefix) && (!best || prefix.length > best.length)) {
      best = { feature, length: prefix.length };
    }
  };
  for (const [feature, prefixes] of Object.entries(FEATURE_PAGE_PREFIXES)) {
    for (const prefix of prefixes || []) consider(feature as FeatureKey, prefix);
  }
  for (const [feature, prefixes] of Object.entries(FEATURE_API_PREFIXES)) {
    for (const prefix of prefixes || []) consider(feature as FeatureKey, prefix);
  }
  if (best) return (best as { feature: FeatureKey }).feature;
  for (const { feature, pattern } of DYNAMIC_API_PATTERNS) {
    if (pattern.test(path)) return feature;
  }
  return null;
}
