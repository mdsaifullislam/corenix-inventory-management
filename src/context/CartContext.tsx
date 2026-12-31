'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { MAX_QTY_PER_ITEM } from '@/lib/checkout';
import { effectivePrice } from '@/lib/pricing';
import { effectiveStockStatus } from '@/lib/inventory-sync-shared';

export interface CartItem {
  id: number | string;
  /** Catalogue product id when `id` is a variant key like "123-color-red". */
  productId?: number;
  /** Variant price adjustment already included in `price` (reprice base + this). */
  variantAdjustment?: number;
  /** Selected product_option_values ids; the server re-resolves the
   *  adjustment from these (never trusts variantAdjustment). Legacy
   *  rows may lack it — checkout derives it from the variant cart id. */
  variantValueIds?: number[];
  name: string;
  slug?: string;
  sku?: string;
  price: number;
  originalPrice?: number;
  quantity: number;
  image?: string;
  warranty?: string;
  specs?: string;
  /** Set by repricing when the item can no longer be bought (out of stock,
   *  call-for-price, unpublished). Excluded from the subtotal; checkout is
   *  blocked on the cart page until it is removed. */
  unavailable?: string;
}

export interface CartPriceUpdate {
  id: number | string;
  name: string;
  oldPrice: number;
  newPrice: number;
  unavailable?: string;
}

interface CartContextType {
  cartItems: CartItem[];
  addToCart: (item: Partial<CartItem> & { id: number | string; name: string; price: number }, qty?: number) => void;
  removeFromCart: (id: number | string) => void;
  updateQuantity: (id: number | string, delta: number) => void;
  setQuantity: (id: number | string, qty: number) => void;
  clearCart: () => void;
  /** After an order is placed: clear + start a fresh tracked session. */
  markCartConverted: () => void;
  cartCount: number;
  subtotal: number;
  isLoaded: boolean;
  /** Price changes found by the latest repricing, for the cart page banner. */
  priceUpdates: CartPriceUpdate[];
  clearPriceUpdates: () => void;
}

const CartContext = createContext<CartContextType>({
  cartItems: [],
  addToCart: () => {},
  removeFromCart: () => {},
  updateQuantity: () => {},
  setQuantity: () => {},
  clearCart: () => {},
  markCartConverted: () => {},
  cartCount: 0,
  subtotal: 0,
  isLoaded: false,
  priceUpdates: [],
  clearPriceUpdates: () => {},
});

/**
 * Older builds seeded every first-time visitor's cart with two demo
 * GPUs. A stored cart that is exactly that seed (same ids, names,
 * prices and quantities, nothing added) is demo data, not the
 * visitor's — clear it once. Any cart the visitor actually touched
 * is left alone.
 */
const LEGACY_SEEDED_CART = [
  { id: 1, name: 'MSI GeForce RTX 5060 Gaming X 8GB GDDR6 Graphics Card', price: 43500, quantity: 1 },
  { id: 17, name: 'AMD Ryzen 7 9800X3D 8-Core 16-Thread Gaming Processor', price: 59900, quantity: 1 },
];

function isLegacySeededCart(items: unknown): boolean {
  if (!Array.isArray(items) || items.length !== LEGACY_SEEDED_CART.length) return false;
  return LEGACY_SEEDED_CART.every((seed) =>
    items.some(
      (i: any) =>
        Number(i?.id) === seed.id &&
        i?.name === seed.name &&
        Number(i?.price) === seed.price &&
        Number(i?.quantity) === seed.quantity
    )
  );
}

const CART_SESSION_KEY_STORAGE = 'corenix_cart_session_key';

