'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { MAX_QTY_PER_ITEM } from '@/lib/checkout';

export interface CartItem {
  id: number | string;
  name: string;
  slug?: string;
  sku?: string;
  price: number;
  originalPrice?: number;
  quantity: number;
  image?: string;
  warranty?: string;
  specs?: string;
}

interface CartContextType {
  cartItems: CartItem[];
  addToCart: (item: Partial<CartItem> & { id: number | string; name: string; price: number }, qty?: number) => void;
  removeFromCart: (id: number | string) => void;
  updateQuantity: (id: number | string, delta: number) => void;
  setQuantity: (id: number | string, qty: number) => void;
  clearCart: () => void;
  cartCount: number;
  subtotal: number;
  isLoaded: boolean;
}

const CartContext = createContext<CartContextType>({
  cartItems: [],
  addToCart: () => {},
  removeFromCart: () => {},
  updateQuantity: () => {},
  setQuantity: () => {},
  clearCart: () => {},
  cartCount: 0,
  subtotal: 0,
  isLoaded: false,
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

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  // Initialize from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('corenix_shopping_cart');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && !isLegacySeededCart(parsed)) {
          setCartItems(parsed);
        } else {
          // Corrupt value or the old demo seed: start empty.
          setCartItems([]);
          localStorage.setItem('corenix_shopping_cart', JSON.stringify([]));
        }
      }
      // No saved cart: a new visitor starts with an empty cart.
    } catch (e) {
      setCartItems([]);
    }
    setIsLoaded(true);
  }, []);

  // Save changes to localStorage
  const saveCart = (items: CartItem[]) => {
    setCartItems(items);
    try {
      localStorage.setItem('corenix_shopping_cart', JSON.stringify(items));
    } catch (e) {}
  };

  const addToCart = (item: Partial<CartItem> & { id: number | string; name: string; price: number }, qty = 1) => {
    const existingIndex = cartItems.findIndex((i) => String(i.id) === String(item.id));
    let updated: CartItem[];

    if (existingIndex > -1) {
      updated = cartItems.map((i, index) =>
        index === existingIndex ? { ...i, quantity: Math.min(MAX_QTY_PER_ITEM, i.quantity + qty) } : i
      );
    } else {
      const newItem: CartItem = {
        id: item.id,
        name: item.name,
        slug: item.slug || '',
        sku: item.sku || 'N/A',
        price: Number(item.price),
        originalPrice: item.originalPrice ? Number(item.originalPrice) : undefined,
        quantity: Math.min(MAX_QTY_PER_ITEM, Math.max(1, qty)),
        image: item.image || 'https://images.unsplash.com/photo-1587202372775-e229f172b9d7?auto=format&fit=crop&w=400&q=80',
        warranty: item.warranty || '1 Year Official Warranty',
        specs: item.specs,
      };
      updated = [...cartItems, newItem];
    }

    saveCart(updated);
  };

  const removeFromCart = (id: number | string) => {
    const updated = cartItems.filter((i) => String(i.id) !== String(id));
    saveCart(updated);
  };

  const updateQuantity = (id: number | string, delta: number) => {
    const updated = cartItems
      .map((i) => {
        if (String(i.id) === String(id)) {
          const newQty = i.quantity + delta;
          return newQty > 0 ? { ...i, quantity: Math.min(MAX_QTY_PER_ITEM, newQty) } : null;
        }
        return i;
      })
      .filter(Boolean) as CartItem[];

    saveCart(updated);
  };

  const setQuantity = (id: number | string, qty: number) => {
    if (qty <= 0) {
      removeFromCart(id);
      return;
    }
    const updated = cartItems.map((i) =>
      String(i.id) === String(id) ? { ...i, quantity: Math.min(MAX_QTY_PER_ITEM, qty) } : i
    );
    saveCart(updated);
  };

  const clearCart = () => {
    saveCart([]);
  };

  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  return (
    <CartContext.Provider
      value={{
        cartItems,
        addToCart,
        removeFromCart,
        updateQuantity,
        setQuantity,
        clearCart,
        cartCount,
        subtotal,
        isLoaded,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  return useContext(CartContext);
}
