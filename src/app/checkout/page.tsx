'use client';

import { showToast } from '@/components/Toast';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import {
  CreditCard,
  Truck,
  MapPin,
  CheckCircle2,
  ShieldCheck,
  Phone,
  Mail,
  User,
  ShoppingBag,
  Package
} from 'lucide-react';
import { useCart, getCartSessionKey } from '@/context/CartContext';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { DEFAULT_SHIPPING_FEES, shippingFeesFromSettings, type DeliveryType } from '@/lib/checkout';
import { parseVariantCartId } from '@/lib/variant-line-shared';
import { fetchSiteSettings } from '@/lib/site';
import { formatMoney, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { useEmiConfig } from '@/components/EmiConfigProvider';
import { emiAvailable, hasZeroChargeEmi } from '@/lib/emi-config-shared';

export default function CheckoutPage() {
  const { cartItems, subtotal: cartSubtotal, markCartConverted, isLoaded } = useCart();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('shop1');
  const [address, setAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'bkash' | 'nagad' | 'card' | 'emi'>('bkash');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderConfirmed, setOrderConfirmed] = useState<any | null>(null);

  // Delivery choice made on the cart page (?delivery=shop1|inside_dhaka|...)
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('delivery');
    if (param === 'shop1' || param === 'shop2' || param === 'inside_dhaka' || param === 'outside_dhaka') {
      setDeliveryType(param);
    }
  }, []);

  // Auto-fill customer profile details if logged in
  useEffect(() => {
    // Instant hydrate from session storage to avoid waiting for network
    try {
      const cached = sessionStorage.getItem('corenix_user_session');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.authenticated && parsed.user) {
          if (parsed.user.name) setName(parsed.user.name);
          if (parsed.user.email) setEmail(parsed.user.email);
          if (parsed.user.phone) setPhone(parsed.user.phone);
        }
      }
    } catch {}

    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.authenticated && data.user) {
          try {
            sessionStorage.setItem('corenix_user_session', JSON.stringify(data));
          } catch {}
          if (data.user.name) setName(data.user.name);
          if (data.user.email) setEmail(data.user.email);
          if (data.user.phone) setPhone(data.user.phone);
        }
      })
      .catch(() => {});
  }, []);

  const hasCartItems = cartItems && cartItems.length > 0;
  // Display only — the server reprices everything from the database
  // and its total (shown on the confirmation screen) is the real one.
  const subtotal = cartSubtotal;
  // Fees from Admin → Site Settings via /api/site-settings (same
  // values the server charges); seed defaults until the fetch lands.
  const [shippingFees, setShippingFees] = useState(DEFAULT_SHIPPING_FEES);
  const [branchInfo, setBranchInfo] = useState({
    shop1: { name: 'Shop 1', address: '' },
    shop2: { name: 'Shop 2', address: '' },
  });
  useEffect(() => {
    let cancelled = false;
    fetchSiteSettings().then((settings) => {
      if (cancelled) return;
      setActiveFormat(formatConfigFromSettings(settings));
      setShippingFees(shippingFeesFromSettings(settings));
      setBranchInfo({
        shop1: {
          name: settings.branch_2_name || 'Shop 1',
          address: settings.branch_2_address || '',
        },
        shop2: {
          name: settings.branch_3_name || 'Shop 2',
          address: settings.branch_3_address || '',
        },
      });
    });
    return () => { cancelled = true; };
  }, []);
  const shippingFee = shippingFees[deliveryType];
  const total = subtotal + shippingFee;

  // EMI payment option follows Admin → EMI Calculator (on/off, minimum
  // vs order total, enabled banks); "0% EMI" only when truly 0% charge.
  const emiConfig = useEmiConfig();
  const emiOffered = emiAvailable(emiConfig, total);
  const emiLabel = hasZeroChargeEmi(emiConfig) ? '0% EMI' : 'EMI';
  useEffect(() => {
    if (!emiOffered && paymentMethod === 'emi') setPaymentMethod('bkash');
  }, [emiOffered, paymentMethod]);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasCartItems) {
      showToast('Your cart is empty. Add a product before checking out.', 'error');
      return;
    }
    setIsSubmitting(true);

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Only ids + quantities: prices, shipping, branch and totals
        // are computed server-side from the database. A variant row's
        // cart id ("123-45") is not a product id, so send the real
        // productId + selected option value ids explicitly (legacy
        // rows derive the values from the cart id); the server
        // resolves the price adjustment from the database.
        body: JSON.stringify({
          customerName: name,
          customerPhone: phone,
          customerEmail: email,
          deliveryType,
          shippingAddress: address,
          paymentMethod,
          items: cartItems.map((ci) => {
            const fromId = parseVariantCartId(ci.id);
            return {
              id: ci.id,
              productId: ci.productId ?? fromId?.productId,
              variantValueIds: ci.variantValueIds ?? fromId?.variantValueIds ?? [],
              quantity: ci.quantity,
            };
          }),
          cartSessionKey: getCartSessionKey(),
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setOrderConfirmed(data);
        markCartConverted();
      } else {
        showToast(data.error || 'Failed to place order.', 'error');
      }
    } catch (err: any) {
      showToast('Error connecting to checkout server.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 py-8 w-full">
        {orderConfirmed ? (
          /* ORDER CONFIRMATION SCREEN */
          <div className="max-w-2xl mx-auto p-8 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 text-center space-y-6 shadow-sm">
            <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-950 border border-emerald-300 dark:border-emerald-500/40 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <span className="text-xs font-bold uppercase text-emerald-600 dark:text-emerald-400">Order Confirmed</span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">
                Thank you for your order!
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your order has been recorded. Our team will confirm it with you before dispatch or pickup.
              </p>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-left space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Order Reference:</span>
                <span className="font-mono font-bold text-green-700 dark:text-green-400 text-sm">{orderConfirmed.orderNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Pickup / Location:</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {deliveryType === 'shop1' ? branchInfo.shop1.name : deliveryType === 'shop2' ? branchInfo.shop2.name : 'Home Delivery'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Payment Status:</span>
                <span className="text-amber-600 dark:text-amber-400 font-semibold uppercase">{paymentMethod.toUpperCase()} (Pending confirmation)</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm">
                <span className="font-bold text-slate-900 dark:text-white">Total Amount:</span>
                <span className="font-black text-green-700 dark:text-green-400">{formatMoney(orderConfirmed.totalAmount)}</span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-4 flex-wrap">
              <Link
                href="/account"
                className="px-6 py-3 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs transition-colors shadow-sm flex items-center gap-1.5"
              >
                <Package className="w-4 h-4" />
                <span>View My Orders & Track Status</span>
              </Link>
              <button
                onClick={() =>
                  postPdfInBrowser('/api/pdf/invoice', {
                    orderId: orderConfirmed.orderId,
                    phone,
                  }).catch((e) =>
                    showToast(e.message || 'Could not generate the invoice PDF.', 'error')
                  )
                }
                className="px-6 py-3 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 transition-colors"
              >
                Print Invoice
              </button>
              <Link
                href="/products"
                className="px-6 py-3 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 transition-colors"
              >
                Continue Shopping
              </Link>
            </div>
          </div>
        ) : isLoaded && !hasCartItems ? (
          /* EMPTY CART — nothing to check out */
          <div className="max-w-xl mx-auto p-8 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 text-center space-y-4 shadow-sm">
            <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 mx-auto flex items-center justify-center">
              <ShoppingBag className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-black text-slate-900 dark:text-white">Your cart is empty</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add a product to your cart first, then come back to check out.
            </p>
            <Link
              href="/products"
              className="inline-flex px-6 py-3 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs transition-colors shadow-sm items-center gap-1.5"
            >
              <span>Browse Products</span>
            </Link>
          </div>
        ) : (
          /* CHECKOUT FORM */
          <form onSubmit={handlePlaceOrder}>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              {/* Left Column: Details, Delivery & Payment */}
              <div className="lg:col-span-8 space-y-6">
                {/* 1. Customer Information */}
                <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4 shadow-xs">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <User className="w-5 h-5 text-green-700 dark:text-green-400" />
                    <span>1. Customer Information</span>
                  </h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Full Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="Your full name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-green-500 dark:focus:border-green-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Phone Number *</label>
                      <input
                        type="tel"
                        required
                        placeholder="01XXXXXXXXX"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-green-500 dark:focus:border-green-500"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Email Address (Optional for Invoice & Updates)</label>
                      <input
                        type="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-green-500 dark:focus:border-green-500"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Delivery or Branch Pickup Selection */}
                <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4 shadow-xs">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Truck className="w-5 h-5 text-green-700 dark:text-green-400" />
                    <span>2. Delivery or Branch Pickup</span>
                  </h2>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className={`p-4 rounded-md border cursor-pointer flex flex-col justify-between transition-colors ${
                      deliveryType === 'shop1' ? 'bg-green-50/80 dark:bg-green-950/40 border-green-500 dark:border-green-500 text-slate-900 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-green-700 dark:text-green-400" /> {branchInfo.shop1.name}
                        </span>
                        <input
                          type="radio"
                          name="deliveryType"
                          checked={deliveryType === 'shop1'}
                          onChange={() => setDeliveryType('shop1')}
                          className="text-green-700 dark:text-green-500"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{branchInfo.shop1.address ? `${branchInfo.shop1.address}. ` : ''}Pay at pickup.</p>
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold mt-2">FREE Pickup</span>
                    </label>

                    <label className={`p-4 rounded-md border cursor-pointer flex flex-col justify-between transition-colors ${
                      deliveryType === 'shop2' ? 'bg-green-50/80 dark:bg-green-950/40 border-green-500 dark:border-green-500 text-slate-900 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-green-700 dark:text-green-400" /> {branchInfo.shop2.name}
                        </span>
                        <input
                          type="radio"
                          name="deliveryType"
                          checked={deliveryType === 'shop2'}
                          onChange={() => setDeliveryType('shop2')}
                          className="text-green-700 dark:text-green-500"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{branchInfo.shop2.address ? `${branchInfo.shop2.address}. ` : ''}Pay at pickup.</p>
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold mt-2">FREE Pickup</span>
                    </label>

                    <label className={`p-4 rounded-md border cursor-pointer flex flex-col justify-between transition-colors ${
                      deliveryType === 'inside_dhaka' ? 'bg-green-50/80 dark:bg-green-950/40 border-green-500 dark:border-green-500 text-slate-900 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold">Inside Dhaka Delivery</span>
                        <input
                          type="radio"
                          name="deliveryType"
                          checked={deliveryType === 'inside_dhaka'}
                          onChange={() => setDeliveryType('inside_dhaka')}
                          className="text-green-700 dark:text-green-500"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Home delivery inside Dhaka.</p>
                      <span className="text-green-700 dark:text-green-400 font-bold mt-2">{`${formatMoney(shippingFees.inside_dhaka)} Fee`}</span>
                    </label>

                    <label className={`p-4 rounded-md border cursor-pointer flex flex-col justify-between transition-colors ${
                      deliveryType === 'outside_dhaka' ? 'bg-green-50/80 dark:bg-green-950/40 border-green-500 dark:border-green-500 text-slate-900 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold">Outside Dhaka Courier</span>
                        <input
                          type="radio"
                          name="deliveryType"
                          checked={deliveryType === 'outside_dhaka'}
                          onChange={() => setDeliveryType('outside_dhaka')}
                          className="text-green-700 dark:text-green-500"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Courier delivery outside Dhaka.</p>
                      <span className="text-green-700 dark:text-green-400 font-bold mt-2">{`${formatMoney(shippingFees.outside_dhaka)} Fee`}</span>
                    </label>
                  </div>

                  <div className="pt-2 text-xs">
                    <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Detailed Street Address / Landmark *</label>
                    <textarea
                      rows={2}
                      required
                      placeholder="House, road, area, city"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-green-500 dark:focus:border-green-500"
                    />
                  </div>
                </div>

                {/* 3. Payment Method */}
                <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4 shadow-xs">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-green-700 dark:text-green-400" />
                    <span>3. Payment Method</span>
                  </h2>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <label className={`p-3.5 rounded-md border cursor-pointer text-center space-y-1 transition-colors ${
                      paymentMethod === 'bkash' ? 'bg-pink-50 dark:bg-pink-950/50 border-pink-500 text-pink-950 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={paymentMethod === 'bkash'}
                        onChange={() => setPaymentMethod('bkash')}
                        className="hidden"
                      />
                      <span className="font-black text-pink-600 dark:text-pink-400 block">bKash</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Pay after confirmation</span>
                    </label>

                    <label className={`p-3.5 rounded-md border cursor-pointer text-center space-y-1 transition-colors ${
                      paymentMethod === 'nagad' ? 'bg-orange-50 dark:bg-orange-950/50 border-orange-500 text-orange-950 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={paymentMethod === 'nagad'}
                        onChange={() => setPaymentMethod('nagad')}
                        className="hidden"
                      />
                      <span className="font-black text-orange-600 dark:text-orange-400 block">Nagad</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Pay after confirmation</span>
                    </label>

                    <label className={`p-3.5 rounded-md border cursor-pointer text-center space-y-1 transition-colors ${
                      paymentMethod === 'cod' ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-950 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={paymentMethod === 'cod'}
                        onChange={() => setPaymentMethod('cod')}
                        className="hidden"
                      />
                      <span className="font-black text-emerald-600 dark:text-emerald-400 block">Cash / COD</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Pay on Pickup</span>
                    </label>

                    {emiOffered && (
                    <label className={`p-3.5 rounded-md border cursor-pointer text-center space-y-1 transition-colors ${
                      paymentMethod === 'emi' ? 'bg-green-50 dark:bg-green-950/50 border-green-500 text-green-950 dark:text-white shadow-xs' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={paymentMethod === 'emi'}
                        onChange={() => setPaymentMethod('emi')}
                        className="hidden"
                      />
                      <span className="font-black text-green-700 dark:text-green-400 block">{emiLabel}</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">Credit Card</span>
                    </label>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    No online payment is taken on this page. For bKash, Nagad or card/EMI,
                    our team will confirm your order first and share payment instructions;
                    otherwise pay on delivery or pickup.
                  </p>
                  {emiOffered && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      EMI charges depend on bank &amp; tenure —{' '}
                      <Link
                        href={`/emi-calculator?amount=${Math.round(total)}`}
                        target="_blank"
                        className="font-semibold text-green-700 dark:text-green-400 hover:underline"
                      >
                        check the EMI calculator
                      </Link>
                      .
                    </p>
                  )}
                </div>
              </div>

              {/* Right Column: Order Review */}
              <div className="lg:col-span-4 space-y-4">
                <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4 sticky top-24 shadow-xs">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                    <ShoppingBag className="w-5 h-5 text-green-700 dark:text-green-400" />
                    <span>Review Order</span>
                  </h3>

                  <div className="space-y-3 text-xs">
                    {cartItems.map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 text-slate-600 dark:text-slate-300">
                        <span>{item.name} (x{item.quantity})</span>
                        <span className="font-bold text-slate-900 dark:text-white shrink-0">
                          {formatMoney((item.price * item.quantity))}
                        </span>
                      </div>
                    ))}

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>Subtotal:</span>
                        <span className="text-slate-900 dark:text-white font-medium">{formatMoney(subtotal)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>Delivery / Pickup:</span>
                        <span className={shippingFee === 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-slate-900 dark:text-white font-medium'}>
                          {shippingFee === 0 ? 'FREE' : formatMoney(shippingFee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm pt-2 border-t border-slate-100 dark:border-slate-800 font-bold text-slate-900 dark:text-white">
                        <span>Payable Total:</span>
                        <span className="text-xl font-black text-green-700 dark:text-green-400">{formatMoney(total)}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-black text-sm flex items-center justify-center gap-2 shadow-sm dark: transition-all disabled:opacity-50"
                  >
                    {isSubmitting ? 'Placing Order...' : 'Confirm & Place Order'}
                  </button>

                  <div className="pt-2 text-[11px] text-slate-500 text-center flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Warranty terms are stated on each product page.</span>
                  </div>
                </div>
              </div>
            </div>
          </form>
        )}
      </main>

      <Footer />
    </div>
  );
}