function newCartSessionKey(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch (e) {}
  return `cart_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

export function getCartSessionKey(): string {
  try {
    let key = localStorage.getItem(CART_SESSION_KEY_STORAGE);
    if (!key) {
      key = newCartSessionKey();
      localStorage.setItem(CART_SESSION_KEY_STORAGE, key);
    }
    return key;
  } catch (e) {
    return newCartSessionKey();
  }
}

function productIdOf(item: CartItem): number | null {
  if (item.productId) return Number(item.productId) || null;
  const n = parseInt(String(item.id), 10);
  return Number.isNaN(n) || n <= 0 ? null : n;
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [priceUpdates, setPriceUpdates] = useState<CartPriceUpdate[]>([]);
  // Ref mirror so sequential addToCart calls (PC Builder "Add All") and the
  // async repricer always work on the latest cart, not a stale closure.
  const itemsRef = useRef<CartItem[]>([]);
  const repricingRef = useRef(false);
  // Abandoned-cart tracking: sync a snapshot to the server after the
  // customer touches the cart (add/remove/qty/clear), debounced and
  // fire-and-forget so it can never break cart UX.
  const cartTouchedRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleCartSync = useCallback(() => {
    if (!cartTouchedRef.current) return;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      try {
        const items = itemsRef.current;
        void fetch('/api/cart/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            sessionKey: getCartSessionKey(),
            items: items.map((i) => ({
              itemKey: String(i.id),
              productId: productIdOf(i),
              name: i.name,
              sku: i.sku,
              slug: i.slug,
              quantity: i.quantity,
              unitPrice: i.price,
            })),
          }),
        }).catch(() => {});
      } catch (e) {}
    }, 800);
  }, []);

  const commit = useCallback(
    (items: CartItem[]) => {
      itemsRef.current = items;
      setCartItems(items);
      try {
        localStorage.setItem('corenix_shopping_cart', JSON.stringify(items));
      } catch (e) {}
      scheduleCartSync();
    },
    [scheduleCartSync]
  );

  /**
   * Reprice the cart against the live catalogue (selling / discount /
   * live scheduled special price via /api/products?ids=). A special price
   * that expired or changed since the item was added must not keep
   * charging the stale price in the cart — the server already reprices at
   * checkout, this keeps what the customer sees equal to what they pay.
   * Changes are surfaced via priceUpdates for the cart page banner.
   */
  const repriceCart = useCallback(async () => {
    const items = itemsRef.current;
    if (!items.length || repricingRef.current) return;
    const ids = [...new Set(items.map(productIdOf).filter((n): n is number => n !== null))];
    if (!ids.length) return;
    repricingRef.current = true;
    try {
      const res = await fetch(`/api/products?ids=${ids.join(',')}&limit=${ids.length}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      const products: any[] = Array.isArray(data?.products) ? data.products : [];
      const byId = new Map(products.map((p) => [Number(p.id), p]));

      const updates: CartPriceUpdate[] = [];
      let changed = false;
      const next = itemsRef.current.map((item) => {
        const pid = productIdOf(item);
        if (pid === null) return item;
        // Legacy variant rows stored before variantAdjustment existed:
        // their price mixes base + option adjustment we cannot split, so
        // leave them (checkout still reprices server-side).
        const isVariantRow = String(item.id) !== String(pid);
        if (isVariantRow && item.variantAdjustment === undefined) return item;

        const product = byId.get(pid);
        let unavailable: string | undefined;
        let newPrice = item.price;
        let newOriginal: number | undefined = item.originalPrice;
        if (!product) {
          unavailable = 'No longer available';
        } else {
          const regular = Number(product.selling_price) || 0;
          const eff = effectivePrice(regular, product.discount_price, product.special_price);
          const adjustment = Number(item.variantAdjustment) || 0;
          const status = effectiveStockStatus(product).toLowerCase();
          const isPreOrder = status.includes('pre') || status.includes('book');
          if (status.includes('call') || eff <= 0) unavailable = 'Call for Price';
          else if (status.includes('upcoming') || status.includes('coming')) unavailable = 'Upcoming';
          else if (!isPreOrder && status.includes('out'))
            unavailable = 'Out of Stock';
          newPrice = Math.max(0, eff + adjustment);
          newOriginal = eff > 0 && eff < regular ? regular + adjustment : undefined;
        }

        if (newPrice === item.price && unavailable === item.unavailable && newOriginal === item.originalPrice) {
          return item;
        }
        changed = true;
        if (newPrice !== item.price || unavailable !== item.unavailable) {
          updates.push({ id: item.id, name: item.name, oldPrice: item.price, newPrice, unavailable });
        }
        return { ...item, price: newPrice, originalPrice: newOriginal, unavailable };
      });

      if (changed) commit(next);
      if (updates.length) {
        setPriceUpdates((prev) => {
          const merged = new Map(prev.map((u) => [String(u.id), u]));
          updates.forEach((u) => merged.set(String(u.id), u));
          return [...merged.values()];
        });
      }
    } catch (e) {
      // Offline / API hiccup: keep showing the stored prices; checkout
      // repricing on the server remains the backstop.
    } finally {
      repricingRef.current = false;
    }
  }, [commit]);

  // Initialize from localStorage on mount, then reprice against the live
  // catalogue so an expired special price is corrected before checkout.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('corenix_shopping_cart');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && !isLegacySeededCart(parsed)) {
          itemsRef.current = parsed;
          setCartItems(parsed);
        } else {
          // Corrupt value or the old demo seed: start empty.
          commit([]);
        }
      }
      // No saved cart: a new visitor starts with an empty cart.
    } catch (e) {
      itemsRef.current = [];
      setCartItems([]);
    }
    setIsLoaded(true);
    // A cart left over from an earlier visit is exactly what Admin
    // should see as abandoned — sync it once on load.
    if (itemsRef.current.length) {
      cartTouchedRef.current = true;
      scheduleCartSync();
    }
    void repriceCart();
  }, [commit, repriceCart, scheduleCartSync]);

  // Login/register happens without a page reload (SPA redirect), so a
  // cart filled as a guest would keep showing as Guest in Admin until
  // the next cart touch. The account page fires this event on sign-in;
  // re-sync the current cart so the identity attaches right away.
  useEffect(() => {
    const onAuthChanged = () => {
      if (itemsRef.current.length) {
        cartTouchedRef.current = true;
        scheduleCartSync();
      }
    };
    window.addEventListener('corenix:auth-changed', onAuthChanged);
    return () => window.removeEventListener('corenix:auth-changed', onAuthChanged);
  }, [scheduleCartSync]);

  // A special price can expire while the tab sits open: reprice on focus
  // and once a minute while visible (no-op for an empty cart).
  useEffect(() => {
    const onFocus = () => void repriceCart();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void repriceCart();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void repriceCart();
    }, 60_000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [repriceCart]);

  const addToCart = (item: Partial<CartItem> & { id: number | string; name: string; price: number }, qty = 1) => {
    cartTouchedRef.current = true;
    const current = itemsRef.current;
    const existingIndex = current.findIndex((i) => String(i.id) === String(item.id));
    let updated: CartItem[];

    if (existingIndex > -1) {
      // Re-adding refreshes the stored price too — never keep a stale one.
      updated = current.map((i, index) =>
        index === existingIndex
          ? {
              ...i,
              name: item.name,
              price: Number(item.price),
              originalPrice: item.originalPrice ? Number(item.originalPrice) : undefined,
              productId: item.productId ?? i.productId,
              variantAdjustment: item.variantAdjustment ?? i.variantAdjustment,
              variantValueIds: item.variantValueIds ?? i.variantValueIds,
              unavailable: undefined,
              quantity: Math.min(MAX_QTY_PER_ITEM, i.quantity + qty),
            }
          : i
      );
    } else {
      const newItem: CartItem = {
        id: item.id,
        productId: item.productId,
        variantAdjustment: item.variantAdjustment,
        variantValueIds: item.variantValueIds,
        name: item.name,
        slug: item.slug || '',
        sku: item.sku || 'N/A',
        price: Number(item.price),
        originalPrice: item.originalPrice ? Number(item.originalPrice) : undefined,
        quantity: Math.min(MAX_QTY_PER_ITEM, Math.max(1, qty)),
        image: item.image || '/logo-icon.png',
        warranty: item.warranty || '1 Year Official Warranty',
        specs: item.specs,
      };
      updated = [...current, newItem];
    }

    commit(updated);
  };

  const removeFromCart = (id: number | string) => {
    cartTouchedRef.current = true;
    commit(itemsRef.current.filter((i) => String(i.id) !== String(id)));
  };

  const updateQuantity = (id: number | string, delta: number) => {
    cartTouchedRef.current = true;
    const updated = itemsRef.current
      .map((i) => {
        if (String(i.id) === String(id)) {
          const newQty = i.quantity + delta;
          return newQty > 0 ? { ...i, quantity: Math.min(MAX_QTY_PER_ITEM, newQty) } : null;
        }
        return i;
      })
      .filter(Boolean) as CartItem[];

    commit(updated);
  };

  const setQuantity = (id: number | string, qty: number) => {
    cartTouchedRef.current = true;
    if (qty <= 0) {
      removeFromCart(id);
      return;
    }
    commit(
      itemsRef.current.map((i) =>
        String(i.id) === String(id) ? { ...i, quantity: Math.min(MAX_QTY_PER_ITEM, qty) } : i
      )
    );
  };

  const clearCart = () => {
    cartTouchedRef.current = true;
    commit([]);
    setPriceUpdates([]);
  };

  const markCartConverted = () => {
    // The server marks the old session converted; rotate to a fresh
    // session key so the next cart is tracked separately, then clear
    // without syncing the empty cart over the converted record.
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    cartTouchedRef.current = false;
    try {
      localStorage.setItem(CART_SESSION_KEY_STORAGE, newCartSessionKey());
    } catch (e) {}
    commit([]);
    setPriceUpdates([]);
  };

  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  // Unavailable items (out of stock / call-for-price / gone) are not
  // charged: they stay visible for removal but leave the subtotal.
  const subtotal = cartItems.reduce(
    (sum, item) => (item.unavailable ? sum : sum + item.price * item.quantity),
    0
  );

  return (
    <CartContext.Provider
      value={{
        cartItems,
        addToCart,
        removeFromCart,
        updateQuantity,
        setQuantity,
        clearCart,
        markCartConverted,
        cartCount,
        subtotal,
        isLoaded,
        priceUpdates,
        clearPriceUpdates: () => setPriceUpdates([]),
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  return useContext(CartContext);
}
