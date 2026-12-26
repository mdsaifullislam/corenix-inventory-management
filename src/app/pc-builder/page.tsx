'use client';

import { showToast } from '@/components/Toast';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { effectivePrice, formatTaka } from '@/lib/pricing';
import { effectiveStockStatus, websiteStockQty } from '@/lib/inventory-sync-shared';
import { amountInWords } from '@/lib/quote-config';
import { fetchSiteSettings, settingValue, type SiteSettingsMap } from '@/lib/site';
import { useSiteName } from '@/components/SiteNameProvider';
import { useCart } from '@/context/CartContext';
import { useEmiConfig } from '@/components/EmiConfigProvider';
import { lowestEmiMonthly } from '@/lib/emi-config-shared';
import {
  Cpu,
  Layers,
  Zap,
  HardDrive,
  Monitor,
  Fan,
  Box,
  Keyboard,
  Mouse,
  BatteryCharging,
  Wifi,
  Package,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Plus,
  Trash2,
  ShoppingCart,
  Share2,
  Printer,
  Search,
  X,
  Check,
  FileText,
  Eye,
  EyeOff,
  Mail,
  MapPin,
  Globe,
  Receipt,
  Copy,
  PlusCircle,
  Clock,
  Truck,
  PhoneCall,
} from 'lucide-react';
import CompareButton from '@/components/compare/CompareButton';

interface ComponentSlot {
  key: string;
  name: string;
  categoryLabel: string;
  icon: any;
  required: boolean;
  product: any | null;
  baseWattage: number;
  isCustom?: boolean;
  // Set only for slots built from the admin PC Builder category
  // configuration: the slot category id plus all descendant category ids.
  // Products match the slot purely by catalogue category, so new products
  // in the category appear automatically.
  categoryIds?: number[];
  categorySlug?: string;
  // Admin-chosen icon/image for this slot (Admin → PC Builder). When set
  // it is shown instead of the built-in icon.
  imageUrl?: string | null;
}

// Icon / required / wattage defaults for slots built from the admin's
// selected categories, matched by category name/slug keywords so the
// configured builder keeps the look and behaviour of the built-in slots.
function slotMetaForCategory(name: string, slug: string): { icon: any; required: boolean; baseWattage: number } {
  const text = `${slug || ''} ${name || ''}`.toLowerCase();
  if (text.includes('ups')) return { icon: BatteryCharging, required: false, baseWattage: 0 };
  if (text.includes('processor') || text.includes('cpu')) return { icon: Cpu, required: true, baseWattage: 125 };
  if (text.includes('motherboard')) return { icon: Layers, required: true, baseWattage: 50 };
  if (text.includes('cooler') || text.includes('cooling') || text.includes('fan')) return { icon: Fan, required: false, baseWattage: 15 };
  if (text.includes('ram') || text.includes('memory')) return { icon: Layers, required: true, baseWattage: 20 };
  if (text.includes('storage') || text.includes('ssd') || text.includes('hdd') || text.includes('hard disk')) return { icon: HardDrive, required: true, baseWattage: 10 };
  if (text.includes('graphics') || text.includes('gpu')) return { icon: Zap, required: false, baseWattage: 220 };
  if (text.includes('power supply') || text.includes('psu')) return { icon: Zap, required: true, baseWattage: 0 };
  if (text.includes('case') || text.includes('casing') || text.includes('chassis')) return { icon: Box, required: true, baseWattage: 0 };
  if (text.includes('monitor') || text.includes('display')) return { icon: Monitor, required: false, baseWattage: 0 };
  if (text.includes('keyboard')) return { icon: Keyboard, required: false, baseWattage: 5 };
  if (text.includes('mouse')) return { icon: Mouse, required: false, baseWattage: 5 };
  if (text.includes('network') || text.includes('wifi') || text.includes('lan')) return { icon: Wifi, required: false, baseWattage: 5 };
  return { icon: Package, required: false, baseWattage: 10 };
}

// The one PC Builder price: live scheduled special price wins over the
// plain discount, exactly as cards/detail/cart charge it. Total, slot
// rows, modal, quotation, WhatsApp and copy-text all use this, so the
// lines always sum to the total shown.
function slotPrice(product: any): number {
  if (!product) return 0;
  return effectivePrice(product.selling_price, product.discount_price, product.special_price);
}

