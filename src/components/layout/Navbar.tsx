'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSiteName } from '@/components/SiteNameProvider';
import OptimizedImage from '@/components/OptimizedImage';
import { useRouter } from 'next/navigation';
import {
  Search,
  ShoppingCart,
  User,
  ShieldCheck,
  ChevronDown,
  Layers,
  Menu,
  X,
  Calculator,
  BatteryCharging,
  CreditCard,
  BadgePercent,
  ArrowLeftRight,
  Heart
} from 'lucide-react';
import { useFeatures } from '@/components/FeatureProvider';
import { getCompareIds, onCompareChanged } from '@/lib/compare-store';
import { getWishlistIds, onWishlistChanged } from '@/lib/wishlist-store';
import CategoryNav from '@/components/layout/CategoryNav';
import { useMenu } from '@/components/MenuProvider';
import { useCart } from '@/context/CartContext';
import { effectivePrice, formatTaka } from '@/lib/pricing';
import {
  readRecentProducts,
  clearRecentProducts,
  type RecentProduct,
} from '@/lib/recent-products';
import { useEmiConfig } from '@/components/EmiConfigProvider';
import { hasZeroChargeEmi } from '@/lib/emi-config-shared';

export default function Navbar() {
  const MEGA_CATEGORIES = useMenu();
  const siteName = useSiteName();
  // Header EMI links follow Admin → EMI Calculator on/off + banks.
  const emiConfig = useEmiConfig();
  const emiShown = emiConfig.settings.enabled && emiConfig.banks.some((b) => b.enabled);
  const emiZero = hasZeroChargeEmi(emiConfig);
  const router = useRouter();
  const { cartCount } = useCart();
  const [compareCount, setCompareCount] = useState(0);
  useEffect(() => {
    setCompareCount(getCompareIds().length);
    return onCompareChanged((ids) => setCompareCount(ids.length));
  }, []);
  const [wishlistCount, setWishlistCount] = useState(0);
  useEffect(() => {
    setWishlistCount(getWishlistIds().length);
    return onWishlistChanged((ids) => setWishlistCount(ids.length));
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [suggestions, setSuggestions] = useState<Array<{
    id?: number;
    text: string;
    type: string;
    slug: string;
    image?: string;
    price?: number;
    discount_price?: number;
    sku?: string;
    category?: string;
    brand?: string;
  }>>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [didYouMean, setDidYouMean] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [recentProducts, setRecentProducts] = useState<RecentProduct[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [expandedMobileCat, setExpandedMobileCat] = useState<string | null>(null);
  // expandedMobileSubs = "+N more" (every brand); collapsedMobileSubs =
  // chevron collapse (hide brand chips). Brands show by default.
  const [expandedMobileSubs, setExpandedMobileSubs] = useState<Set<string>>(new Set());
  const [collapsedMobileSubs, setCollapsedMobileSubs] = useState<Set<string>>(new Set());
  const toggleMobileSubBrands = (key: string) =>
    setExpandedMobileSubs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleMobileSubCollapsed = (key: string) => {
    setCollapsedMobileSubs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setExpandedMobileSubs((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  // Dedupe + alphabetise each subcategory's brand chips once per menu
  // tree while the drawer is open, instead of re-sorting every expanded
  // group on each drawer toggle render. Closed drawer = no work.
  const mobileBrandsBySub = useMemo(() => {
    const map = new Map<string, Array<{ name: string; slug: string; href?: string }>>();
    if (!isMobileMenuOpen) return map;
    for (const cat of MEGA_CATEGORIES) {
      const subItems = cat.columns ? cat.columns.flat() : cat.items || [];
      subItems.forEach((sub, subIdx) => {
        const seen = new Set<string>();
        map.set(
          `${cat.slug}:${sub.slug}-${subIdx}`,
          (sub.children || [])
            .filter((child) => {
              const key = `${child.href || child.slug}|${child.name.toLowerCase()}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            })
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      });
    }
    return map;
  }, [isMobileMenuOpen, MEGA_CATEGORIES]);
  const [session, setSession] = useState<{ authenticated: boolean; userType: 'staff' | 'customer' | null; user: any | null }>({
    authenticated: false,
    userType: null,
    user: null,
  });
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Instant hydrate from session storage to eliminate perceived auth latency
    try {
      const cached = sessionStorage.getItem('corenix_user_session');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.authenticated) setSession(parsed);
      }
    } catch {}

    const loadSession = () => {
      fetch('/api/auth/me')
        .then((res) => res.json())
        .then((data) => {
          if (data.authenticated) {
            setSession(data);
            try {
              sessionStorage.setItem('corenix_user_session', JSON.stringify(data));
            } catch {}
          } else {
            setSession({ authenticated: false, userType: null, user: null });
            try {
              sessionStorage.removeItem('corenix_user_session');
            } catch {}
          }
        })
        .catch(() => {});
    };
    loadSession();
    // Login/logout happen client-side without a full reload; refresh
    // the navbar identity from this event instead of router.refresh()
    // on the login page (which stalled the post-login redirect).
    window.addEventListener('corenix:auth-changed', loadSession);
    return () => window.removeEventListener('corenix:auth-changed', loadSession);
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('bytex_recent_searches') || '[]');
      if (Array.isArray(saved)) setRecentSearches(saved.filter((x) => typeof x === 'string').slice(0, 6));
    } catch {}
    setRecentProducts(readRecentProducts());
    const onRecent = () => setRecentProducts(readRecentProducts());
    window.addEventListener('bytex:recent-products', onRecent);
    return () => window.removeEventListener('bytex:recent-products', onRecent);
  }, []);

  // Live price + stock status for recently viewed products, refreshed
  // each time the empty search box is focused. Snapshot is the fallback.
  useEffect(() => {
    if (!searchFocused || searchQuery.trim() || recentProducts.length === 0) return;
    const controller = new AbortController();
    fetch(`/api/products/recent?ids=${recentProducts.map((p) => p.id).join(',')}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.products?.length) return;
        const live = new Map(data.products.map((p: RecentProduct) => [p.id, p]));
        setRecentProducts((prev) =>
          prev
            .map((p) => {
              const fresh = live.get(p.id);
              return fresh ? { ...p, ...fresh } : p;
            })
            .filter((p) => live.has(p.id))
        );
      })
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchFocused]);

  const rememberSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try { localStorage.setItem('bytex_recent_searches', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const highlightMatch = (text: string) => {
    const q = searchQuery.trim();
    if (q.length < 2) return text;
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return text;
    return (
      <>
        {text.slice(0, idx)}
        <mark className="bg-brand-100 dark:bg-brand-500/30 text-inherit rounded-sm px-0.5">{text.slice(idx, idx + q.length)}</mark>
        {text.slice(idx + q.length)}
      </>
    );
  };

  // Autocomplete debounced search
  useEffect(() => {
    if (!searchQuery.trim() || searchQuery.length < 2) {
      setSuggestions([]);
      setDidYouMean(null);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search/suggestions?q=${encodeURIComponent(searchQuery)}`, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          setSuggestions(data.suggestions || []);
          setDidYouMean(data.didYouMean || null);
          setActiveIndex(-1);
          setShowSuggestions(true);
        }
      } catch (err) {
        // Aborted (newer keystroke) or network error — ignore
      }
    }, 200);

    return () => { clearTimeout(timer); controller.abort(); };
  }, [searchQuery]);

  // Click outside to close autocomplete and tools dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
      if (toolsRef.current && !toolsRef.current.contains(event.target as Node)) {
        setIsToolsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    if (activeIndex >= 0 && suggestions[activeIndex]) {
      setShowSuggestions(false);
      router.push(suggestions[activeIndex].slug);
      return;
    }
    rememberSearch(searchQuery);
    setShowSuggestions(false);
    router.push(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setShowSuggestions(true);
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp' && suggestions.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
      setActiveIndex(-1);
    }
  };

  // Popular-search chips come from Admin → Site Settings
  // (popular_searches, comma-separated); this list is only the
  // pre-fetch fallback mirroring the seed default. Blank in admin
  // hides the chips.
  const features = useFeatures();
  const [popularSearches, setPopularSearches] = useState<string[]>([
    'RTX 5060', 'Gaming Laptop', 'DDR5 RAM', 'SSD', 'Monitor', 'Keyboard',
  ]);
  // The chips only appear in the no-matches dropdown, so fetching all
  // site settings (+ branches) on every page mount — duplicating the
  // footer's identical request in the same tick — was pure contention
  // with the hero. Load once on first search focus instead; the seed
  // defaults above cover the dropdown until it lands, exactly as they
  // covered it until the mount fetch landed before.
  const popularSearchesRequested = useRef(false);
  const loadPopularSearches = () => {
    if (popularSearchesRequested.current) return;
    popularSearchesRequested.current = true;
    fetch('/api/site-settings')
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.settings) {
          setPopularSearches(
            String(d.settings.popular_searches || '')
              .split(',')
              .map((term: string) => term.trim())
              .filter(Boolean)
          );
        }
      })
      .catch(() => undefined);
  };

  // Scroll behaviour (lg+): the header sticks at -60px, exactly the
  // main row's height, so scrolling down slides the logo/search/
  // actions row off the top and only the product categories bar
  // stays stuck to the top of the screen. Scrolling back to the top
  // brings the main row back. Mobile keeps the full header stuck
  // (the categories bar is desktop-only; the hamburger lives in the
  // main row). The main row height below must stay 60px at lg+.
  return (
    <header className="sticky top-0 z-50 bg-white/95 dark:bg-navy-950/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 transition-colors lg:-top-[60px]">
      {/* Main navigation row */}
      <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-3 lg:h-[60px] lg:py-0 flex items-center justify-between gap-4 lg:gap-3 xl:gap-4">
        {/* Brand Name */}
        <Link href="/" className="flex items-center group flex-shrink-0">
          <span className="text-2xl sm:text-3xl lg:text-2xl xl:text-[28px] 2xl:text-3xl font-black tracking-tight text-slate-950 dark:text-white transition-colors">
            {siteName}
          </span>
        </Link>

        {/* Global Search Bar with Live Suggestions */}
        <div className="flex-1 max-w-2xl relative" ref={searchRef}>
          <form onSubmit={handleSearchSubmit} className="relative">
            <input
              type="text"
              role="combobox"
              aria-expanded={showSuggestions}
              aria-controls="search-suggestions-listbox"
              aria-activedescendant={activeIndex >= 0 ? `search-suggestion-${activeIndex}` : undefined}
              aria-autocomplete="list"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              onFocus={() => { setSearchFocused(true); loadPopularSearches(); if (searchQuery.length >= 2) setShowSuggestions(true); }}
              onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
              placeholder="Search RTX 5060, Core i7, DDR5 RAM, Gaming Laptops, SKU..."
              className="w-full bg-slate-100/90 dark:bg-navy-900/90 border border-slate-200 dark:border-slate-700/80 focus:border-brand-500 dark:focus:border-brand-500 focus:bg-white dark:focus:bg-navy-900 focus:ring-2 focus:ring-brand-500/20 dark:focus:ring-brand-500/20 rounded-md px-4 py-2.5 lg:py-2 pl-11 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 transition-all outline-none"
            />
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
            <button
              type="submit"
              className="absolute right-2 top-2 px-3.5 py-1 bg-brand-700 hover:bg-brand-600 active:bg-brand-800 focus-visible:ring-2 focus-visible:ring-brand-400 text-white text-xs font-bold rounded-md transition-colors"
            >
              Search
            </button>
          </form>

          {/* Autocomplete Suggestions Dropdown */}
          {((showSuggestions && searchQuery.trim().length >= 2) ||
            (searchFocused && !searchQuery.trim() && (recentProducts.length > 0 || recentSearches.length > 0))) && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg overflow-hidden z-50 animate-fadeIn">
              <div className="p-2.5 px-3.5 border-b border-slate-100 dark:border-slate-800 text-xs font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between bg-slate-50/70 dark:bg-navy-950/50">
                <span className="flex items-center gap-1.5">
                  <span>{searchQuery.trim() ? 'Instant Suggestions' : recentProducts.length > 0 ? 'Recently Viewed' : 'Recent Searches'}</span>
                </span>
                {!searchQuery.trim() && recentProducts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => { clearRecentProducts(); setRecentProducts([]); }}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 font-semibold text-[10px]"
                  >
                    Clear
                  </button>
                ) : (
                  <span className="text-brand-600 dark:text-brand-400 font-semibold text-[10px]">Press Enter for full search</span>
                )}
              </div>
              {!searchQuery.trim() && (recentProducts.length > 0 || recentSearches.length > 0) ? (
                <div className="max-h-[26rem] overflow-y-auto">
                  {recentProducts.length > 0 && (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {recentProducts.map((p) => {
                        const status = p.stockStatus || 'In Stock';
                        const inStock = status === 'In Stock';
                        const out = status === 'Out Of Stock' || status === 'Out of Stock';
                        return (
                          <li key={p.id} className="flex items-center hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors">
                            <Link
                              href={`/${p.slug}`}
                              onClick={() => setShowSuggestions(false)}
                              className="px-3.5 py-2 flex items-center gap-3 flex-1 min-w-0"
                            >
                              <span className="w-10 h-10 rounded-md bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 p-1 flex-shrink-0 flex items-center justify-center overflow-hidden">
                                {p.image ? (
                                  <OptimizedImage src={p.image} alt={p.name} width={40} height={40} sizes="40px" className="w-full h-full object-contain" />
                                ) : (
                                  <Search className="w-4 h-4 text-slate-300" />
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{p.name}</span>
                                <span className="flex items-center gap-2 mt-0.5">
                                  <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${inStock ? 'text-brand-700 dark:text-brand-400' : out ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${inStock ? 'bg-brand-600' : out ? 'bg-red-500' : 'bg-amber-500'}`} />
                                    {out ? 'Out of Stock' : status}
                                  </span>
                                  {p.price ? (
                                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">{formatTaka(p.price)}</span>
                                  ) : (
                                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Call for Price</span>
                                  )}
                                </span>
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {recentSearches.length > 0 && (
                    <>
                      {recentProducts.length > 0 && (
                        <div className="px-3.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Recent Searches</div>
                      )}
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {recentSearches.map((term) => (
                          <li key={term}>
                            <button
                              type="button"
                              onClick={() => { setSearchQuery(term); router.push(`/search?q=${encodeURIComponent(term)}`); }}
                              className="w-full text-left px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 transition-colors"
                            >
                              <Search className="w-3.5 h-3.5 text-slate-400" /> {term}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              ) : suggestions.length === 0 ? (
                <div className="p-4 space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No matches for &ldquo;{searchQuery.trim()}&rdquo;.
                    {didYouMean && (
                      <> Did you mean{' '}
                        <button type="button" className="font-bold text-brand-600 dark:text-brand-400 hover:underline"
                          onClick={() => { setSearchQuery(didYouMean); router.push(`/search?q=${encodeURIComponent(didYouMean)}`); }}>
                          {didYouMean}
                        </button>?</>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {popularSearches.map((term) => (
                      <button key={term} type="button"
                        onClick={() => { setSearchQuery(term); router.push(`/search?q=${encodeURIComponent(term)}`); }}
                        className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 transition-colors">
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
              <ul id="search-suggestions-listbox" role="listbox" className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                {suggestions.map((item, idx) => (
                  <li key={idx} id={`search-suggestion-${idx}`} role="option" aria-selected={idx === activeIndex} className={`flex items-center hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-colors ${idx === activeIndex ? 'bg-slate-50 dark:bg-slate-800/80' : ''}`}>
                    <Link
                      href={item.slug}
                      onClick={() => setShowSuggestions(false)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="px-3.5 py-2.5 flex items-center justify-between group gap-3 flex-1 min-w-0"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {item.type === 'product' && (
                          <div className="w-11 h-11 rounded-lg bg-white dark:bg-navy-950 border border-slate-200/90 dark:border-slate-800 p-1 flex-shrink-0 flex items-center justify-center overflow-hidden">
                            <OptimizedImage
                              src={item.image || '/logo-icon.png'}
                              alt={item.text}
                              width={44}
                              height={44}
                              sizes="44px"
                              className="w-full h-full object-contain"
                            />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              item.type === 'product' ? 'bg-brand-50 text-brand-700 border border-brand-200 dark:bg-brand-500/10 dark:text-brand-300 dark:border-brand-500/30' :
                              item.type === 'category' ? 'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700' :
                              'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                            }`}>
                              {item.type}
                            </span>
                            {item.sku && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                SKU: {item.sku}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-800 dark:text-slate-200 group-hover:text-brand-600 dark:group-hover:text-brand-300 font-medium truncate mt-1">
                            {highlightMatch(item.text)}
                          </div>
                          {(item.category || item.brand) && (
                            <div className="text-[10px] text-slate-400 truncate">
                              {[item.brand, item.category].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                      </div>

                      {item.type === 'product' && (item.discount_price || item.price) ? (
                        <div className="text-right flex-shrink-0">
                          <div className="text-xs font-bold text-brand-600 dark:text-brand-400">
                            ৳{effectivePrice(item.price, item.discount_price).toLocaleString()}
                          </div>
                          {item.discount_price && item.price && Number(item.discount_price) < Number(item.price) && (
                            <div className="text-[10px] text-slate-400 line-through">
                              ৳{item.price.toLocaleString()}
                            </div>
                          )}
                        </div>
                      ) : null}

                    </Link>
                  </li>
                ))}
              </ul>
              )}
              {searchQuery.trim() && didYouMean && suggestions.length > 0 && (
                <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-navy-950/50">
                  Did you mean{' '}
                  <button type="button" className="font-bold text-brand-600 dark:text-brand-400 hover:underline"
                    onClick={() => { setSearchQuery(didYouMean); router.push(`/search?q=${encodeURIComponent(didYouMean)}`); }}>
                    {didYouMean}
                  </button>?
                </div>
              )}
            </div>
          )}
        </div>

        {/* Offer Button (beside search) */}
        {features.offers && (
  <Link
            href="/offer"
            prefetch
            className="flex shrink-0 items-center gap-1.5 px-3.5 py-2.5 rounded-md bg-orange-600 hover:bg-orange-500 active:bg-orange-700 focus-visible:ring-2 focus-visible:ring-orange-400 text-white text-xs font-bold tracking-wide transition-colors"
          >
            <BadgePercent className="w-4 h-4" />
            <span>Offer</span>
          </Link>
          )}

        {/* Action Buttons: PC Builder, Account, Cart */}
        <div className="flex items-center gap-3 lg:gap-1.5 xl:gap-2.5">
          {/* PC Builder Callout Button */}
          {features.pc_builder && (
  <Link
              href="/pc-builder"
              className="hidden sm:flex items-center gap-2 px-3 py-2 rounded-md bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 dark:bg-brand-500/10 dark:text-brand-300 dark:border-brand-500/30 dark:hover:border-brand-500 font-semibold text-xs tracking-wide transition-all"
            >
              <span>PC Builder</span>
            </Link>
          )}

          {/* Calculators Dropdown */}
          <div className="relative hidden md:block" ref={toolsRef}>
            <button
              onClick={() => setIsToolsOpen(!isToolsOpen)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-md text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 text-xs font-semibold transition-colors border border-transparent hover:border-slate-200 dark:hover:border-slate-700"
            >
              <Calculator className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span className="hidden xl:inline">Calculators</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isToolsOpen ? 'rotate-180' : ''}`} />
            </button>

            {isToolsOpen && (
              <div className="absolute right-0 top-full mt-2 w-72 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-2 z-50 animate-fadeIn">
                <div className="px-3 py-1.5 text-xs font-bold text-slate-500">
                  Engineering & Finance Tools
                </div>

                <Link
                  href="/ups-calculator"
                  onClick={() => setIsToolsOpen(false)}
                  className="flex items-center gap-3 p-2.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors group"
                >
                  <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center flex-shrink-0">
                    <BatteryCharging className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400">
                      UPS & Power Station
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      Compute load watts & backup runtime
                    </div>
                  </div>
                </Link>

                {emiShown && (
                <Link
                  href="/emi-calculator"
                  onClick={() => setIsToolsOpen(false)}
                  className="flex items-center gap-3 p-2.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors group"
                >
                  <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center flex-shrink-0">
                    <CreditCard className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-brand-700 dark:group-hover:text-brand-400">
                      Credit Card & Bank EMI
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {emiZero ? '0% installment & schedule planner' : 'Installment charges by bank & tenure'}
                    </div>
                  </div>
                </Link>
                )}
              </div>
            )}
          </div>

          {/* Account */}
          <Link
            href="/account"
            className="flex items-center gap-1.5 px-3 py-2 rounded-md text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
          >
            {session.userType === 'staff' ? (
              <>
                <ShieldCheck className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <span className="hidden lg:inline-block font-bold text-brand-600 dark:text-brand-400">
                  {session.user?.name?.split(' ')[0] || 'Staff'}
                </span>
              </>
            ) : session.userType === 'customer' ? (
              <>
                <div className="w-4 h-4 rounded-full bg-brand-600 text-white flex items-center justify-center text-[10px] font-bold">
                  {session.user?.name?.charAt(0) || 'C'}
                </div>
                <span className="hidden lg:inline-block">
                  {session.user?.name?.split(' ')[0] || 'Account'}
                </span>
              </>
            ) : (
              <>
                <User className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span className="hidden lg:inline-block">Sign In</span>
              </>
            )}
          </Link>

          {/* Wishlist */}
          {features.wishlist && (
  <Link
              href="/wishlist"
              title="My wishlist"
              aria-label={`My wishlist${wishlistCount > 0 ? ` (${wishlistCount} products)` : ''}`}
              className="relative flex items-center gap-1.5 px-3 py-2 rounded-md text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
            >
              <Heart className={`w-4 h-4 ${wishlistCount > 0 ? 'fill-rose-500 text-rose-500' : 'text-brand-600 dark:text-brand-400'}`} />
              <span className="hidden lg:inline-block">Wishlist</span>
              {wishlistCount > 0 && (
                <span className="bg-rose-500 text-white font-bold text-[11px] min-w-5 h-5 px-1 rounded-full flex items-center justify-center">
                  {wishlistCount}
                </span>
              )}
            </Link>
          )}

          {/* Compare */}
          {features.compare && (
  <Link
              href="/compare"
              title="Compare products"
              className="relative flex items-center gap-1.5 px-3 py-2 rounded-md text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
            >
              <ArrowLeftRight className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <span className="hidden lg:inline-block">Compare</span>
              {compareCount > 0 && (
                <span className="bg-brand-600 dark:bg-brand-500 text-white dark:text-navy-950 font-bold text-[11px] min-w-5 h-5 px-1 rounded-full flex items-center justify-center">
                  {compareCount}
                </span>
              )}
            </Link>
          )}

          {/* Cart Drawer Trigger */}
          <Link
            href="/cart"
            className="relative flex items-center justify-center p-2.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 transition-colors"
          >
            <ShoppingCart className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            {cartCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-brand-600 dark:bg-brand-500 text-white dark:text-navy-950 font-bold text-[11px] w-5 h-5 rounded-full flex items-center justify-center">
                {cartCount}
              </span>
            )}
          </Link>

          {/* Mobile hamburger menu toggle */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="lg:hidden p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Categories Mega Navigation Bar */}
      <CategoryNav />

      {/* Mobile Drawer */}
      {isMobileMenuOpen && (
        <div className="lg:hidden bg-white dark:bg-navy-950 border-t border-slate-200 dark:border-slate-800 px-4 py-4 space-y-3 transition-colors max-h-[85vh] overflow-y-auto">
          {features.pc_builder && (
  <Link
              href="/pc-builder"
              onClick={() => setIsMobileMenuOpen(false)}
              className="flex items-center justify-between p-3 rounded-md bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/30 text-brand-700 dark:text-brand-300 font-bold text-sm"
            >
              <span>Interactive PC Builder</span>
            </Link>
          )}

          {features.wishlist && (
  <Link
              href="/wishlist"
              onClick={() => setIsMobileMenuOpen(false)}
              className="flex items-center justify-between p-3 rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm"
            >
              <span>My Wishlist{wishlistCount > 0 ? ` (${wishlistCount})` : ''}</span>
              <Heart className={`w-4 h-4 ${wishlistCount > 0 ? 'fill-rose-500 text-rose-500' : 'text-brand-600 dark:text-brand-400'}`} />
            </Link>
          )}

          {features.compare && (
  <Link
              href="/compare"
              onClick={() => setIsMobileMenuOpen(false)}
              className="flex items-center justify-between p-3 rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm"
            >
              <span>Compare Products{compareCount > 0 ? ` (${compareCount})` : ''}</span>
              <ArrowLeftRight className="w-4 h-4 text-brand-600 dark:text-brand-400" />
            </Link>
          )}

          <Link
            href="/ups-calculator"
            onClick={() => setIsMobileMenuOpen(false)}
            className="flex items-center justify-between p-3 rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm"
          >
            <span>UPS & Power Station Calculator</span>
            <BatteryCharging className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </Link>

          {emiShown && (
          <Link
            href="/emi-calculator"
            onClick={() => setIsMobileMenuOpen(false)}
            className="flex items-center justify-between p-3 rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm"
          >
            <span>{emiZero ? 'Credit Card 0% EMI Calculator' : 'Credit Card EMI Calculator'}</span>
            <CreditCard className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </Link>
          )}


          {/* Categories Accordion — same tree as the desktop mega menu:
              root rows expand to subcategories, brands indented under them. */}
          <div className="border-t border-slate-200 pt-1 dark:border-slate-800">
            <div className="px-1 pb-1 pt-2 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              All Categories
            </div>
            {MEGA_CATEGORIES.map((cat) => {
              const isExpanded = expandedMobileCat === cat.slug;
              const subItems = cat.columns ? cat.columns.flat() : cat.items || [];
              return (
                <div key={cat.slug} className="border-b border-slate-100 last:border-0 dark:border-slate-800/80">
                  <div className="flex items-center">
                    <Link
                      href={`/${cat.slug}`}
                      onClick={() => setIsMobileMenuOpen(false)}
                      className={`min-w-0 flex-1 px-1 py-3 text-[15px] leading-snug transition-colors hover:text-brand-700 dark:hover:text-brand-400 ${
                        isExpanded
                          ? 'font-bold text-brand-700 dark:text-brand-400'
                          : 'font-semibold text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {cat.name}
                    </Link>
                    {subItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedMobileCat(isExpanded ? null : cat.slug)}
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Hide' : 'Show'} ${cat.name} subcategories`}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <ChevronDown className={`h-5 w-5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                  </div>
                  {isExpanded && subItems.length > 0 && (
                    <div className="pb-3 pl-1 pr-1">
                      {subItems.map((sub, subIdx) => {
                        const subKey = `${cat.slug}:${sub.slug}-${subIdx}`;
                        const brands = mobileBrandsBySub.get(subKey) || [];
                        const brandsExpanded = expandedMobileSubs.has(subKey);
                        const subCollapsed = collapsedMobileSubs.has(subKey);
                        const shownBrands = brandsExpanded ? brands : brands.slice(0, 6);
                        const extraBrands = brands.length - 6;
                        return (
                        <div key={`${sub.slug}-${subIdx}`} className="py-1.5">
                          <div className="flex items-center">
                            {brands.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleMobileSubCollapsed(subKey)}
                                aria-expanded={!subCollapsed}
                                aria-label={`${subCollapsed ? 'Expand' : 'Collapse'} ${sub.name} brands`}
                                className="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                              >
                                <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${subCollapsed ? '-rotate-90' : ''}`} aria-hidden="true" />
                              </button>
                            ) : (
                              <span className="-ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center" aria-hidden="true">
                                <ChevronDown className="h-4 w-4 -rotate-90 text-slate-300 dark:text-slate-600" />
                              </span>
                            )}
                            <Link
                              href={sub.href || `/${sub.slug}`}
                              prefetch={false}
                              onClick={() => setIsMobileMenuOpen(false)}
                              className="min-w-0 flex-1 py-1.5 text-[14px] font-semibold leading-snug text-slate-700 transition-colors hover:text-brand-700 dark:text-slate-200 dark:hover:text-brand-400"
                            >
                              {sub.name}
                            </Link>
                          </div>
                          {!subCollapsed && brands.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pb-1.5 pl-[30px] pt-1">
                              {shownBrands.map((child, childIdx) => (
                                  <Link
                                    key={`${child.href || child.slug}-${childIdx}`}
                                    href={child.href || `/${child.slug}`}
                                    prefetch={false}
                                    onClick={() => setIsMobileMenuOpen(false)}
                                    className="max-w-full truncate rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[12px] font-medium leading-tight text-slate-600 transition-colors hover:border-brand-300 hover:text-brand-700 dark:border-slate-800 dark:bg-navy-900/60 dark:text-slate-300 dark:hover:text-brand-400"
                                  >
                                    {child.name}
                                  </Link>
                                ))}
                              {extraBrands > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleMobileSubBrands(subKey)}
                                  aria-expanded={brandsExpanded}
                                  aria-label={`${brandsExpanded ? 'Show fewer' : `Show ${extraBrands} more`} ${sub.name} brands`}
                                  className="rounded px-1.5 py-1 text-[12px] font-semibold leading-tight text-brand-700 hover:underline dark:text-brand-400"
                                >
                                  {brandsExpanded ? 'Show less' : `+${extraBrands} more`}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            <Link
              href="/products"
              onClick={() => setIsMobileMenuOpen(false)}
              className="flex items-center gap-1.5 px-1 py-3.5 text-[14px] font-bold text-slate-800 transition-colors hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-400"
            >
              View All Products
              <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <Link href="/stores" onClick={() => setIsMobileMenuOpen(false)} className="hover:text-brand-600 dark:hover:text-brand-400">Showrooms</Link>
            {features.rma && <Link href="/rma" onClick={() => setIsMobileMenuOpen(false)} className="hover:text-brand-600 dark:hover:text-brand-400">RMA Hub</Link>}
            <Link href="/admin" prefetch={false} onClick={() => setIsMobileMenuOpen(false)} className="text-brand-600 dark:text-brand-400 font-semibold">Admin</Link>
          </div>
        </div>
      )}
    </header>
  );
}
