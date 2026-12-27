'use client';

import { showToast } from '@/components/Toast';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import {
  ShoppingCart,
  Trash2,
  ShieldCheck,
  MapPin,
  ArrowLeft,
  PackageOpen,
  CheckCircle2,
} from 'lucide-react';
import { useCart } from '@/context/CartContext';
import OptimizedImage from '@/components/OptimizedImage';
import { DEFAULT_SHIPPING_FEES, shippingFeesFromSettings } from '@/lib/checkout';
import { fetchSiteSettings } from '@/lib/site';
import { formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { formatTaka } from '@/lib/pricing';
import { useFeatures } from '@/components/FeatureProvider';

export default function CartPage() {
  const features = useFeatures();
  const { cartItems, removeFromCart, updateQuantity, clearCart, subtotal, cartCount, isLoaded, priceUpdates, clearPriceUpdates } = useCart();
  const hasUnavailable = cartItems.some((i) => i.unavailable);
  const [shippingMethod, setShippingMethod] = useState<'pickup' | 'dhaka' | 'outside'>('pickup');
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null);

  // Fees from Admin → Site Settings (shipping_inside_dhaka /
  // shipping_outside_dhaka) via /api/site-settings — the same values
  // the server charges; seed defaults until the fetch lands.
  const [shippingFees, setShippingFees] = useState(DEFAULT_SHIPPING_FEES);
  const [branchNames, setBranchNames] = useState<{ shop1: string; shop2: string }>({
    shop1: 'Shop 1',
    shop2: 'Shop 2',
  });
  useEffect(() => {
    let cancelled = false;
    fetchSiteSettings().then((settings) => {
      if (cancelled) return;
      setActiveFormat(formatConfigFromSettings(settings));
      setShippingFees(shippingFeesFromSettings(settings));
      setBranchNames({
        shop1: settings.branch_2_name || 'Shop 1',
        shop2: settings.branch_3_name || 'Shop 2',
      });
    });
    return () => { cancelled = true; };
  }, []);
  const shippingCost = shippingMethod === 'pickup' ? 0 : shippingMethod === 'dhaka' ? shippingFees.inside_dhaka : shippingFees.outside_dhaka;
  const total = Math.max(0, subtotal + shippingCost);

  const handleDeleteItem = (id: number | string, name: string) => {
    removeFromCart(id);
    setDeletedNotice(`Removed "${name}" from cart`);
    setTimeout(() => setDeletedNotice(null), 3000);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 py-8 w-full">
        {/* Breadcrumb / Page Title */}
        <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white flex items-center gap-3">
              <ShoppingCart className="w-7 h-7 sm:w-8 h-8 text-green-700 dark:text-green-400" />
              <span>Shopping Cart</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Review and manage your selected computer hardware and accessories before checkout.
            </p>
          </div>

          {cartItems.length > 0 && (
            <button
              onClick={clearCart}
              className="px-3.5 py-2 rounded-md text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50 transition-colors flex items-center gap-1.5 shadow-2xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Entire Cart</span>
            </button>
          )}
        </div>

        {/* Action feedback toast */}
        {deletedNotice && (
          <div className="mb-4 p-3 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center justify-between animate-fadeIn">
            <span>{deletedNotice}</span>
            <span className="text-[10px] uppercase font-mono">Cart Updated</span>
          </div>
        )}

        {/* Repriced against the live catalogue (e.g. a special price expired) */}
        {priceUpdates.length > 0 && (
          <div className="mb-4 p-3 rounded-md bg-green-50 dark:bg-green-950/60 border border-green-200 dark:border-green-800 text-green-800 dark:text-green-300 text-xs font-semibold animate-fadeIn">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <p className="font-bold">Prices updated to the current store price:</p>
                {priceUpdates.map((u) => (
                  <p key={String(u.id)} className="font-medium">
                    {u.name}:{' '}
                    {u.unavailable ? (
                      <span className="font-bold">{u.unavailable} — remove it to check out</span>
                    ) : (
                      <>
                        <span className="line-through opacity-70">{formatTaka(u.oldPrice)}</span>{' '}
                        <span className="font-bold">{formatTaka(u.newPrice)}</span>
                      </>
                    )}
                  </p>
                ))}
              </div>
              <button onClick={clearPriceUpdates} className="text-[10px] uppercase font-mono shrink-0 hover:underline">
                Dismiss
              </button>
            </div>
          </div>
        )}

        {isLoaded && cartItems.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Cart Items List */}
            <div className="lg:col-span-8 space-y-4">
              <div className="p-4 sm:p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 shadow-xs">
                {cartItems.map((item) => (
                  <div
                    key={item.id}
                    className="py-4 first:pt-0 last:pb-0 flex items-center justify-between flex-wrap gap-4 transition-colors p-2"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      {item.image ? (
                        <OptimizedImage
                          src={item.image}
                          alt={item.name}
                          width={80}
                          height={80}
                          sizes="80px"
                          className="w-16 h-16 sm:w-20 sm:h-20 object-contain bg-slate-50 dark:bg-navy-950 rounded-md p-2 border border-slate-200 dark:border-slate-800 shrink-0"
                        />
                      ) : (
                        <div className="w-16 h-16 sm:w-20 sm:h-20 bg-slate-50 dark:bg-navy-950 rounded-md border border-slate-200 dark:border-slate-800 shrink-0 flex items-center justify-center text-slate-400" aria-hidden="true">
                          <PackageOpen className="w-6 h-6" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        {item.slug ? (
                          <Link
                            href={`/${item.slug}`}
                            className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white hover:text-green-700 dark:hover:text-green-400 line-clamp-2 transition-colors"
                          >
                            {item.name}
                          </Link>
                        ) : (
                          <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                            {item.name}
                          </span>
                        )}
                        <div className="flex items-center gap-2 mt-1 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                          {item.sku && <span className="font-mono">SKU: {item.sku}</span>}
                          <span>•</span>
                          <span className="text-green-700 dark:text-green-400 flex items-center gap-1 font-medium">
                            <ShieldCheck className="w-3.5 h-3.5" /> {item.warranty || 'Warranty as stated on the product page'}
                          </span>
                          {item.unavailable && (
                            <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 font-bold">
                              {item.unavailable}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 sm:gap-6 shrink-0">
                      {/* Quantity Controls */}
                      <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md overflow-hidden bg-slate-100 dark:bg-slate-800 shadow-2xs">
                        <button
                          onClick={() => updateQuantity(item.id, -1)}
                          className="px-3 py-1.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700 font-bold transition-colors text-sm"
                          title="Decrease quantity"
                        >
                          -
                        </button>
                        <span className="px-3 py-1.5 text-xs font-black text-slate-900 dark:text-white min-w-[28px] text-center">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() => updateQuantity(item.id, 1)}
                          className="px-3 py-1.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700 font-bold transition-colors text-sm"
                          title="Increase quantity"
                        >
                          +
                        </button>
                      </div>

                      {/* Line Item Total */}
                      <div className="text-right min-w-[90px]">
                        <span className="text-sm sm:text-base font-black text-green-700 dark:text-green-400 block">
                          {item.unavailable ? item.unavailable : formatTaka(item.price * item.quantity)}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {item.unavailable ? 'Not included in total' : `${formatTaka(item.price)} each`}
                        </span>
                      </div>

                      {/* Instant Delete Button */}
                      <button
                        onClick={() => handleDeleteItem(item.id, item.name)}
                        className="p-2.5 rounded-md bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900 text-rose-600 dark:text-rose-400 transition-all border border-rose-200 dark:border-rose-900/50 shadow-2xs"
                        title="Delete product from cart"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Store Pickup & Dispatch Notice */}
              <div className="p-4 rounded-lg bg-green-50/80 dark:bg-slate-900 border border-green-200/70 dark:border-slate-800 flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                <MapPin className="w-5 h-5 text-green-700 dark:text-green-400 flex-shrink-0" />
                <span>
                  Choose store pickup at <strong className="text-slate-900 dark:text-white">{branchNames.shop1}</strong> or <strong className="text-slate-900 dark:text-white">{branchNames.shop2}</strong>, or home delivery. You confirm the exact option at checkout.
                </span>
              </div>
            </div>

            {/* Order Summary Sidebar */}
            <div className="lg:col-span-4 space-y-4">
              <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-5 shadow-xs">
                <h3 className="text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span>Order Summary</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                    {cartCount} {cartCount === 1 ? 'item' : 'items'}
                  </span>
                </h3>

                {/* Shipping & Delivery Method Selector */}
                <div className="space-y-2 text-xs">
                  <span className="font-bold text-slate-700 dark:text-slate-300 uppercase text-[10px] block">
                    Fulfillment Method:
                  </span>
                  <div className="space-y-1.5">
                    <label className={`flex items-center justify-between p-2.5 rounded-md border cursor-pointer transition-colors ${
                      shippingMethod === 'pickup'
                        ? 'bg-green-50 border-green-300 dark:bg-green-500/10 dark:border-green-500/40 text-green-900 dark:text-green-300 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="shipping"
                          checked={shippingMethod === 'pickup'}
                          onChange={() => setShippingMethod('pickup')}
                          className="text-green-700"
                        />
                        <span>Store Pickup (Shop 1 / Shop 2)</span>
                      </div>
                      <span className="text-emerald-600 font-bold">FREE</span>
                    </label>

                    <label className={`flex items-center justify-between p-2.5 rounded-md border cursor-pointer transition-colors ${
                      shippingMethod === 'dhaka'
                        ? 'bg-green-50 border-green-300 dark:bg-green-500/10 dark:border-green-500/40 text-green-900 dark:text-green-300 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="shipping"
                          checked={shippingMethod === 'dhaka'}
                          onChange={() => setShippingMethod('dhaka')}
                          className="text-green-700"
                        />
                        <span>Inside Dhaka Delivery</span>
                      </div>
                      <span className="font-mono font-bold">{formatTaka(shippingFees.inside_dhaka)}</span>
                    </label>

                    <label className={`flex items-center justify-between p-2.5 rounded-md border cursor-pointer transition-colors ${
                      shippingMethod === 'outside'
                        ? 'bg-green-50 border-green-300 dark:bg-green-500/10 dark:border-green-500/40 text-green-900 dark:text-green-300 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="shipping"
                          checked={shippingMethod === 'outside'}
                          onChange={() => setShippingMethod('outside')}
                          className="text-green-700"
                        />
                        <span>Outside Dhaka (Courier Delivery)</span>
                      </div>
                      <span className="font-mono font-bold">{formatTaka(shippingFees.outside_dhaka)}</span>
                    </label>
                  </div>
                </div>

                {/* Pricing Breakdown */}
                <div className="space-y-2 text-xs pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Subtotal:</span>
                    <span className="font-bold text-slate-900 dark:text-white">{formatTaka(subtotal)}</span>
                  </div>

                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>Shipping / Fulfillment:</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {shippingCost === 0 ? <span className="text-emerald-600">FREE</span> : formatTaka(shippingCost)}
                    </span>
                  </div>

                  <div className="flex justify-between text-slate-600 dark:text-slate-300">
                    <span>VAT & Taxes:</span>
                    <span className="text-slate-500">Included</span>
                  </div>

                  <div className="flex justify-between items-baseline pt-3 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-sm font-black text-slate-900 dark:text-white">Total:</span>
                    <span className="text-xl font-black text-green-700 dark:text-green-400">
                      {formatTaka(total)}
                    </span>
                  </div>
                </div>

                {hasUnavailable ? (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    title="Remove unavailable items to check out"
                    className="w-full py-3.5 px-6 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-bold text-sm flex items-center justify-center gap-2 cursor-not-allowed text-center"
                  >
                    <span>Remove unavailable items to check out</span>
                  </button>
                ) : (
                <Link
                  href={`/checkout?delivery=${shippingMethod === 'pickup' ? 'shop1' : shippingMethod === 'dhaka' ? 'inside_dhaka' : 'outside_dhaka'}`}
                  className="w-full py-3.5 px-6 rounded-lg bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all text-center"
                >
                  <span>Proceed to Checkout</span>
                </Link>
                )}

                <div className="text-[11px] text-center text-slate-400">
                  <span>Payment is confirmed by our team after you place the order.</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Empty Cart State */
          <div className="text-center py-16 px-4 bg-white dark:bg-navy-900 rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs max-w-xl mx-auto my-8">
            <div className="flex items-center justify-center mx-auto text-slate-400 mb-4">
              <PackageOpen className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-black text-slate-900 dark:text-white mb-2">
              Your Shopping Cart is Empty
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto mb-6">
              Looks like you have not added any products yet or have deleted all items from your cart.
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <Link
                href="/products"
                className="px-5 py-2.5 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs flex items-center gap-2 transition-all shadow-sm"
              >
                <span>Browse Products</span>
              </Link>
              {features.pc_builder && (
                <Link
                  href="/pc-builder"
                  className="px-5 py-2.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-2 transition-colors border border-slate-200 dark:border-slate-700"
                >
                  <span>Custom PC Builder</span>
                </Link>
              )}
            </div>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