export default function PcBuilderPage() {
  const siteName = useSiteName();
  // Shop website/address/phone for the quotation header/footer come
  // from Admin → Site Settings; blank = hidden, never hard-coded.
  const [siteSettings, setSiteSettings] = useState<SiteSettingsMap>({});
  useEffect(() => {
    let cancelled = false;
    fetchSiteSettings().then((s) => { if (!cancelled) setSiteSettings(s); });
    return () => { cancelled = true; };
  }, []);
  const shopWebsite = settingValue(siteSettings, 'website', 'site_url');
  const shopAddress = settingValue(siteSettings, 'address', 'contact_address', 'shop_address');
  const shopPhone = settingValue(siteSettings, 'phone', 'hotline', 'contact_phone');
  const [slots, setSlots] = useState<ComponentSlot[]>([
    { key: 'cpu', name: 'Processor (CPU)', categoryLabel: 'Processor', icon: Cpu, required: true, product: null, baseWattage: 125 },
    { key: 'motherboard', name: 'Motherboard', categoryLabel: 'Motherboard', icon: Layers, required: true, product: null, baseWattage: 50 },
    { key: 'cooler', name: 'CPU Cooler', categoryLabel: 'Cooler', icon: Fan, required: false, product: null, baseWattage: 15 },
    { key: 'ram', name: 'RAM 1 (Primary Memory)', categoryLabel: 'RAM', icon: Layers, required: true, product: null, baseWattage: 20 },
    { key: 'ram2', name: 'RAM 2 (Secondary Memory / Dual Channel)', categoryLabel: 'RAM', icon: Layers, required: false, product: null, baseWattage: 20 },
    { key: 'storage', name: 'Storage 1 (Primary SSD / M.2)', categoryLabel: 'SSD / Storage', icon: HardDrive, required: true, product: null, baseWattage: 10 },
    { key: 'storage2', name: 'Storage 2 (Secondary Storage / HDD)', categoryLabel: 'SSD / Storage', icon: HardDrive, required: false, product: null, baseWattage: 10 },
    { key: 'gpu', name: 'Graphics Card (GPU)', categoryLabel: 'Graphics Card', icon: Zap, required: false, product: null, baseWattage: 220 },
    { key: 'psu', name: 'Power Supply (PSU)', categoryLabel: 'Power Supply', icon: Zap, required: true, product: null, baseWattage: 0 },
    { key: 'case', name: 'Casing / PC Case', categoryLabel: 'PC Case', icon: Box, required: true, product: null, baseWattage: 0 },
    { key: 'monitor', name: 'Monitor / Display', categoryLabel: 'Monitors', icon: Monitor, required: false, product: null, baseWattage: 0 },
    { key: 'keyboard', name: 'Keyboard', categoryLabel: 'Keyboard', icon: Keyboard, required: false, product: null, baseWattage: 5 },
    { key: 'mouse', name: 'Gaming Mouse', categoryLabel: 'Mouse', icon: Mouse, required: false, product: null, baseWattage: 5 },
    { key: 'network', name: 'Wi-Fi Adapter / LAN Card', categoryLabel: 'Networking', icon: Wifi, required: false, product: null, baseWattage: 5 },
    { key: 'ups', name: 'UPS (Power Backup)', categoryLabel: 'UPS', icon: BatteryCharging, required: false, product: null, baseWattage: 0 },
  ]);

  // Perf round 3: products load per slot, on demand, when a slot modal
  // opens — not the whole builder pool on page load. Configured slots
  // fetch only their category ids; legacy (unconfigured) slots share one
  // deferred pool fetch on first modal open, because their matching is
  // the client-side keyword heuristic below and cannot be narrowed by
  // category server-side without changing which products appear.
  const [slotProducts, setSlotProducts] = useState<Record<string, any[]>>({});
  const slotCacheRef = useRef<Record<string, any[]>>({});
  const [slotLoading, setSlotLoading] = useState<boolean>(false);
  const [selectingSlot, setSelectingSlot] = useState<string | null>(null);
  const [modalSearch, setModalSearch] = useState<string>('');
  const [modalBrandFilter, setModalBrandFilter] = useState<string>('all');
  const [modalSort, setModalSort] = useState<'price_asc' | 'price_desc' | 'featured'>('featured');
  const [hideOutOfStockInModal, setHideOutOfStockInModal] = useState<boolean>(false);
  const [shareCode, setShareCode] = useState<string>('');

  // Feature: Hide unselected components option
  const [hideUnselected, setHideUnselected] = useState<boolean>(false);

  // Feature: Quotation Modal / Print View
  const [showQuotationModal, setShowQuotationModal] = useState<boolean>(false);
  const [quotationIncludeEmpty, setQuotationIncludeEmpty] = useState<boolean>(false);
  const [quotationCustomerName, setQuotationCustomerName] = useState<string>('Valued Client');
  const [quotationCustomerPhone, setQuotationCustomerPhone] = useState<string>('');
  const [quotationRefNumber, setQuotationRefNumber] = useState<string>('');
  const [quotationDate, setQuotationDate] = useState<string>('');
  const [copiedQuote, setCopiedQuote] = useState<boolean>(false);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);

  // Custom component input state
  const [showAddCustomSlot, setShowAddCustomSlot] = useState<boolean>(false);
  const [customSlotName, setCustomSlotName] = useState<string>('');
  const [customSlotCategory, setCustomSlotCategory] = useState<string>('accessories');

  // Helper: Strictly ensure only "In Stock" products can be added to PC Builder
  const isProductEligibleForPcBuilder = (p: any): boolean => {
    if (!p) return false;
    // Effective website status: synced with website derives from real
    // inventory, not synced (default) manual status governs.
    return effectiveStockStatus(p) === 'In Stock';
  };

  // Load the admin PC Builder configuration (slots). Products are NOT
  // fetched here any more (perf round 3) — each slot loads its own list
  // when its modal opens (see the selectingSlot effect below). A URL
  // pre-selection (?select=gpu&pid=12) fetches just that one product.
  useEffect(() => {
    // Config first, then pre-selection, so a pre-selection applied while
    // loading is not overwritten when configured slots arrive.
    fetch('/api/pc-builder')
      .then(res => res.json())
      .then(config => {
        if (config && config.configured && Array.isArray(config.slots) && config.slots.length) {
          setSlots(
            config.slots.map((s: any) => {
              const meta = slotMetaForCategory(s.name || '', s.category_slug || '');
              return {
                key: s.key,
                name: s.name,
                categoryLabel: s.name,
                icon: meta.icon,
                required: meta.required,
                product: null,
                baseWattage: meta.baseWattage,
                categoryIds: Array.isArray(s.category_ids) ? s.category_ids.map(Number) : [Number(s.category_id)],
                categorySlug: s.category_slug || '',
                imageUrl: s.image_url || null,
              } as ComponentSlot;
            })
          );
        }
      })
      .catch(() => {})
      .finally(() => {
        if (typeof window === 'undefined') return;
        const urlParams = new URLSearchParams(window.location.search);
        const buildParam = urlParams.get('build');
        if (buildParam) {
          const pairs = buildParam
            .split(',')
            .map((pair) => pair.split(':'))
            .filter(([key, pid]) => key && Number(pid) > 0)
            .map(([key, pid]) => ({ key, pid: Number(pid) }));
          if (pairs.length) {
            fetch(`/api/products?ids=${pairs.map((p) => p.pid).join(',')}&limit=${pairs.length}`)
              .then((res) => res.json())
              .then((data) => {
                const byId = new Map((Array.isArray(data.products) ? data.products : []).map((p: any) => [Number(p.id), p]));
                setSlots((prev) =>
                  prev.map((s) => {
                    const pair = pairs.find((p) => p.key === s.key);
                    const product = pair ? byId.get(pair.pid) : null;
                    if (!product || !isProductEligibleForPcBuilder(product)) return s;
                    if (!isProductMatchForSlot(product, s.key, prev)) return s;
                    return { ...s, product };
                  })
                );
              })
              .catch(() => {});
          }
        }
        const selectSlot = urlParams.get('select');
        const pidStr = urlParams.get('pid');
        if (!selectSlot || !pidStr) return;
        const pid = parseInt(pidStr, 10);
        if (!pid) return;
        fetch(`/api/products?ids=${pid}&limit=1`)
          .then(res => res.json())
          .then(data => {
            const targetProduct = Array.isArray(data.products) ? data.products[0] : null;
            if (!targetProduct) return;
            if (!isProductEligibleForPcBuilder(targetProduct)) {
              showToast(`Notice: Only "In Stock" products can be added to the PC Builder. "${targetProduct.name}" is currently marked as "${effectiveStockStatus(targetProduct)}".`, 'warning');
              return;
            }
            setSlots(prev => {
              const legacyMatch = prev.some(
                s => s.key === selectSlot || s.key.startsWith(selectSlot)
              );
              return prev.map(s => {
                const matchesLegacy =
                  s.key === selectSlot || (selectSlot === 'gpu' && s.key === 'gpu') || s.key.startsWith(selectSlot);
                // Configured slots have cat_<id> keys, so when no legacy
                // key matches, fall back to the slot whose configured
                // category contains this product.
                const matchesConfigured =
                  !legacyMatch && !!s.categoryIds && s.categoryIds.includes(Number(targetProduct.category_id));
                if (!matchesLegacy && !matchesConfigured) return s;
                // The ids lookup returns any published product; only
                // pre-select when it actually belongs in this slot (the
                // old whole-pool fetch enforced this implicitly).
                if (!isProductMatchForSlot(targetProduct, s.key, prev)) return s;
                return { ...s, product: targetProduct };
              });
            });
          })
          .catch(() => {});
      });

    // Generate quotation reference code & date
    const randomCode = 'CRX-QT-2026-' + Math.floor(1000 + Math.random() * 9000);
    setQuotationRefNumber(randomCode);
    const today = new Date();
    setQuotationDate(today.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Strict helper: ensure products match ONLY their designated category
  const isProductMatchForSlot = (p: any, slotKey: string, slotList: ComponentSlot[] = slots): boolean => {
    // Admin-configured slots match purely by catalogue category (the slot
    // category plus its descendants). This is what lets newly added
    // products appear automatically without any product-level assignment.
    const configuredSlot = slotList.find(s => s.key === slotKey);
    if (configuredSlot && configuredSlot.categoryIds && configuredSlot.categoryIds.length) {
      return configuredSlot.categoryIds.includes(Number(p.category_id));
    }

    const comp = (p.pc_builder_component || '').toLowerCase().trim();
    const catSlug = (p.category_slug || '').toLowerCase().trim();
    const catName = (p.category_name || '').toLowerCase().trim();
    const name = (p.name || '').toLowerCase().trim();

    // 0. Primary Gate: If PC builder customizer is explicitly disabled or not a component, exclude
    if (p.is_pc_builder === 0 || p.is_pc_builder === false || p.is_pc_builder === '0' || (!p.is_pc_builder && !p.pc_builder_component)) {
      return false;
    }

    // 1. GLOBAL EXCLUSION: Complete pre-built systems, laptops, or non-DIY categories must NEVER leak
    const isLaptop =
      catSlug.includes('laptop') ||
      catName.toLowerCase().includes('laptop') ||
      name.includes('laptop') ||
      name.includes('notebook') ||
      name.includes('macbook');

    if (isLaptop) {
      return false;
    }

    const isCompletePrebuiltPC =
      catSlug.includes('desktop-pc') ||
      catSlug.includes('brand-pc') ||
      catSlug.includes('all-in-one') ||
      catName.toLowerCase().includes('desktop pc') ||
      catName.toLowerCase().includes('brand pc') ||
      catName.toLowerCase().includes('all-in-one') ||
      catSlug.includes('mac-') ||
      catSlug.includes('apple-') ||
      catSlug.includes('imac') ||
      catSlug.includes('server') ||
      catName.toLowerCase().includes('server') ||
      catSlug.includes('software') ||
      name.includes('desktop pc') ||
      name.includes('brand desktop') ||
      name.includes('commercial desktop') ||
      name.includes('prodesk') ||
      name.includes('elitedesk') ||
      name.includes('thinkcentre') ||
      name.includes('optiplex') ||
      name.includes('vostro') ||
      name.includes('omen 45l') ||
      name.includes('expertcenter') ||
      name.includes('alienware aurora') ||
      name.includes('ideacentre') ||
      name.includes('legion tower') ||
      name.includes('mini tower') ||
      name.includes('sff pc') ||
      name.includes('gaming desktop') ||
      name.includes('all-in-one') ||
      name.includes('mac mini') ||
      name.includes('mac studio') ||
      name.includes('imac');

    if (isCompletePrebuiltPC) {
      return false;
    }

    // Normalize secondary slots
    const targetSlot = slotKey === 'ram2' ? 'ram' : slotKey === 'storage2' ? 'storage' : slotKey;

    // Strict slot-to-category whitelist
    switch (targetSlot) {
      case 'cpu': {
        if (catSlug.includes('cooler') || catName.toLowerCase().includes('cooler') || name.includes('cooler') || name.includes('motherboard') || catSlug.includes('motherboard')) return false;
        return (
          comp === 'cpu' ||
          catSlug.includes('processor') ||
          catSlug.includes('cpu') ||
          catName.toLowerCase().includes('processor') ||
          catName.toLowerCase().includes('cpu')
        );
      }

      case 'motherboard': {
        if (catSlug.includes('processor') || catName.includes('processor') || catSlug.includes('cooler') || catSlug.includes('ram')) return false;
        return (
          comp === 'motherboard' ||
          catSlug.includes('motherboard') ||
          catSlug.includes('mobo') ||
          catName.includes('motherboard')
        );
      }

      case 'cooler': {
        return (
          comp === 'cooler' ||
          catSlug.includes('cooler') ||
          catSlug.includes('cooling') ||
          catSlug.includes('aio') ||
          catName.includes('cooler')
        );
      }

      case 'ram': {
        if (catSlug.includes('motherboard') || catName.includes('motherboard') || catSlug.includes('case') || catSlug.includes('gpu') || catSlug.includes('graphics') || catSlug.includes('laptop') || catSlug.includes('server')) return false;
        return (
          comp === 'ram' ||
          catSlug.includes('ram') ||
          catSlug.includes('memory') ||
          catName.includes('ram') ||
          catName.includes('memory') ||
          name.includes('ddr5') ||
          name.includes('ddr4') ||
          name.includes('desktop ram')
        );
      }

      case 'storage': {
        if (catSlug.includes('ram') || catName.includes('ram') || catSlug.includes('motherboard') || catSlug.includes('gpu')) return false;
        return (
          comp === 'storage' ||
          catSlug.includes('storage') ||
          catSlug.includes('ssd') ||
          catSlug.includes('hdd') ||
          catSlug.includes('nvme') ||
          catSlug.includes('m2') ||
          catName.includes('storage') ||
          catName.includes('ssd') ||
          catName.includes('hard drive')
        );
      }

      case 'gpu': {
        return (
          comp === 'gpu' ||
          catSlug.includes('graphics') ||
          catSlug.includes('gpu') ||
          catSlug.includes('video-card') ||
          catName.includes('graphics card') ||
          catName.includes('geforce') ||
          catName.includes('radeon')
        );
      }

      case 'psu': {
        if (catSlug.includes('ups') || catName.includes('ups') || name.includes('ups')) return false;
        return (
          comp === 'psu' ||
          catSlug.includes('power-supply') ||
          catSlug.includes('psu') ||
          catName.includes('power supply')
        );
      }

      case 'case': {
        return (
          comp === 'case' ||
          catSlug.includes('casing') ||
          catSlug.includes('pc-case') ||
          catSlug.includes('case') ||
          catSlug.includes('chassis') ||
          catName.includes('casing') ||
          catName.includes('pc case')
        );
      }

      case 'monitor': {
        return (
          comp === 'monitor' ||
          catSlug.includes('monitor') ||
          catSlug.includes('display') ||
          catName.includes('monitor')
        );
      }

      case 'keyboard': {
        return (
          comp === 'keyboard' ||
          catSlug.includes('keyboard') ||
          catName.includes('keyboard')
        );
      }

      case 'mouse': {
        if (name.includes('mousepad') || name.includes('mouse pad')) return false;
        return (
          comp === 'mouse' ||
          catSlug.includes('gaming-mouse') ||
          catSlug.includes('mouse') ||
          catSlug.includes('mice') ||
          catName.includes('mouse')
        );
      }

      case 'network': {
        if (
          catSlug.includes('motherboard') ||
          catName.includes('motherboard') ||
          name.includes('motherboard') ||
          name.includes('mainboard') ||
          name.includes('power adapter') ||
          name.includes('charger') ||
          name.includes('hdmi adapter') ||
          name.includes('displayport') ||
          name.includes('router') ||
          name.includes('access point') ||
          name.includes('switch')
        ) {
          return false;
        }
        return (
          comp === 'network' ||
          comp === 'wifi' ||
          comp === 'lan' ||
          catSlug.includes('network-adapter') ||
          catSlug.includes('lan-card') ||
          catSlug.includes('network') ||
          catSlug.includes('adapter') ||
          catName.includes('network adapter') ||
          catName.includes('network') ||
          catName.includes('lan') ||
          catName.includes('wifi') ||
          name.includes('wifi') ||
          name.includes('wi-fi') ||
          name.includes('wireless adapter') ||
          name.includes('lan card') ||
          name.includes('network adapter') ||
          name.includes('ethernet adapter') ||
          name.includes('pci-e network') ||
          name.includes('pcie wifi') ||
          name.includes('usb wifi') ||
          name.includes('usb wireless') ||
          name.includes('gigabit pci') ||
          name.includes('wireless nano') ||
          name.includes('dual band wireless')
        );
      }

      case 'ups': {
        return (
          comp === 'ups' ||
          catSlug.includes('ups') ||
          catName.includes('ups')
        );
      }

      default:
        return comp === targetSlot;
    }
  };

  // Load the opened slot's products on demand (perf round 3), cached per
  // slot for the session; the API response also carries a 5-minute
  // browser cache. Custom slots never match catalogue products (existing
  // behaviour), so they fetch nothing.
  useEffect(() => {
    if (!selectingSlot) {
      setSlotLoading(false);
      return;
    }
    const slot = slots.find(s => s.key === selectingSlot);
    if (!slot || slot.isCustom) {
      setSlotLoading(false);
      return;
    }
    const cacheKey = slot.categoryIds && slot.categoryIds.length ? slot.key : '__legacy_pool__';
    const cached = slotCacheRef.current[cacheKey];
    if (cached) {
      setSlotLoading(false);
      setSlotProducts(prev =>
        prev[selectingSlot] === cached ? prev : { ...prev, [selectingSlot]: cached }
      );
      return;
    }
    let live = true;
    setSlotLoading(true);
    const params = new URLSearchParams({ pc_builder: '1', limit: '5000' });
    if (slot.categoryIds && slot.categoryIds.length) {
      params.set('categories', slot.categoryIds.join(','));
    }
    fetch(`/api/products?${params.toString()}`)
      .then(res => res.json())
      .then(data => {
        if (!live || !Array.isArray(data.products)) return;
        const uniqueMap = new Map();
        data.products.forEach((prod: any) => {
          if (prod && prod.id && !uniqueMap.has(prod.id)) uniqueMap.set(prod.id, prod);
        });
        const prods = Array.from(uniqueMap.values());
        slotCacheRef.current[cacheKey] = prods;
        setSlotProducts(prev => ({ ...prev, [selectingSlot]: prods }));
      })
      .catch(() => {
        // Leave uncached so reopening the slot retries.
        if (live) setSlotProducts(prev => ({ ...prev, [selectingSlot]: prev[selectingSlot] || [] }));
      })
      .finally(() => {
        if (live) setSlotLoading(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectingSlot, slots]);

  const availableProducts = selectingSlot ? slotProducts[selectingSlot] || [] : [];

  // Filter products for the active selecting slot modal
  const slotFilteredProducts = useMemo(() => {
    if (!selectingSlot) return [];

    // 1. Strict component slot filtering
    let list = availableProducts.filter(p => isProductMatchForSlot(p, selectingSlot));

    // 2. Modal brand filter
    if (modalBrandFilter !== 'all') {
      list = list.filter(p => (p.brand_name || '').toLowerCase() === modalBrandFilter.toLowerCase());
    }

    // 3. Modal text search
    if (modalSearch.trim()) {
      const q = modalSearch.toLowerCase().trim();
      list = list.filter(p =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.brand_name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.model || '').toLowerCase().includes(q)
      );
    }

    // 4. Filter out non-instock if in-stock only toggle is checked
    if (hideOutOfStockInModal) {
      list = list.filter(p => isProductEligibleForPcBuilder(p));
    }

    // 5. Sort
    list = [...list].sort((a, b) => {
      const priceA = slotPrice(a);
      const priceB = slotPrice(b);
      if (modalSort === 'price_asc') return priceA - priceB;
      if (modalSort === 'price_desc') return priceB - priceA;
      return (b.id || 0) - (a.id || 0);
    });

    // 6. Ensure uniqueness by ID
    const seen = new Set<number>();
    return list.filter(p => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [availableProducts, selectingSlot, modalBrandFilter, modalSearch, modalSort, hideOutOfStockInModal]);

  // Unique brands in the current slot modal
  const modalAvailableBrands = useMemo(() => {
    if (!selectingSlot) return [];
    const set = new Set<string>();
    availableProducts
      .filter(p => isProductMatchForSlot(p, selectingSlot))
      .forEach(p => {
        if (p.brand_name) set.add(p.brand_name);
      });
    return Array.from(set).sort();
  }, [availableProducts, selectingSlot]);

  // Total arithmetic price calculation
  const totalPrice = useMemo(() => {
    return slots.reduce((sum, slot) => {
      if (!slot.product) return sum;
      const priceNum = slotPrice(slot.product);
      return sum + (isNaN(priceNum) ? 0 : priceNum);
    }, 0);
  }, [slots]);

  // Selected components count
  // EMI-from figure follows Admin → EMI Calculator: lowest monthly
  // across enabled banks/tenures with per-tenure charges; null hides it.
  const emiConfig = useEmiConfig();
  const emiFrom = lowestEmiMonthly(emiConfig, totalPrice);

  const selectedCount = useMemo(() => {
    return slots.filter(s => s.product !== null).length;
  }, [slots]);

  // Filtered slots according to hideUnselected toggle
  const visibleSlots = useMemo(() => {
    if (hideUnselected) {
      return slots.filter(s => s.product !== null);
    }
    return slots;
  }, [slots, hideUnselected]);

  // Total wattage calculation
  const totalWattage = useMemo(() => {
    return slots.reduce((sum, slot) => {
      if (!slot.product) return sum;
      return sum + (slot.baseWattage || 30);
    }, 100);
  }, [slots]);

  const recommendedPsuWattage = Math.ceil((totalWattage * 1.3) / 50) * 50;

  // Compatibility engine
  const findSlotProduct = (legacyKey: string, keyword: string) =>
    (
      slots.find(s => s.key === legacyKey) ||
      slots.find(s => `${s.categorySlug || ''} ${s.name}`.toLowerCase().includes(keyword))
    )?.product;
  const cpu = findSlotProduct('cpu', 'processor');
  const mobo = findSlotProduct('motherboard', 'motherboard');
  const ram1 = findSlotProduct('ram', 'ram');
  const ram2 = slots.find(s => s.key === 'ram2')?.product;
  const psu = findSlotProduct('psu', 'power supply');

  let compatibilityStatus: 'compatible' | 'warning' | 'incompatible' = 'compatible';
  let compatibilityMessage = 'All currently selected components are compatible.';

  if (cpu && mobo) {
    const cpuName = cpu.name.toLowerCase();
    const moboName = mobo.name.toLowerCase();

    // Check AMD vs Intel mismatch
    const isCpuAmd = cpuName.includes('amd') || cpuName.includes('ryzen');
    const isCpuIntel = cpuName.includes('intel') || cpuName.includes('core i') || cpuName.includes('ultra');
    const isMoboAmd = moboName.includes('am5') || moboName.includes('x870') || moboName.includes('b650') || moboName.includes('x670') || moboName.includes('am4');
    const isMoboIntel = moboName.includes('lga') || moboName.includes('b760') || moboName.includes('z790') || moboName.includes('z890') || moboName.includes('b660');

    if (isCpuAmd && isMoboIntel) {
      compatibilityStatus = 'incompatible';
      compatibilityMessage = 'Socket Incompatibility: AMD Ryzen processor cannot be installed on an Intel motherboard.';
    } else if (isCpuIntel && isMoboAmd) {
      compatibilityStatus = 'incompatible';
      compatibilityMessage = 'Socket Incompatibility: Intel processor cannot be installed on an AMD AM5/AM4 motherboard.';
    }
  }

  // RAM compatibility check
  const activeRams = [ram1, ram2].filter(Boolean);
  if (mobo && activeRams.length > 0) {
    const moboName = mobo.name.toLowerCase();
    activeRams.forEach(r => {
      const ramName = r.name.toLowerCase();
      if (moboName.includes('ddr5') && ramName.includes('ddr4')) {
        compatibilityStatus = 'incompatible';
        compatibilityMessage = 'Memory Incompatibility: Motherboard supports DDR5, but DDR4 RAM was selected.';
      } else if (moboName.includes('ddr4') && ramName.includes('ddr5')) {
        compatibilityStatus = 'incompatible';
        compatibilityMessage = 'Memory Incompatibility: Motherboard supports DDR4, but DDR5 RAM was selected.';
      }
    });
  }

  if (psu && totalWattage > 500) {
    const psuWattageMatch = psu.name.match(/(\d+)W/i);
    if (psuWattageMatch && parseInt(psuWattageMatch[1]) < totalWattage) {
      compatibilityStatus = 'warning';
      compatibilityMessage = `Power Warning: Selected PSU (${psuWattageMatch[1]}W) is lower than recommended capacity (${recommendedPsuWattage}W).`;
    }
  }

  const handleSelectProduct = (slotKey: string, product: any) => {
    if (!isProductEligibleForPcBuilder(product)) {
      showToast(`Only "In Stock" products can be added to the PC Builder. ("${product.name}" is currently ${effectiveStockStatus(product)})`, 'warning');
      return;
    }
    setSlots(slots.map(s => s.key === slotKey ? { ...s, product } : s));
    setSelectingSlot(null);
    setModalSearch('');
    setModalBrandFilter('all');
  };

  const handleRemoveProduct = (slotKey: string) => {
    setSlots(slots.map(s => s.key === slotKey ? { ...s, product: null } : s));
  };

  const handleAddCustomSlot = () => {
    if (!customSlotName.trim()) return;
    const key = 'custom_' + Date.now();
    const newSlot: ComponentSlot = {
      key,
      name: customSlotName.trim(),
      categoryLabel: customSlotCategory,
      icon: PlusCircle,
      required: false,
      product: null,
      baseWattage: 10,
      isCustom: true,
    };
    setSlots([...slots, newSlot]);
    setCustomSlotName('');
    setShowAddCustomSlot(false);
  };

  const handleDeleteCustomSlot = (slotKey: string) => {
    setSlots(slots.filter(s => s.key !== slotKey));
  };

  const handleShare = async () => {
    const pairs = slots
      .filter((s) => s.product && !s.key.startsWith('custom_'))
      .map((s) => `${s.key}:${s.product.id}`);
    if (!pairs.length) {
      showToast('Select at least one component first, then share the build link.', 'warning');
      return;
    }
    const url = `${window.location.origin}/pc-builder?build=${encodeURIComponent(pairs.join(','))}`;
    setShareCode(url);
    try {
      await navigator.clipboard.writeText(url);
      showToast('Build link copied. Anyone opening it sees this build.', 'success');
    } catch {
      showToast(`Copy this build link: ${url}`, 'success');
    }
  };

  const handleOpenQuotation = () => {
    setShowQuotationModal(true);
  };

  const handlePrintQuotation = () => {
    // Print = open the PDF quote in the browser viewer instantly;
    // print/download from there. No browser header/footer.
    handleDownloadPdf();
  };

  const missingPriceItems = slots.filter(
    s => s.product && slotPrice(s.product) <= 0
  );

  const handleDownloadPdf = async () => {
    const items = slots.map(s => ({
      productId: s.product ? s.product.id : null,
      component: s.name,
      qty: 1,
    }));
    if (!items.some(i => i.productId)) {
      showToast('Select at least one component before downloading a quote.', 'warning');
      return;
    }
    if (missingPriceItems.length > 0) {
      const ok = window.confirm(
        `${missingPriceItems.length} selected item(s) have no price and will show as "Price on request" in the PDF. Continue?`
      );
      if (!ok) return;
    }
    setDownloadingPdf(true);
    const win = window.open('', '_blank');
    if (win) win.document.write('<title>Generating quote…</title><p style="font-family:sans-serif;padding:24px">Generating your PDF quote…</p>');
    try {
      const res = await fetch('/api/quote/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          customer: { name: quotationCustomerName, phone: quotationCustomerPhone },
          compatibilityNote: `Estimated build power: ${totalWattage}W. Recommended PSU: ${recommendedPsuWattage}W or higher.`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not generate the PDF quote.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      // Open in the browser's PDF viewer first; download from there.
      if (win) win.location.href = url;
      if (!win) {
        // Popup blocked: fall back to direct download.
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="([^"]+)"/);
        const a = document.createElement('a');
        a.href = url;
        a.download = match ? match[1] : 'PC-Quote.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      showToast('PDF quote opened.', 'success');
    } catch (e: any) {
      if (win) win.close();
      showToast(e.message || 'Could not generate the PDF quote.', 'error');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleWhatsAppShare = () => {
    const lines = slots
      .filter(s => s.product)
      .map(s => {
        const price = slotPrice(s.product);
        return `- ${s.name}: ${s.product.name} (${price > 0 ? formatTaka(price) : 'Price on request'})`;
      });
    const text = [
      'My PC Build Quotation',
      ...lines,
      `Total: ${formatTaka(totalPrice)} (${amountInWords(totalPrice)})`,
      'Please share the PDF quote for full details.',
    ].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const handleCopyQuotationText = () => {
    const lines = [
      '========================================',
      `${siteName} - PC BUILD QUOTATION`,
      `Quotation Ref: ${quotationRefNumber} | Date: ${quotationDate}`,
      `Customer: ${quotationCustomerName} ${quotationCustomerPhone ? `(${quotationCustomerPhone})` : ''}`,
      '========================================',
      '',
    ];

    const activeList = quotationIncludeEmpty ? slots : slots.filter(s => s.product);
    activeList.forEach((s, idx) => {
      if (s.product) {
        const price = slotPrice(s.product);
        lines.push(`${idx + 1}. [${s.name}] ${s.product.name}`);
        lines.push(`   SKU: ${s.product.sku} | Warranty: ${s.product.warranty_period || '1 Year'} | Price: ${price > 0 ? formatTaka(price) : 'Price on request'}`);
      } else {
        lines.push(`${idx + 1}. [${s.name}] (Not Selected)`);
      }
    });

    lines.push('');
    lines.push('----------------------------------------');
    lines.push(`TOTAL BUILD PRICE: ${formatTaka(totalPrice)} (${amountInWords(totalPrice)})`);
    lines.push('Prices are in BDT and include VAT where applicable.');
    if (shopWebsite) lines.push(`Website: ${shopWebsite}`);
    if (shopPhone) lines.push(`Phone: ${shopPhone}`);
    if (shopAddress) lines.push(`Address: ${shopAddress}`);
    lines.push('========================================');

    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedQuote(true);
    setTimeout(() => setCopiedQuote(false), 2500);
  };

  const { addToCart } = useCart();
  const handleAddToCart = () => {
    const selected = slots.filter(s => s.product);
    if (selected.length === 0) {
      showToast('Please select at least one component to add your build to cart.', 'warning');
      return;
    }
    // Actually add every component at the same slotPrice the total uses
    // (special price included); unpriced items cannot be charged, skip
    // them honestly instead of adding them at ৳0.
    let added = 0;
    let addedTotal = 0;
    let skipped = 0;
    selected.forEach(s => {
      const price = slotPrice(s.product);
      if (price <= 0) {
        skipped += 1;
        return;
      }
      const regular = Number(s.product.selling_price) || 0;
      addToCart({
        id: s.product.id,
        productId: Number(s.product.id) || undefined,
        name: s.product.name,
        slug: s.product.slug,
        sku: s.product.sku,
        price,
        originalPrice: price < regular ? regular : undefined,
        image: s.product.primary_image || '',
        warranty: s.product.warranty_period,
      });
      added += 1;
      addedTotal += price;
    });
    if (added === 0) {
      showToast('None of the selected components has a price yet — call us for a quote.', 'warning');
      return;
    }
    showToast(
      `Success! Added ${added} custom build component${added === 1 ? '' : 's'} to cart (Total: ${formatTaka(addedTotal)}).` +
        (skipped ? ` ${skipped} unpriced item${skipped === 1 ? '' : 's'} skipped.` : ''),
      'success'
    );
  };

  const activeSlotObj = slots.find(s => s.key === selectingSlot);

  // Filtered slots for Quotation modal
  const quotationSlots = quotationIncludeEmpty ? slots : slots.filter(s => s.product !== null);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      {/* Hide on print */}
      <div className="print:hidden">
        <Navbar />
      </div>

      <main className="flex-1 max-w-5xl mx-auto px-4 py-6 w-full print:p-0 print:m-0 print:max-w-none">
        {/* Header Section (Hidden in print) */}
        <div className="print:hidden p-5 sm:p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 mb-6 flex items-center justify-between flex-wrap gap-4 shadow-xs">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              Custom PC Builder
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
              Pick parts, check compatibility and wattage, then save a PDF quotation or add the build to your cart.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Toggle Hide Unselected */}
            <button
              onClick={() => setHideUnselected(!hideUnselected)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all border ${
                hideUnselected
                  ? 'bg-green-50 border-green-300 text-green-700 dark:bg-green-500/20 dark:border-green-500/40 dark:text-green-300 shadow-2xs'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
              title="Toggle to hide empty/unselected component slots"
            >
              {hideUnselected ? <EyeOff className="w-3.5 h-3.5 text-green-700 dark:text-green-400" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{hideUnselected ? 'Selected Only' : 'Hide Missing'}</span>
              <span className="ml-0.5 px-1.5 py-0.2 rounded-md bg-white dark:bg-navy-900 text-[10px] font-mono">
                {selectedCount}/{slots.length}
              </span>
            </button>

            <button
              onClick={handleShare}
              className="px-3 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 transition-colors border border-slate-200 dark:border-slate-700"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>

            {/* Official Quotation & Print PDF Button */}
            <button
              onClick={handleOpenQuotation}
              className="px-3.5 py-1.5 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Save PDF Quotation</span>
            </button>
          </div>
        </div>

        {/* Compatibility Bar & Summary Cards (Hidden in print) */}
        <div className="print:hidden grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {/* Compatibility Box */}
          <div className="p-3.5 sm:p-4 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 flex items-start gap-3 shadow-xs">
            <div className={`p-2 rounded-md flex-shrink-0 ${
              compatibilityStatus === 'compatible'
                ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400'
                : compatibilityStatus === 'warning'
                ? 'bg-amber-50 text-amber-600 dark:bg-amber-950 dark:text-amber-400'
                : 'bg-rose-50 text-rose-600 dark:bg-rose-950 dark:text-rose-400'
            }`}>
              {compatibilityStatus === 'compatible' && <CheckCircle2 className="w-4 h-4" />}
              {compatibilityStatus === 'warning' && <AlertTriangle className="w-4 h-4" />}
              {compatibilityStatus === 'incompatible' && <XCircle className="w-4 h-4" />}
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 block">
                Status: {compatibilityStatus.toUpperCase()}
              </span>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200 mt-0.5 leading-snug">
                {compatibilityMessage}
              </p>
            </div>
          </div>

          {/* Wattage Calculation */}
          <div className="p-3.5 sm:p-4 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between shadow-xs">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 block">
                Estimated Power Draw
              </span>
              <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
                {totalWattage}W
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                Recommended PSU: <strong>{recommendedPsuWattage}W+</strong>
              </span>
              <Link
                href="/ups-calculator"
                className="inline-flex items-center gap-1 text-[10px] font-bold text-green-700 dark:text-green-400 hover:underline mt-1"
              >
                <span>Calculate UPS Backup</span>
              </Link>
            </div>
            <div className="p-2.5 rounded-md bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60">
              <Zap className="w-5 h-5" />
            </div>
          </div>

          {/* Pricing & Add to Cart */}
          <div className="p-3.5 sm:p-4 rounded-lg bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 shadow-xs">
            <div>
              <span className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400 block">
                Total Build Price
              </span>
              <div className="text-xl font-black text-green-700 dark:text-green-400 mt-0.5">
                {formatTaka(totalPrice)}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                {selectedCount} item{selectedCount === 1 ? '' : 's'} • VAT Included
              </span>
              {emiFrom && (
                <Link
                  href={`/emi-calculator?amount=${Math.round(totalPrice)}&title=${encodeURIComponent('Custom PC Build')}`}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-green-700 dark:text-green-400 hover:underline mt-1"
                >
                  <span>
                    EMI from {formatTaka(emiFrom.installment)}/mo · {emiFrom.months} months · {emiFrom.bankShortName}
                  </span>
                </Link>
              )}
            </div>

            <button
              onClick={handleAddToCart}
              className="px-4 py-2.5 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm flex-shrink-0"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>Add All</span>
            </button>
          </div>
        </div>

        {/* Filter / Status notification bar */}
        <div className="print:hidden flex items-center justify-between mb-3 px-1 flex-wrap gap-2">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            Showing <strong className="text-slate-800 dark:text-slate-200">{visibleSlots.length}</strong> {visibleSlots.length === 1 ? 'component slot' : 'component slots'}
            {hideUnselected && <span> (filtered)</span>}
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowAddCustomSlot(!showAddCustomSlot)}
              className="text-xs text-green-700 dark:text-green-400 font-bold flex items-center gap-1 hover:underline"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Add Custom Slot</span>
            </button>

            {hideUnselected && (
              <button
                onClick={() => setHideUnselected(false)}
                className="text-xs text-green-700 dark:text-green-400 font-bold hover:underline"
              >
                Show all {slots.length} slots
              </button>
            )}
          </div>
        </div>

        {/* Add Custom Component Slot Form */}
        {showAddCustomSlot && (
          <div className="print:hidden p-3.5 rounded-md bg-green-50/70 dark:bg-navy-900 border border-green-200 dark:border-slate-700 mb-4 flex items-center gap-2.5 flex-wrap animate-fadeIn">
            <input
              type="text"
              value={customSlotName}
              onChange={e => setCustomSlotName(e.target.value)}
              placeholder="Custom slot name (e.g. Extra Fan, Sound Card, Capture Card)"
              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-white"
            />
            <select
              value={customSlotCategory}
              onChange={e => setCustomSlotCategory(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300"
            >
              <option value="accessories">Accessories / Other</option>
              <option value="cooler">Cooling Fan</option>
              <option value="storage">Extra Storage</option>
              <option value="peripherals">Peripherals</option>
              <option value="network">Networking (Wi-Fi / LAN)</option>
            </select>
            <button
              onClick={handleAddCustomSlot}
              className="px-3 py-1.5 rounded-lg bg-green-700 text-white font-bold text-xs hover:bg-green-800"
            >
              Add Slot
            </button>
            <button
              onClick={() => setShowAddCustomSlot(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 text-xs"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Component Slots Grid (Interactive View) */}
        <div className="print:hidden space-y-2 mb-12">
          {visibleSlots.map((slot) => {
            const Icon = slot.icon;
            const priceNum = slot.product ? slotPrice(slot.product) : 0;

            return (
              <div
                key={slot.key}
                className={`px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-md bg-white dark:bg-navy-900 border transition-all shadow-2xs ${
                  slot.product
                    ? 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-navy-900 hover:border-slate-300 dark:hover:border-slate-600'
                    : 'border-dashed border-slate-200 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  {/* Left: Slot Type */}
                  <div className="flex items-center gap-2.5 w-48 sm:w-56 flex-shrink-0">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 overflow-hidden ${
                      slot.product
                        ? 'bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400 border border-green-100 dark:border-green-500/30'
                        : 'bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700/60'
                    }`}>
                      {slot.product?.primary_image ? (
                        // Once a product is chosen, the slot image switches
                        // from the category image/icon to the product's image.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={slot.product.primary_image} alt={slot.product.name} width={32} height={32} className="w-full h-full object-contain p-0.5" loading="lazy" decoding="async" />
                      ) : slot.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={slot.imageUrl} alt="" width={32} height={32} className="w-full h-full object-contain p-0.5" loading="lazy" decoding="async" />
                      ) : (
                        <Icon className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">
                        {slot.name}
                      </span>
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 uppercase block">
                        {slot.required ? 'Required' : slot.isCustom ? 'Custom' : 'Optional'}
                      </span>
                    </div>
                  </div>

                  {/* Middle: Selected Product Details or Placeholder */}
                  <div className="flex-1 min-w-0 px-1">
                    {slot.product ? (
                      <div className="flex items-center gap-2.5">
                        {/* The product image itself is shown in the slot
                            image box on the left once a product is chosen. */}
                        <div className="min-w-0">
                          <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                            {slot.product.name}
                          </h4>
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="text-green-700 dark:text-green-400 font-bold">
                              {priceNum > 0 ? formatTaka(priceNum) : 'Call for Price'}
                            </span>
                            <span>•</span>
                            <span className="truncate">{slot.product.warranty_period || 'Warranty: see product page'}</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400 dark:text-slate-500 italic flex items-center gap-1.5 truncate">
                        <span>Not selected</span>
                        {slot.required && <span className="text-rose-500 text-[10px] font-semibold">(Required)</span>}
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="w-36 sm:w-40 flex items-center justify-end gap-1.5 flex-shrink-0">
                    {slot.product ? (
                      <>
                        <button
                          onClick={() => { setSelectingSlot(slot.key); setModalSearch(''); setModalBrandFilter('all'); }}
                          className="flex-1 h-8 sm:h-8.5 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors flex items-center justify-center border border-slate-200 dark:border-slate-700 shadow-2xs"
                        >
                          Change
                        </button>
                        <button
                          onClick={() => handleRemoveProduct(slot.key)}
                          className="h-8 sm:h-8.5 w-8 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900 text-rose-600 dark:text-rose-400 transition-colors flex items-center justify-center flex-shrink-0 border border-rose-200 dark:border-rose-900/50 shadow-2xs"
                          title="Remove component"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => { setSelectingSlot(slot.key); setModalSearch(''); setModalBrandFilter('all'); }}
                        className="w-full h-8 sm:h-8.5 px-3 rounded-lg bg-green-50 hover:bg-green-100 dark:bg-green-500/10 dark:hover:bg-green-800/20 border border-green-200 dark:border-green-500/30 text-green-700 dark:text-green-300 font-bold text-xs flex items-center justify-center gap-1 transition-all shadow-2xs"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Choose {slot.categoryLabel}</span>
                      </button>
                    )}

                    {slot.isCustom && (
                      <button
                        onClick={() => handleDeleteCustomSlot(slot.key)}
                        className="p-1 rounded-md text-slate-400 hover:text-rose-600 ml-0.5"
                        title="Delete custom slot"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {visibleSlots.length === 0 && (
            <div className="text-center py-16 bg-white dark:bg-navy-900 rounded-lg border border-slate-200 dark:border-slate-800 p-8">
              <Package className="w-12 h-12 mx-auto text-slate-400 mb-3" />
              <h3 className="text-base font-bold text-slate-800 dark:text-white">No components currently selected</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                You have turned on &quot;Hide Missing Slots&quot;. Turn it off to choose parts and build your dream computer.
              </p>
              <button
                onClick={() => setHideUnselected(false)}
                className="mt-4 px-4 py-2 rounded-md bg-green-700 text-white dark:bg-green-500 dark:text-navy-950 font-bold text-xs"
              >
                Show All Slots
              </button>
            </div>
          )}
        </div>

        {/* Modal: Select Component from live database */}
        {selectingSlot && activeSlotObj && (
          <div className="fixed inset-0 z-50 bg-black/60 dark:bg-black/80 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 rounded-lg w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden shadow-xl">
              {/* Modal Header */}
              <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-navy-950/40">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-md bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400 border border-green-200 dark:border-green-500/30 flex items-center justify-center flex-shrink-0 overflow-hidden">
                    {activeSlotObj.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={activeSlotObj.imageUrl} alt="" width={40} height={40} className="w-full h-full object-contain p-0.5" />
                    ) : (
                      <activeSlotObj.icon className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Choose {activeSlotObj.name}
                    </h3>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Showing verified {activeSlotObj.categoryLabel} products ({slotLoading && slotFilteredProducts.length === 0 ? '…' : slotFilteredProducts.length} available)
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => setSelectingSlot(null)}
                  className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Filter Toolbar */}
              <div className="p-4 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-navy-900 space-y-3">
                <div className="flex items-center gap-3">
                  {/* Search inside modal */}
                  <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={modalSearch}
                      onChange={e => setModalSearch(e.target.value)}
                      placeholder={`Search ${activeSlotObj.categoryLabel} by name, model, specs, SKU...`}
                      className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md pl-10 pr-9 py-2 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-green-500 text-xs"
                      autoFocus
                    />
                    {modalSearch && (
                      <button
                        onClick={() => setModalSearch('')}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Sort dropdown */}
                  <select
                    value={modalSort}
                    onChange={e => setModalSort(e.target.value as any)}
                    className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-2 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-green-500 cursor-pointer"
                  >
                    <option value="featured">Featured First</option>
                    <option value="price_asc">Price: Low to High</option>
                    <option value="price_desc">Price: High to Low</option>
                  </select>

                  {/* Hide Out of Stock Toggle */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 font-semibold cursor-pointer select-none bg-slate-100 dark:bg-slate-950 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={hideOutOfStockInModal}
                      onChange={e => setHideOutOfStockInModal(e.target.checked)}
                      className="rounded text-green-700 focus:ring-0 w-3.5 h-3.5"
                    />
                    <span>In-Stock Only</span>
                  </label>
                </div>

                {/* Brand Filter Pills */}
                {modalAvailableBrands.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <span className="text-[11px] text-slate-400 font-bold mr-1">Brand:</span>
                    <button
                      onClick={() => setModalBrandFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                        modalBrandFilter === 'all'
                          ? 'bg-green-700 dark:bg-green-500 text-white dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-white'
                      }`}
                    >
                      All
                    </button>
                    {modalAvailableBrands.map(b => (
                      <button
                        key={b}
                        onClick={() => setModalBrandFilter(b)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                          modalBrandFilter.toLowerCase() === b.toLowerCase()
                            ? 'bg-green-700 dark:bg-green-500 text-white dark:text-slate-950'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-white'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Modal Products List */}
              <div className="p-4 overflow-y-auto space-y-3 flex-1 divide-y divide-slate-100 dark:divide-slate-800/60">
                {slotFilteredProducts.length > 0 ? (
                  slotFilteredProducts.map((p, pIdx) => {
                    const price = slotPrice(p);
                    const originalPrice = Number(p.selling_price || 0);
                    const hasDiscount = price > 0 && price < originalPrice;
                    const isEligible = isProductEligibleForPcBuilder(p);
                    const isOutOfStockItem = !isEligible;

                    return (
                      <div
                        key={`${p.id || 'prod'}-${pIdx}`}
                        className={`pt-3 first:pt-0 p-3.5 rounded-lg border flex items-center justify-between gap-4 transition-all ${
                          !isEligible
                            ? 'bg-rose-50/30 dark:bg-rose-950/15 border-rose-200/50 dark:border-rose-900/30 opacity-75'
                            : 'bg-slate-50 hover:bg-slate-100/90 dark:bg-slate-950/60 dark:hover:bg-slate-800/80 border-slate-200/80 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {p.primary_image ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={p.primary_image}
                              alt={p.name}
                              width={56}
                              height={56}
                              className={`w-14 h-14 object-contain bg-white dark:bg-navy-950 rounded-md p-1.5 border border-slate-200 dark:border-slate-800 flex-shrink-0 ${
                                !isEligible ? 'grayscale-[40%] opacity-60' : ''
                              }`}
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="w-14 h-14 bg-slate-50 dark:bg-navy-950 rounded-md border border-slate-200 dark:border-slate-800 flex-shrink-0 flex items-center justify-center text-slate-400" aria-hidden="true">
                              <Package className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2">
                              {p.name}
                            </h4>
                            <div className="flex items-center gap-2 mt-1 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                              {p.brand_name && (
                                <span className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-green-300 font-bold text-[10px]">
                                  {p.brand_name}
                                </span>
                              )}
                              <span className="font-mono">SKU: {p.sku}</span>
                              <span>•</span>
                              <span>{p.warranty_period || 'Warranty: see product page'}</span>
                              <span>•</span>
                              {effectiveStockStatus(p) === 'Out Of Stock' ? (
                                <span className="text-rose-600 dark:text-rose-400 font-bold flex items-center gap-1">
                                  <XCircle className="w-3.5 h-3.5 text-rose-500" />
                                  Out of Stock
                                </span>
                              ) : effectiveStockStatus(p) === 'Pre-Order' ? (
                                <span className="text-green-700 dark:text-green-400 font-bold flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5 text-green-500" />
                                  Pre-Order Only
                                </span>
                              ) : effectiveStockStatus(p) === 'Up Coming' ? (
                                <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1">
                                  Upcoming
                                </span>
                              ) : effectiveStockStatus(p) === '2-3 Days' ? (
                                <span className="text-green-700 dark:text-green-400 font-bold flex items-center gap-1">
                                  <Truck className="w-3.5 h-3.5 text-green-500" />
                                  2-3 Days Delivery
                                </span>
                              ) : effectiveStockStatus(p) === 'Call for Price' ? (
                                <span className="text-green-700 dark:text-green-400 font-bold flex items-center gap-1">
                                  <PhoneCall className="w-3.5 h-3.5 text-green-500" />
                                  Call for Price
                                </span>
                              ) : (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                  In Stock {(() => { const qty = websiteStockQty(p); return qty !== null && qty > 0 ? `(${qty} Units)` : ''; })()}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 flex-shrink-0">
                          {p.id ? <CompareButton productId={Number(p.id)} compact /> : null}
                          <div className="text-right">
                            {effectiveStockStatus(p) === 'Call for Price' ? (
                              <span className="text-xs font-bold text-green-700 dark:text-green-400 block">
                                Call for Price
                              </span>
                            ) : (
                              <>
                                <span className="text-sm font-black text-green-700 dark:text-green-400 block">
                                  {formatTaka(price)}
                                </span>
                                {hasDiscount && (
                                  <span className="text-[10px] text-slate-400 line-through block">
                                    {formatTaka(originalPrice)}
                                  </span>
                                )}
                              </>
                            )}
                          </div>

                          {!isEligible ? (
                            <button
                              disabled
                              className="px-3.5 py-2 rounded-md bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 font-bold text-xs cursor-not-allowed flex items-center gap-1.5 opacity-60 shadow-none whitespace-nowrap"
                              title={`Unavailable for PC Builder (${effectiveStockStatus(p)})`}
                            >
                              <XCircle className="w-3.5 h-3.5 text-rose-500" />
                              <span>
                                {effectiveStockStatus(p)}
                              </span>
                            </button>
                          ) : (
                            <button
                              onClick={() => handleSelectProduct(selectingSlot, p)}
                              className="px-4 py-2 rounded-md bg-green-700 hover:bg-green-800 dark:bg-green-500 dark:hover:bg-green-400 text-white dark:text-navy-950 font-bold text-xs shadow-xs transition-colors flex items-center gap-1.5"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Select</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-12 space-y-2">
                    <Package className="w-10 h-10 mx-auto text-slate-400 dark:text-slate-600" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      {slotLoading
                        ? `Loading ${activeSlotObj.categoryLabel} components…`
                        : `No ${activeSlotObj.categoryLabel} components found`}
                    </p>
                    {!slotLoading && (
                      <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                        {modalSearch
                          ? `No results match "${modalSearch}". Try clearing your search.`
                          : `No ${activeSlotObj.categoryLabel} products in stock right now.`}
                      </p>
                    )}
                    {modalSearch && (
                      <button
                        onClick={() => { setModalSearch(''); setModalBrandFilter('all'); }}
                        className="mt-2 text-green-400 text-xs hover:underline font-semibold"
                      >
                        Clear Search
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Modal: Official PC Build Quotation & Single A4 Page PDF Generator */}
        {showQuotationModal && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <div className="bg-white text-slate-900 rounded-lg w-full max-w-4xl max-h-[95vh] flex flex-col overflow-hidden shadow-xl border border-slate-300">
              {/* Modal Top Control Bar (Hidden when printing via @media print) */}
              <div className="print:hidden p-3.5 bg-slate-900 text-white flex items-center justify-between flex-wrap gap-2.5">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-green-400" />
                  <span className="font-bold text-xs sm:text-sm">Build Quotation</span>
                  <span className="text-[11px] text-slate-400 font-mono">({quotationRefNumber})</span>
                </div>

                <div className="flex items-center gap-2">
                  {/* Toggle Include Empty in Quotation */}
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer text-slate-300 hover:text-white mr-1 bg-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-700">
                    <input
                      type="checkbox"
                      checked={quotationIncludeEmpty}
                      onChange={e => setQuotationIncludeEmpty(e.target.checked)}
                      className="rounded text-green-500 focus:ring-0 w-3.5 h-3.5"
                    />
                    <span>Include Unselected Slots</span>
                  </label>

                  <button
                    onClick={handleCopyQuotationText}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700"
                    title="Copy quotation details to clipboard"
                  >
                    {copiedQuote ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedQuote ? 'Copied!' : 'Copy Text'}</span>
                  </button>

                  <button
                    onClick={handleDownloadPdf}
                    disabled={downloadingPdf}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-white font-bold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{downloadingPdf ? 'Generating…' : 'Download PDF'}</span>
                  </button>

                  <button
                    onClick={handleWhatsAppShare}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700"
                    title="Share quote summary via WhatsApp (attach the downloaded PDF manually)"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>

                  <button
                    onClick={handlePrintQuotation}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700"
                    title="Open PDF in browser to print"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>

                  <button
                    onClick={() => setShowQuotationModal(false)}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Dedicated Print & A4 Page Isolation Styles */}
              <style dangerouslySetInnerHTML={{ __html: `
                @media print {
                  @page {
                    size: A4 portrait;
                    margin: 8mm 10mm 8mm 10mm !important;
                  }
                  html, body {
                    background: #ffffff !important;
                    color: #0f172a !important;
                    font-size: 10pt !important;
                    line-height: 1.3 !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    width: 100% !important;
                    height: auto !important;
                    overflow: visible !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                  }
                  .print\\:hidden, header, footer, nav {
                    display: none !important;
                  }
                  .fixed.inset-0 {
                    position: static !important;
                    background: transparent !important;
                    padding: 0 !important;
                    margin: 0 !important;
                    display: block !important;
                    overflow: visible !important;
                  }
                  .fixed.inset-0 > div {
                    max-width: 100% !important;
                    max-height: none !important;
                    background: #ffffff !important;
                    box-shadow: none !important;
                    border: none !important;
                    border-radius: 0 !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    overflow: visible !important;
                  }
                  #quotation-printable {
                    display: block !important;
                    width: 100% !important;
                    max-width: 100% !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    background: #ffffff !important;
                    color: #0f172a !important;
                    box-shadow: none !important;
                    border: none !important;
                    overflow: visible !important;
                  }
                  #quotation-printable table {
                    width: 100% !important;
                    border-collapse: collapse !important;
                  }
                  #quotation-printable tr {
                    page-break-inside: avoid !important;
                  }
                  #quotation-printable th, #quotation-printable td {
                    padding: 4px 6px !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                  }
                }
              `}} />

              {/* Printable Quotation Content (Engineered for Exact 1-Page A4 Precision) */}
              <div id="quotation-printable" className="p-6 sm:p-8 overflow-y-auto flex-1 bg-white text-slate-900 font-sans text-xs leading-normal">
                {/* Quotation Header with Brand Name & Company Info */}
                <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3 mb-3">
                  <div>
                    <div className="flex items-center gap-2.5 mb-1.5">
                      <h2 className="text-xl font-black tracking-tight text-slate-950">
                        {siteName}
                      </h2>
                    </div>
                    <p className="text-xs font-bold text-green-700 uppercase mb-1">
                      Computer hardware shop
                    </p>
                    {(shopAddress || shopWebsite || shopPhone) && (
                      <div className="text-[11px] text-slate-700 font-medium flex items-center gap-3.5 flex-wrap">
                        {shopAddress && (
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-600" />
                            {shopAddress}
                          </span>
                        )}
                        {shopWebsite && (
                          <span className="flex items-center gap-1">
                            <Globe className="w-3.5 h-3.5 text-slate-600" />
                            {shopWebsite}
                          </span>
                        )}
                        {shopPhone && <span>{shopPhone}</span>}
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <div className="inline-block px-3 py-1 rounded bg-slate-900 text-white font-black text-xs uppercase mb-1.5 shadow-xs">
                      PC BUILD QUOTATION
                    </div>
                    <div className="text-[11.5px] space-y-0.5 font-medium">
                      <p><span className="text-slate-500">Quote Ref:</span> <span className="font-mono font-bold text-slate-950">{quotationRefNumber}</span></p>
                      <p><span className="text-slate-500">Date:</span> <span className="font-bold text-slate-950">{quotationDate}</span></p>
                      <p><span className="text-slate-500">Validity:</span> <span className="font-bold text-emerald-700">3 days</span></p>
                    </div>
                  </div>
                </div>

                {/* Customer Info & System Wattage Banner */}
                <div className="bg-slate-50 border border-slate-300 rounded-lg py-2 px-3.5 mb-3 flex items-center justify-between gap-4 text-xs">
                  <div className="flex-1">
                    <span className="font-bold text-slate-500 uppercase block text-[10px] mb-0.5">Prepared For:</span>
                    <input
                      type="text"
                      value={quotationCustomerName}
                      onChange={e => setQuotationCustomerName(e.target.value)}
                      placeholder="Customer / Organization Name"
                      className="font-bold text-sm text-slate-950 bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-green-600 px-0.5 py-0 w-full"
                    />
                  </div>

                  <div className="flex-1">
                    <span className="font-bold text-slate-500 uppercase block text-[10px] mb-0.5">Phone / Contact:</span>
                    <input
                      type="text"
                      value={quotationCustomerPhone}
                      onChange={e => setQuotationCustomerPhone(e.target.value)}
                      placeholder="+880 1XXXXXXXXX"
                      className="font-medium text-sm text-slate-900 bg-transparent border-b border-dashed border-slate-300 focus:outline-none focus:border-green-600 px-0.5 py-0 w-full"
                    />
                  </div>

                  <div className="text-right">
                    <span className="font-bold text-slate-500 uppercase block text-[10px] mb-0.5">System Power & Status:</span>
                    <span className="font-bold text-slate-950 text-xs">{totalWattage}W (PSU Rec: {recommendedPsuWattage}W+) • <span className="font-bold">{compatibilityStatus}</span></span>
                  </div>
                </div>

                {/* Component Table (Ultra-clean single page layout) */}
                <table className="w-full border-collapse border border-slate-400 text-[11px] mb-3">
                  <thead>
                    <tr className="bg-slate-900 text-white font-bold text-[11.5px]">
                      <th className="border border-slate-700 py-1.5 px-2 w-8 text-center">#</th>
                      <th className="border border-slate-700 py-1.5 px-2.5 w-36 text-left">Slot</th>
                      <th className="border border-slate-700 py-1.5 px-2.5 text-left">Product Description, Model & SKU</th>
                      <th className="border border-slate-700 py-1.5 px-2.5 w-32 text-left">Warranty</th>
                      <th className="border border-slate-700 py-1.5 px-1.5 w-10 text-center">Qty</th>
                      <th className="border border-slate-700 py-1.5 px-2.5 w-24 text-right">Unit (৳)</th>
                      <th className="border border-slate-700 py-1.5 px-2.5 w-24 text-right">Total (৳)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotationSlots.map((slot, index) => {
                      const p = slot.product;
                      const price = p ? slotPrice(p) : 0;

                      return (
                        <tr key={slot.key} className={index % 2 === 1 ? 'bg-slate-50/90' : 'bg-white'}>
                          <td className="border border-slate-300 py-1 px-1.5 text-center font-mono font-bold text-slate-600">
                            {index + 1}
                          </td>
                          <td className="border border-slate-300 py-1 px-2.5 font-bold text-slate-900">
                            {slot.name.replace(/\(.*?\)/g, '').trim()}
                          </td>
                          <td className="border border-slate-300 py-1 px-2.5">
                            {p ? (
                              <div>
                                <span className="font-bold text-slate-950">{p.name}</span>
                                {p.sku && (
                                  <span className="text-[9.5px] text-slate-600 font-mono ml-2 font-medium">
                                    [SKU: {p.sku}]
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="italic text-slate-400">Not selected / Customer to provide</span>
                            )}
                          </td>
                          <td className="border border-slate-300 py-1 px-2.5 text-slate-800 font-medium">
                            {p ? (p.warranty_period || 'See product page') : '-'}
                          </td>
                          <td className="border border-slate-300 py-1 px-1.5 text-center font-bold text-slate-950">
                            {p ? 1 : 0}
                          </td>
                          <td className="border border-slate-300 py-1 px-2.5 text-right font-mono text-slate-900 font-medium">
                            {p && price > 0 ? formatTaka(price, { symbol: false }) : '—'}
                          </td>
                          <td className="border border-slate-300 py-1 px-2.5 text-right font-mono font-bold text-slate-950">
                            {p && price > 0 ? formatTaka(price, { symbol: false }) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {/* Totals & Financial Breakdown */}
                <div className="flex items-start justify-between gap-4 mb-3">
                  {/* Amount in words & Inclusions */}
                  <div className="flex-1">
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-300">
                      <span className="text-[9.5px] font-bold uppercase text-slate-500 block">
                        Amount in Words:
                      </span>
                      <p className="text-xs font-black text-slate-950 mt-0.5 capitalize">
                        {amountInWords(totalPrice)}
                      </p>
                    </div>
                  </div>

                  {/* Financial Summary */}
                  <div className="w-64">
                    <table className="w-full text-[11px]">
                      <tbody>
                        <tr className="border-b border-slate-200">
                          <td className="py-0.5 text-slate-700 font-medium">Subtotal ({selectedCount} components):</td>
                          <td className="py-0.5 text-right font-mono font-bold text-slate-950">
                            {formatTaka(totalPrice)}
                          </td>
                        </tr>
                        <tr className="border-b border-slate-200">
                          <td className="py-0.5 text-slate-700 font-medium">Applicable Taxes:</td>
                          <td className="py-0.5 text-right font-semibold text-slate-800">Included</td>
                        </tr>
                        <tr className="border-b-2 border-slate-900 bg-slate-100 font-bold">
                          <td className="py-1.5 font-black text-slate-950 text-xs pl-2">GRAND TOTAL:</td>
                          <td className="py-1.5 text-right font-mono font-black text-green-950 text-base pr-2">
                            {formatTaka(totalPrice)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Terms & Conditions (Compact for 1-page fit) */}
                <div className="border-t border-slate-300 pt-2 mb-3 text-[10px] text-slate-700 leading-normal">
                  <span className="font-bold text-slate-900 uppercase block mb-1">Terms & Conditions:</span>
                  <div className="grid grid-cols-2 gap-x-5 gap-y-0.5">
                    <p>1. Prices may change without notice. This quote is valid for 3 days.</p>
                    <p>2. Warranty: official brand/importer warranty applies per component, as stated on the invoice.</p>
                    <p>3. Prices are in BDT and include VAT where applicable.</p>
                    <p>4. Please confirm stock and price with the shop before ordering.</p>
                  </div>
                </div>

                {/* Bottom Footer Note (Organized Corporate Disclaimer - No seal/signature lines) */}
                <div className="border-t border-slate-300 pt-2 flex items-center justify-between text-[10px] text-slate-600 font-medium">
                  <div>
                    <span>Thank you for choosing us.</span>
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500 font-semibold">
                    Doc ID: {quotationRefNumber}{shopWebsite ? ` • ${shopWebsite}` : ''}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Hide on print */}
      <div className="print:hidden">
        <Footer />
      </div>
    </div>
  );
}
