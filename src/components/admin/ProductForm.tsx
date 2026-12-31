'use client';

import { confirmDialog } from '@/components/Toast';
import { effectivePrice } from '@/lib/pricing';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Package,
  Layers,
  Tag,
  DollarSign,
  Warehouse,
  Image,
  Sliders,
  CheckCircle,
  FileText,
  Search,
  ArrowRight,
  ArrowLeft,
  Eye,
  ShieldCheck,
  Upload,
  Plus,
  Trash2,
  Star,
  Loader2,
  X,
  Link2,
  ChevronRight,
  ChevronLeft,
  GripVertical,
  RefreshCw,
  LayoutGrid
} from 'lucide-react';
import { buildCategoryGroups } from '@/lib/categories-data';
import { useSiteName } from '@/components/SiteNameProvider';
import { SITE_URL } from '@/lib/site';
import type { MediaSelection } from '@/components/admin/MediaPicker';
import {
  MediaPicker,
  ProductOptionsManager,
  ProductSpecialPrices,
  RichTextEditor,
  preloadMediaPicker,
  preloadProductOptionsManager,
  preloadProductSpecialPrices,
  preloadRichTextEditor,
} from '@/components/admin/lazy-admin';
import { adminAlert } from '@/lib/admin-events';
import type { ProductOptionsPayloadGroup } from '@/components/admin/ProductOptionsManager';
import { buildSpecPayload, buildSpecFieldMap, normalizeSpecKey } from '@/lib/product-specs-shared';


const TABS = [
  { id: 1, name: '1. Basic Info' },
  { id: 2, name: '2. Category' },
  { id: 3, name: '3. Brand' },
  { id: 4, name: '4. Pricing' },
  { id: 5, name: '5. Inventory' },
  { id: 6, name: '6. Images' },
  { id: 7, name: '7. Options' },
  { id: 8, name: '8. Specifications' },
  { id: 9, name: '9. Features' },
  { id: 10, name: '10. Product Description' },
  { id: 11, name: '11. SEO & Preview' },
  { id: 12, name: '12. PC Builder' },
  { id: 13, name: '13. Publish' },
];

import {
  getCategorySpecTemplate,
  SpecTemplate,
  SpecSection,
  SpecField,
  MOTHERBOARD_SPEC_TEMPLATE,
  PROCESSOR_SPEC_TEMPLATE,
  GPU_SPEC_TEMPLATE,
  RAM_SPEC_TEMPLATE,
  SSD_SPEC_TEMPLATE,
  PSU_SPEC_TEMPLATE,
  CASING_SPEC_TEMPLATE,
  COOLER_SPEC_TEMPLATE,
  MONITOR_SPEC_TEMPLATE,
  LAPTOP_SPEC_TEMPLATE,
} from '@/lib/official-spec-templates';


/** One gallery image. Array position IS the order (sent as order_index);
 *  the primary image lives in formData.primary_image and is starred in. */
export interface GalleryImage {
  key: string;
  url: string;
  alt_text: string;
}

/** initial.additionalImages accepts plain URLs (current edit page) or full
 *  product_images rows ({image_url, alt_text, order_index, is_primary}) so
 *  saved alt/order survive a round-trip once the caller passes rows. */
export type InitialImage = string | { image_url?: string; url?: string; alt_text?: string | null; order_index?: number | null; is_primary?: number | boolean };

export interface ProductFormInitial {
  formData: Record<string, any>;
  features: string[];
  additionalImages: InitialImage[];
  specs: Record<string, string>;
  customSpecs: Array<{ id: string; label: string; value: string; attribute_id?: number }>;
  inventoryShelf: Record<number, string>;
}

let galleryKeySeq = 0;
function galleryKey(url: string): string {
  galleryKeySeq += 1;
  return `g${galleryKeySeq}-${url}`;
}

function humanizeFilename(name: string): string {
  return name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Variant URL for Image Manager files; external URLs have no variants and
 *  are returned unchanged. The current media route ignores ?variant= and
 *  serves the original, so these links are safe before variants land. */
function variantUrl(url: string, variant: 'thumb' | 'listing' | 'detail'): string {
  return /^\/api\/media\/\d+$/.test(url) ? `${url}?variant=${variant}` : url;
}

function normalizeInitialGallery(initial: ProductFormInitial | null | undefined, primaryUrl: string): GalleryImage[] {
  const rows = (initial?.additionalImages ?? [])
    .map((entry, idx) => {
      if (typeof entry === 'string') return { url: entry, alt_text: '', order: idx, primary: false };
      return {
        url: entry.image_url || entry.url || '',
        alt_text: entry.alt_text || '',
        order: typeof entry.order_index === 'number' ? entry.order_index : idx,
        primary: Boolean(entry.is_primary),
      };
    })
    .filter((r) => r.url && r.url !== primaryUrl && !r.primary)
    .sort((a, b) => a.order - b.order);
  const seen = new Set<string>();
  const out: GalleryImage[] = [];
  for (const r of rows) {
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    out.push({ key: galleryKey(r.url), url: r.url, alt_text: r.alt_text });
  }
  return out;
}

interface ProductFormProps {
  mode: 'create' | 'edit';
  productId?: number;
  initial?: ProductFormInitial | null;
  onDeleteClick?: () => void;
}

export default function ProductForm({ mode, productId, initial, onDeleteClick }: ProductFormProps) {
  const siteName = useSiteName() || 'our store';
  const isEdit = mode === 'edit';
  const router = useRouter();
  const [activeTab, setActiveTab] = useState(1);
  // Tab 7 stays mounted (hidden) once visited so ticked options survive
  // tab switches — but mounting it up front also downloaded its chunk
  // and fetched the options library on every form open (perf round 5).
  const [optionsVisited, setOptionsVisited] = useState(false);
  useEffect(() => {
    if (activeTab === 7) setOptionsVisited(true);
  }, [activeTab]);
  const [draftOptions, setDraftOptions] = useState<ProductOptionsPayloadGroup[]>([]);
  const [optionsReady, setOptionsReady] = useState(false);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [slugError, setSlugError] = useState('');
  const [skuError, setSkuError] = useState('');

  // Categories & Brands for dropdowns
  const [categories, setCategories] = useState<any[]>([]);
  const categoryGroups = React.useMemo(() => buildCategoryGroups((categories || []) as any), [categories]);
  const [brands, setBrands] = useState<any[]>([]);

  // Form State - Clean blank state with placeholder guidance
  const [formData, setFormData] = useState<any>(() => (initial?.formData as any) ?? {
    // 1. Basic Info
    name: '',
    slug: '',
    sku: '',
    barcode: '',
    model: '',
    mpn: '',
    category_id: 0,
    brand_id: 0,
    warranty_period: '',
    status: 'published',
    stock_status: 'In Stock',
    sync_with_inventory: false,
    custom_stock_qty: '' as string | number,
    is_featured: false,
    is_hot: false,
    is_new: false,
    // 4. Pricing
    purchase_cost: '' as string | number,
    selling_price: '' as string | number,
    discount_price: '' as string | number,
    // 5. Inventory per branch
    wh_stock: '' as string | number,
    shop1_stock: '' as string | number,
    shop2_stock: '' as string | number,
    rma_stock: '' as string | number,
    // 6. Image
    primary_image: '',
    // 7. Specifications
    spec_vram: '',
    spec_bus: '',
    spec_clock: '',
    spec_power: '',
    // 9. Description
    overview: '',
    what_in_box: '',
    warranty_info: '',
    // 10. SEO
    meta_title: '',
    meta_desc: '',
    focus_keyword: '',
    // 11. PC Builder
    is_pc_builder: false,
    pc_builder_component: 'cpu',
  });

  const [features, setFeatures] = useState<string[]>(() =>
    initial?.features && initial.features.length > 0 ? initial.features : ['']
  );
  const [inventoryShelf] = useState<Record<number, string>>(() => initial?.inventoryShelf ?? {});

  // Image management state. Primary stays in formData.primary_image (the
  // payload shape the products API has always taken); the gallery is an
  // ordered list whose position becomes order_index on save.
  const [gallery, setGallery] = useState<GalleryImage[]>(() =>
    normalizeInitialGallery(initial, initial?.formData?.primary_image || '')
  );
  const [primaryAlt, setPrimaryAlt] = useState<string>(() => {
    const fromForm = initial?.formData?.primary_image_alt;
    if (typeof fromForm === 'string' && fromForm) return fromForm;
    const primaryRow = (initial?.additionalImages ?? []).find(
      (e): e is Exclude<InitialImage, string> => typeof e !== 'string' && Boolean(e.is_primary)
    );
    return primaryRow?.alt_text || '';
  });
  // What the picker is currently choosing for.
  const [pickerPurpose, setPickerPurpose] = useState<null | 'primary' | 'gallery' | { replaceKey: string }>(null);
  const [uploadingPrimary, setUploadingPrimary] = useState(false);
  const [uploadingGallery, setUploadingGallery] = useState(0);
  const [galleryDragOver, setGalleryDragOver] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const primaryFileRef = useRef<HTMLInputElement>(null);
  const galleryFileRef = useRef<HTMLInputElement>(null);
  const replaceFileRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const [descVersion, setDescVersion] = useState(0);

  const categorySlug = (categories || []).find((c: any) => String(c.id) === String(formData.category_id))?.slug as string | undefined;
  const brandSlug = (brands || []).find((b: any) => String(b.id) === String(formData.brand_id))?.slug as string | undefined;

  /**
   * Upload one file, returning its stored URL. Preferred: multipart
   * POST /api/admin/media with product/category/brand context (section
   * "product" when editing, so the API can auto-file it under the product).
   * On an explicit error response, fall back to the existing
   * POST /api/admin/upload shape ({file, folder: categorySlug}). A network
   * failure does not fall back — the first request may have stored the
   * file and a retry would duplicate it in the library.
   */
  const uploadFile = async (file: File): Promise<string | null> => {
    // Always send the form's CURRENT product/category/brand values,
    // including 0 for a cleared category/brand. The API allocates
    // Products/<category chain>/<brand>/<product id> from these, so
    // an upload before Save (or before the product exists) does not
    // fall back to the saved row, Categories, or General.
    const buildFormData = () => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', categorySlug || 'products');
      fd.append('section', 'product');
      if (productId) {
        fd.append('productId', String(productId));
        fd.append('product_id', String(productId));
      }
      fd.append('category_id', String(Number(formData.category_id) || 0));
      fd.append('brand_id', String(Number(formData.brand_id) || 0));
      if (categorySlug) {
        fd.append('category', categorySlug);
        fd.append('category_slug', categorySlug);
      }
      if (brandSlug) {
        fd.append('brand', brandSlug);
        fd.append('brand_slug', brandSlug);
      }
      fd.append('alt_text', humanizeFilename(file.name));
      return fd;
    };
    const urlFrom = (data: any): string | null => {
      const node = data?.file || data?.data || (Array.isArray(data?.files) ? data.files[0] : null) || data;
      if (typeof node?.url === 'string' && node.url) return node.url;
      const id = Number(node?.id);
      return id ? `/api/media/${id}` : null;
    };
    try {
      const res = await fetch('/api/admin/media', { method: 'POST', body: buildFormData() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        const url = urlFrom(data);
        if (url) return url;
      }
      // Explicit rejection (media API not accepting multipart yet) → legacy.
    } catch {
      adminAlert({ type: 'error', title: 'Upload', message: `Could not upload "${file.name}" — network error.` });
      return null;
    }
    try {
      // Legacy fallback carries the exact same allocation context;
      // dropping it here filed the image under category/General only.
      const res = await fetch('/api/admin/upload', { method: 'POST', body: buildFormData() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) return urlFrom(data);
      adminAlert({ type: 'error', title: 'Upload', message: data.error || `Could not upload "${file.name}".` });
      return null;
    } catch {
      adminAlert({ type: 'error', title: 'Upload', message: `Could not upload "${file.name}".` });
      return null;
    }
  };

  /** Append images to the gallery, skipping the primary and duplicates. */
  const addToGallery = (items: Array<{ url: string; alt_text?: string }>) => {
    setGallery((prev) => {
      const seen = new Set(prev.map((g) => g.url));
      if (formData.primary_image) seen.add(formData.primary_image);
      const additions: GalleryImage[] = [];
      for (const item of items) {
        const url = item.url?.trim();
        if (!url || seen.has(url)) continue;
        seen.add(url);
        additions.push({ key: galleryKey(url), url, alt_text: item.alt_text || '' });
      }
      return additions.length ? [...prev, ...additions] : prev;
    });
  };

  // Upload/replace the primary image (association and gallery untouched).
  const handlePrimaryUpload = async (file: File) => {
    setUploadingPrimary(true);
    const url = await uploadFile(file);
    if (url) {
      handleChange('primary_image', url);
      if (!primaryAlt) setPrimaryAlt(humanizeFilename(file.name));
      // If the new primary was sitting in the gallery, drop that copy so
      // the same image is never saved twice.
      setGallery((prev) => prev.filter((g) => g.url !== url));
    }
    setUploadingPrimary(false);
  };

  // Upload one or more gallery images (parallel, picked order preserved).
  const handleGalleryUpload = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setUploadingGallery((n) => n + list.length);
    try {
      const urls = await Promise.all(list.map((f) => uploadFile(f)));
      addToGallery(
        list
          .map((f, i) => ({ url: urls[i] || '', alt_text: humanizeFilename(f.name) }))
          .filter((i) => i.url)
      );
    } finally {
      setUploadingGallery((n) => Math.max(0, n - list.length));
    }
  };

  // Add URL to gallery manually
  const addUrlToGallery = () => {
    const trimmed = urlInput.trim();
    if (trimmed) {
      if (trimmed === formData.primary_image) {
        adminAlert({ type: 'warning', title: 'Already primary', message: 'That image is already the primary image.' });
      } else {
        addToGallery([{ url: trimmed }]);
      }
    }
    setUrlInput('');
  };

  // Star a gallery image as primary: it swaps places with the old primary
  // (same slot, alt text travels with each image), so order is preserved.
  const promoteToPrimary = (key: string) => {
    const item = gallery.find((g) => g.key === key);
    if (!item) return;
    const oldPrimary = formData.primary_image;
    const oldAlt = primaryAlt;
    handleChange('primary_image', item.url);
    setPrimaryAlt(item.alt_text);
    setGallery((prev) =>
      oldPrimary
        ? prev.map((g) => (g.key === key ? { ...g, key: galleryKey(oldPrimary), url: oldPrimary, alt_text: oldAlt } : g))
        : prev.filter((g) => g.key !== key)
    );
  };

  const removeGalleryImage = (key: string) => {
    setGallery((prev) => prev.filter((g) => g.key !== key));
  };

  const setGalleryAlt = (key: string, alt: string) => {
    setGallery((prev) => prev.map((g) => (g.key === key ? { ...g, alt_text: alt } : g)));
  };

  /** Replace a gallery image in place: same slot/order_index and alt text,
   *  new file — the product_images association is kept, not re-added. */
  const replaceGalleryImage = (key: string, url: string, alt?: string) => {
    if (!url || url === formData.primary_image) {
      if (url) adminAlert({ type: 'warning', title: 'Already primary', message: 'That image is already the primary image.' });
      return;
    }
    setGallery((prev) => {
      if (prev.some((g) => g.key !== key && g.url === url)) {
        adminAlert({ type: 'warning', title: 'Already in gallery', message: 'That image is already in the gallery.' });
        return prev;
      }
      return prev.map((g) => (g.key === key ? { ...g, url, alt_text: g.alt_text || alt || '' } : g));
    });
  };

  const handleReplaceUpload = async (file: File) => {
    const key = replaceTargetRef.current;
    replaceTargetRef.current = null;
    if (!key) return;
    setUploadingGallery((n) => n + 1);
    try {
      const url = await uploadFile(file);
      if (url) replaceGalleryImage(key, url, humanizeFilename(file.name));
    } finally {
      setUploadingGallery((n) => Math.max(0, n - 1));
    }
  };

  // HTML5 drag reorder: dragging over a card moves the dragged image into
  // that slot live; the resulting array order is the saved order_index.
  const dragOverGallery = (overKey: string) => {
    if (!dragKey || dragKey === overKey) return;
    setGallery((prev) => {
      const from = prev.findIndex((g) => g.key === dragKey);
      const to = prev.findIndex((g) => g.key === overKey);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const moveGallery = (key: string, dir: -1 | 1) => {
    setGallery((prev) => {
      const from = prev.findIndex((g) => g.key === key);
      const to = from + dir;
      if (from < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  };

  const variantLinks = (url: string) => (
    <span className="flex items-center gap-2 text-[10px] font-semibold">
      {(['thumb', 'listing', 'detail'] as const).map((v) => (
        <a
          key={v}
          href={variantUrl(url, v)}
          target="_blank"
          rel="noreferrer"
          className="text-sky-400 hover:text-sky-300 hover:underline"
          title={`Open ${v} variant`}
        >
          {v}
        </a>
      ))}
    </span>
  );

  // Dynamic spec values: key->value
  const [specs, setSpecs] = useState<Record<string, string>>(() => initial?.specs ?? {});
  const [specSearch, setSpecSearch] = useState('');
  const [customSpecs, setCustomSpecs] = useState<Array<{ id: string; label: string; value: string; attribute_id?: number }>>(() => initial?.customSpecs ?? []);
  const specFieldsCatRef = useRef<number | null>(null);

  // For categories with no official spec template, load the spec fields that
  // products in this category actually use, as ready-made input rows.
  const loadCategorySpecFields = async (catId: number, force = false) => {
    if (!catId) return;
    if (!force && specFieldsCatRef.current === catId) return;
    specFieldsCatRef.current = catId;
    try {
      const res = await fetch(`/api/admin/category-spec-fields?category_id=${catId}`);
      if (!res.ok) return;
      const data = await res.json();
      const labels: string[] = Array.isArray(data.fields) ? data.fields : [];
      if (!labels.length) return;
      // Template fields already have their own inputs above; loading them
      // again as custom rows is what made template values look "custom".
      const dbCat: any = (categories as any[]).find((c: any) => String(c.id) === String(catId));
      const tmpl = getCategorySpecTemplate(catId, dbCat?.slug, dbCat?.name);
      const templateIdentities = tmpl ? buildSpecFieldMap([tmpl]) : new Map();
      setCustomSpecs((prev) => {
        const have = new Set(prev.map((r) => normalizeSpecKey(r.label)).filter(Boolean));
        const additions = labels
          .filter((l) => !have.has(normalizeSpecKey(l)) && !templateIdentities.has(normalizeSpecKey(l)))
          .map((l) => ({ id: `auto-${catId}-${l}`, label: l, value: '' }));
        return [...prev, ...additions];
      });
    } catch { /* fields are a convenience; custom rows still work */ }
  };
  const [categorySearch, setCategorySearch] = useState('');
  const [brandSearch, setBrandSearch] = useState('');
  const [selectedParentSlug, setSelectedParentSlug] = useState<string | null>(null);

  const handleSpecChange = (key: string, value: string) => {
    setSpecs(prev => ({ ...prev, [key]: value }));
  };

  const addCustomSpecRow = () => {
    setCustomSpecs(prev => [
      ...prev,
      { id: 'cs_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6), label: '', value: '' },
    ]);
  };

  const updateCustomSpec = (id: string, field: 'label' | 'value', val: string) => {
    setCustomSpecs(prev => prev.map(cs => (cs.id === id ? { ...cs, [field]: val } : cs)));
  };

  const removeCustomSpec = (id: string) => {
    setCustomSpecs(prev => prev.filter(cs => cs.id !== id));
  };

  // Load Categories & Brands
  useEffect(() => {
    const catId = Number((formData as any).category_id);
    if (!catId) return;
    // Decide only once categories are loaded: deciding on mount (empty
    // list, legacy-id template guess) loaded the category's spec labels
    // as Custom rows even for template categories like Processor.
    if ((categories as any[]).length === 0) return;
    const dbCat: any = (categories as any[]).find((c: any) => String(c.id) === String(catId));
    const tmpl = getCategorySpecTemplate(catId, dbCat?.slug, dbCat?.name);
    if (tmpl) {
      const templateIdentities = buildSpecFieldMap([tmpl]);
      setCustomSpecs((prev) =>
        prev.filter(
          (r) =>
            !(r.id.startsWith('auto-') && !r.value.trim() && templateIdentities.has(normalizeSpecKey(r.label)))
        )
      );
    } else {
      loadCategorySpecFields(catId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [(formData as any).category_id, categories]);

  useEffect(() => {
    fetch('/api/categories').then(r => r.json()).then(d => { if (d.categories) setCategories(d.categories); }).catch(() => {});
    fetch('/api/brands').then(r => r.json()).then(d => { if (d.brands) setBrands(d.brands); }).catch(() => {});
  }, []);

  // Reset specs when category changes (in edit mode the first run is the
  // seeded mount, which must not wipe the product's saved specifications)
  const skipSpecResetRef = useRef(isEdit);
  useEffect(() => {
    if (skipSpecResetRef.current) {
      skipSpecResetRef.current = false;
      return;
    }
    setSpecs({});
    setCustomSpecs([]);
    setSpecSearch('');
  }, [formData.category_id]);

  // Edit mode: open the Category tab on the parent group that contains the
  // product's saved category.
  const parentDerivedRef = useRef(false);
  useEffect(() => {
    if (!isEdit || parentDerivedRef.current || selectedParentSlug || categories.length === 0 || !formData.category_id) return;
    parentDerivedRef.current = true;
    const cat = categories.find((c: any) => String(c.id) === String(formData.category_id));
    if (!cat) return;
    for (const parent of categoryGroups) {
      const items = parent.columns ? parent.columns.flat() : parent.items || [];
      if (items.some((sub: any) => sub.slug === cat.slug || sub.name?.toLowerCase() === cat.name?.toLowerCase())) {
        setSelectedParentSlug(parent.slug);
        break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, formData.category_id]);

  const handleChange = (field: string, value: any) => {
    setFormData((prev: any) => {
      const updated = { ...prev, [field]: value };
      if (field === 'name' && typeof value === 'string') {
        const autoSlug = value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
        updated.slug = autoSlug;
      }
      return updated;
    });
  };

  // Duplicate URL / SKU live check — warns while typing and blocks saving
  const checkUniqueValue = async (type: 'slug' | 'sku', value: string): Promise<string> => {
    const v = (value || '').trim();
    if (!v) return '';
    try {
      const res = await fetch(`/api/products/check-unique?type=${type}&value=${encodeURIComponent(v)}${isEdit && productId ? `&exclude=${productId}` : ''}`);
      const data = await res.json();
      if (data && data.available === false && data.usedBy) {
        return type === 'slug'
          ? `This URL is already used by "${data.usedBy.name}" (Product #${data.usedBy.id}). Please change the URL — the product will not be saved with a duplicate URL.`
          : `This SKU is already used by "${data.usedBy.name}" (Product #${data.usedBy.id}). Please change the SKU — the product will not be saved with a duplicate SKU.`;
      }
    } catch {
      // Network hiccup: the server still enforces uniqueness on save.
    }
    return '';
  };

  useEffect(() => {
    const t = setTimeout(async () => {
      setSlugError(await checkUniqueValue('slug', formData.slug));
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.slug]);

  useEffect(() => {
    const t = setTimeout(async () => {
      setSkuError(await checkUniqueValue('sku', formData.sku));
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.sku]);

  const pCost = Number(formData.purchase_cost) || 0;
  const pRegular = Number(formData.selling_price) || 0;
  const pDiscount = Number(formData.discount_price) || 0;
  // A discount price only counts when it is actually below the regular
  // price — the storefront ignores it otherwise, so profit must too.
  const pSell = pDiscount > 0 && pRegular > 0 && pDiscount < pRegular ? pDiscount : pRegular;
  const discountTooHigh = pDiscount > 0 && pRegular > 0 && pDiscount >= pRegular;
  // Synced status is AUTO from real sellable inventory (branch
  // quantities in the Inventory tab minus reserved, RMA hub excluded)
  // — same rule as the website. formData.stock_status stays the
  // MANUAL status underneath and is what gets saved, so saving while
  // synced never overwrites it with the auto value.
  const sellableQty =
    (Number(formData.wh_stock) || 0) +
    (Number(formData.shop1_stock) || 0) +
    (Number(formData.shop2_stock) || 0) -
    (Number(formData.inventory_reserved_qty) || 0);
  const autoStockStatus = sellableQty > 0 ? 'In Stock' : 'Out Of Stock';
  const calculatedProfit = pSell > 0 ? pSell - pCost : 0;
  const calculatedMargin = pSell > 0 ? ((calculatedProfit / pSell) * 100).toFixed(1) : '0.0';

  const handleSubmit = async () => {
    if (optionsVisited && optionsError) { adminAlert({ type: 'error', title: optionsError }); return; }
    // Final duplicate check before saving (covers values the debounce has not verified yet)
    const slugErr = slugError || (await checkUniqueValue('slug', formData.slug));
    if (slugErr) {
      setSlugError(slugErr);
      adminAlert({ type: 'error', title: slugErr });
      return;
    }
    const skuErr = skuError || (await checkUniqueValue('sku', formData.sku));
    if (skuErr) {
      setSkuError(skuErr);
      adminAlert({ type: 'error', title: skuErr });
      return;
    }
    setIsSubmitting(true);
    try {
      // Build dynamic specs from template fields & custom rows. Template
      // rows keep their field key + real label (never a humanized key),
      // and custom rows naming a template field are folded into it, so
      // saved values reopen in the template inputs, not as Custom.
      const submitCat: any = (categories as any[]).find(
        (c: any) => String(c.id) === String(formData.category_id)
      );
      const submitTemplate = getCategorySpecTemplate(
        Number(formData.category_id) || null,
        submitCat?.slug,
        submitCat?.name
      );
      const submitFields: SpecField[] = submitTemplate
        ? submitTemplate.sections.flatMap((sec) => sec.fields)
        : [
            MOTHERBOARD_SPEC_TEMPLATE, PROCESSOR_SPEC_TEMPLATE, GPU_SPEC_TEMPLATE,
            RAM_SPEC_TEMPLATE, SSD_SPEC_TEMPLATE, PSU_SPEC_TEMPLATE,
            CASING_SPEC_TEMPLATE, COOLER_SPEC_TEMPLATE, MONITOR_SPEC_TEMPLATE,
            LAPTOP_SPEC_TEMPLATE,
          ].flatMap((t) => t.sections.flatMap((sec) => sec.fields));
      const dynamicSpecsList = buildSpecPayload({
        templateFields: submitFields,
        specs,
        customSpecs,
      });

      // Fallback if no specs entered
      const finalSpecs = dynamicSpecsList.length > 0
        ? dynamicSpecsList
        : [
            { attribute_id: 7, attribute_value: formData.spec_vram },
            { attribute_id: 9, attribute_value: formData.spec_bus },
            { attribute_id: 5, attribute_value: formData.spec_clock },
          ];

      const payload = {
        name: formData.name,
        slug: formData.slug,
        sku: formData.sku,
        model: formData.model,
        barcode: formData.barcode,
        mpn: formData.mpn,
        brand_id: formData.brand_id,
        category_id: formData.category_id,
        warranty_period: formData.warranty_period,
        status: formData.status || 'published',
        stock_status: formData.stock_status || 'In Stock',
        sync_with_inventory: Boolean(formData.sync_with_inventory),
        // Blank = website shows manual status only (when not synced).
        custom_stock_qty:
          formData.custom_stock_qty === '' || formData.custom_stock_qty === null || formData.custom_stock_qty === undefined
            ? null
            : Number(formData.custom_stock_qty),
        purchase_cost: Number(formData.purchase_cost),
        selling_price: Number(formData.selling_price),
        discount_price: Number(formData.discount_price),
        is_featured: formData.is_featured,
        is_hot: formData.is_hot,
        is_new: formData.is_new,
        is_pc_builder: formData.is_pc_builder,
        pc_builder_component: formData.pc_builder_component,
        primary_image: formData.primary_image,
        // Full ordered image list. primary_image stays the plain string the
        // API has always taken; images entries are objects (the current API
        // already maps image.image_url and dedupes against primary_image,
        // so no duplicate product_images rows) carrying the alt text,
        // is_primary flag and order_index a newer API can persist.
        images: [
          ...(formData.primary_image
            ? [{ image_url: formData.primary_image, alt_text: primaryAlt || formData.name || '', is_primary: 1, order_index: 0 }]
            : []),
          ...gallery
            .filter((g) => g.url && g.url !== formData.primary_image)
            .map((g, i) => ({
              image_url: g.url,
              alt_text: g.alt_text || formData.name || '',
              is_primary: !formData.primary_image && i === 0 ? 1 : 0,
              order_index: (formData.primary_image ? 1 : 0) + i,
            })),
        ],
        overview: formData.overview,
        what_in_box: formData.what_in_box,
        warranty_info: formData.warranty_info,
        key_features: features.map(f => f.trim()).filter(Boolean),
        specs: finalSpecs,
        inventory: [
          { branch_id: 1, quantity: Number(formData.wh_stock), ...(inventoryShelf[1] ? { shelf_location: inventoryShelf[1] } : {}) }, // WH
          { branch_id: 2, quantity: Number(formData.shop1_stock), ...(inventoryShelf[2] ? { shelf_location: inventoryShelf[2] } : {}) }, // Shop 1
          { branch_id: 3, quantity: Number(formData.shop2_stock), ...(inventoryShelf[3] ? { shelf_location: inventoryShelf[3] } : {}) }, // Shop 2
          { branch_id: 4, quantity: Number(formData.rma_stock), ...(inventoryShelf[4] ? { shelf_location: inventoryShelf[4] } : {}) }, // RMA Hub
        ],
        meta_title: formData.meta_title,
        meta_desc: formData.meta_desc,
        focus_keyword: formData.focus_keyword,
      };

      if (isEdit) {
        const res = await fetch(`/api/products/${productId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok && data.success !== false) {
          // Options tab visited → its rows (incl. pasted variation image
          // links) save with the main Update, not only via Save Options.
          if (optionsVisited && optionsReady) {
            const optRes = await fetch(`/api/products/${productId}/options`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ options: draftOptions }),
            });
            const optData = await optRes.json().catch(() => ({}));
            if (!optRes.ok || !optData.success) {
              adminAlert({ type: 'error', title: optData.error || 'Product updated, but options could not be saved.' });
              return;
            }
          }
          adminAlert({ type: 'success', title: 'Product updated', message: 'All changes are saved.' });
          setTimeout(() => {
            router.push('/admin/products');
          }, 900);
        } else {
          adminAlert({ type: 'error', title: data.error || 'Failed to update product.' });
        }
        return;
      }

      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        // Save any options ticked in the Options tab against the new product
        if (draftOptions.length > 0 && data.productId) {
          try {
            const optRes = await fetch(`/api/products/${data.productId}/options`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ options: draftOptions }),
            });
            const optData = await optRes.json();
            if (!optRes.ok || !optData.success) throw new Error(optData.error || 'options failed');
            adminAlert({ type: 'success', title: 'Product published', message: 'Live on storefront, with its options.' });
            router.push('/admin/products');
          } catch (optErr) {
            adminAlert({ type: 'warning', title: 'Product published', message: 'Its options could not be saved — add them from the edit page.' });
            router.push(`/admin/products/${data.productId}/edit`);
          }
        } else {
          adminAlert({ type: 'success', title: 'Product published', message: 'Live on storefront.' });
          router.push('/admin/products');
        }
      } else {
        adminAlert({ type: 'error', title: data.error || 'Failed to publish product.' });
      }
    } catch (err: any) {
      adminAlert({ type: 'error', title: isEdit ? 'Error updating product.' : 'Error creating product.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="product-manager space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-brand-400">
            Enterprise Product Workflow
          </span>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            18-Step Product Manager
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Dynamic attributes, category templates, multi-branch stock, and SEO generation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isEdit && onDeleteClick && (
            <button
              type="button"
              onClick={onDeleteClick}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white transition-colors"
            >
              Delete Product
            </button>
          )}
          <button
            onClick={() => setActiveTab(prev => Math.max(1, prev - 1))}
            disabled={activeTab === 1}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 disabled:opacity-40"
          >
            Previous Tab
          </button>
          <button
            onClick={() => setActiveTab(prev => Math.min(TABS.length, prev + 1))}
            disabled={activeTab === TABS.length}
            className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-xs"
          >
            Next Tab
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || !!slugError || !!skuError}
            className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs shadow-sm transition-all disabled:opacity-50"
          >
            {isSubmitting ? (isEdit ? 'Saving...' : 'Publishing...') : isEdit ? 'Save Changes' : 'Publish Product'}
          </button>
        </div>
      </div>

      {/* Tabs Navigation Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2 border-b border-slate-800 text-xs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            onMouseEnter={() => {
              if (tab.id === 4) preloadProductSpecialPrices();
              else if (tab.id === 6) preloadMediaPicker();
              else if (tab.id === 7) preloadProductOptionsManager();
              else if (tab.id === 10) preloadRichTextEditor();
            }}
            onFocus={() => {
              if (tab.id === 4) preloadProductSpecialPrices();
              else if (tab.id === 6) preloadMediaPicker();
              else if (tab.id === 7) preloadProductOptionsManager();
              else if (tab.id === 10) preloadRichTextEditor();
            }}
            className={`px-3 py-2 rounded-xl whitespace-nowrap font-bold transition-colors ${
              activeTab === tab.id
                ? 'bg-brand-500 text-navy-950 shadow'
                : 'bg-navy-900 text-slate-400 hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.name}
          </button>
        ))}
      </div>

      {/* Main Tab Panels Container */}
      <div className="p-6 sm:p-8 rounded-xl bg-navy-900 border border-slate-800 space-y-6">
        {/* TAB 1: BASIC INFORMATION */}
        {activeTab === 1 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              1. Basic Product Information
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-slate-400 mb-1 font-semibold">Product Name *</label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => handleChange('name', e.target.value)}
                  placeholder="e.g. Gigabyte X870 AORUS ELITE WIFI7"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Product URL Slug *</label>
                <input
                  type="text"
                  value={formData.slug}
                  onChange={(e) => handleChange('slug', e.target.value)}
                  placeholder="e.g. gigabyte-x870-aorus-elite-wifi7"
                  className={`w-full bg-slate-800 border rounded-xl px-3.5 py-2.5 text-cyan-300 font-mono text-xs focus:outline-none ${slugError ? 'border-rose-500 focus:border-rose-500' : 'border-slate-700 focus:border-brand-500'}`}
                />
                {slugError && (
                  <p className="mt-1.5 text-[11px] font-semibold text-rose-400 leading-relaxed">⚠ {slugError}</p>
                )}
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">SKU (Stock Keeping Unit) *</label>
                <input
                  type="text"
                  value={formData.sku}
                  onChange={(e) => handleChange('sku', e.target.value)}
                  placeholder="e.g. GPU-MSI-5070-TRIO"
                  className={`w-full bg-slate-800 border rounded-xl px-3.5 py-2.5 text-white font-mono text-xs focus:outline-none placeholder:text-slate-600 ${skuError ? 'border-rose-500 focus:border-rose-500' : 'border-slate-700 focus:border-brand-500'}`}
                />
                {skuError && (
                  <p className="mt-1.5 text-[11px] font-semibold text-rose-400 leading-relaxed">⚠ {skuError}</p>
                )}
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Barcode / EAN</label>
                <input
                  type="text"
                  value={formData.barcode}
                  onChange={(e) => handleChange('barcode', e.target.value)}
                  placeholder="e.g. 4719072991021"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Model Number</label>
                <input
                  type="text"
                  value={formData.model}
                  onChange={(e) => handleChange('model', e.target.value)}
                  placeholder="e.g. RTX 5070 GAMING TRIO"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Manufacturer Part Number (MPN)</label>
                <input
                  type="text"
                  value={formData.mpn}
                  onChange={(e) => handleChange('mpn', e.target.value)}
                  placeholder="e.g. 90MB1F00-M0EAY0"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Official Warranty</label>
                <input
                  type="text"
                  value={formData.warranty_period}
                  onChange={(e) => handleChange('warranty_period', e.target.value)}
                  placeholder="e.g. 3 Years Official Replacement Warranty"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">
                  Product Status / Stock Availability *
                  {formData.sync_with_inventory && (
                    <span className="ml-2 font-normal text-emerald-400">Auto from inventory (synced)</span>
                  )}
                </label>
                <select
                  value={formData.sync_with_inventory ? autoStockStatus : formData.stock_status}
                  onChange={(e) => handleChange('stock_status', e.target.value)}
                  disabled={Boolean(formData.sync_with_inventory)}
                  title={formData.sync_with_inventory
                    ? `Auto from inventory: ${Math.max(0, sellableQty)} sellable unit(s). Turn sync off to set the status manually.`
                    : 'Manual website stock status'}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-brand-300 font-bold text-xs focus:outline-none focus:border-brand-500 disabled:opacity-70 disabled:cursor-not-allowed"
                >
                  <option value="In Stock">In Stock</option>
                  <option value="Out Of Stock">Out Of Stock</option>
                  <option value="Pre-Order">Pre-Order</option>
                  <option value="Up Coming">Up Coming</option>
                  <option value="2-3 Days">2-3 Days</option>
                  <option value="Call for Price">Call for Price</option>
                </select>
                {formData.sync_with_inventory && (
                  <span className="block text-xs text-slate-500 mt-1">
                    {Math.max(0, sellableQty)} sellable unit(s) in inventory — status changes automatically.
                    Manual status: {formData.stock_status || 'In Stock'} (returns when sync is turned off).
                  </span>
                )}
                <label className="mt-3 flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(formData.sync_with_inventory)}
                    onChange={(e) => handleChange('sync_with_inventory', e.target.checked)}
                    className="mt-0.5 rounded text-brand-500"
                  />
                  <span className="text-slate-300">
                    <span className="font-semibold">Sync with website</span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      {formData.sync_with_inventory
                        ? 'Synced: the website shows the real stock quantity/status automatically — 0 units = Out of Stock, above 0 = In Stock. Purchasing always updates internal inventory. The manual status above is kept and returns when sync is turned off.'
                        : 'Not synced (default): the website shows the manual status above plus your custom stock number below when set. Purchasing still always updates internal inventory (admin/stock report stay real) — it just is not shown on the website.'}
                    </span>
                  </span>
                </label>
                {!formData.sync_with_inventory && (
                  <div className="mt-3">
                    <label className="block text-slate-400 mb-1 font-semibold">Custom website stock number (optional)</label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={formData.custom_stock_qty ?? ''}
                      onChange={(e) => handleChange('custom_stock_qty', e.target.value)}
                      placeholder="Leave blank to show status only"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500"
                    />
                    <span className="block text-xs text-slate-500 mt-1">
                      Shown on the website instead of real inventory while not synced. Blank = status only, no number.
                    </span>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 flex items-center gap-6 pt-2 flex-wrap">
                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={formData.is_featured}
                    onChange={(e) => handleChange('is_featured', e.target.checked)}
                    className="rounded text-brand-500"
                  />
                  <span>⭐ Featured / Trending Hardware</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={formData.is_hot}
                    onChange={(e) => handleChange('is_hot', e.target.checked)}
                    className="rounded text-rose-500"
                  />
                  <span>Hot Deal Badge</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={formData.is_new}
                    onChange={(e) => handleChange('is_new', e.target.checked)}
                    className="rounded text-brand-500"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CATEGORY — 2-step picker */}
        {activeTab === 2 && (() => {
          const selectedParent = categoryGroups.find(c => c.slug === selectedParentSlug);
          const subItems = selectedParent
            ? selectedParent.columns
              ? selectedParent.columns.flat()
              : selectedParent.items || []
            : [];

          // Try to match selected category_id by slug against db categories
          const matchedCat = categories.find((c: any) => {
            if (!selectedParentSlug) return false;
            const sub = subItems.find((s: any) =>
              c.slug === s.slug || c.name.toLowerCase() === s.name.toLowerCase()
            );
            return sub && c.id === formData.category_id;
          });

          // Search matches name or slug ("gaming-headphone" ~ "gaming headphone")
          const normCat = (v: string) => (v || '').toLowerCase().replace(/[-_]+/g, ' ').trim();
          const catQuery = normCat(categorySearch);
          const catMatches = (name: string, slug?: string) =>
            !catQuery || normCat(name).includes(catQuery) || normCat(slug || '').includes(catQuery);

          const filteredSubs = catQuery
            ? subItems.filter((s: any) => catMatches(s.name, s.slug))
            : subItems;

          // Step 1 search: matching groups + matching subcategories across
          // every group, so a category can be selected directly without
          // first opening its group.
          const groupItems = (parent: any) =>
            parent.columns ? parent.columns.flat() : parent.items || [];
          const matchedGroups = catQuery
            ? categoryGroups.filter((parent: any) => catMatches(parent.name, parent.slug))
            : categoryGroups;
          const matchedSubs = catQuery
            ? categoryGroups.flatMap((parent: any) =>
                groupItems(parent)
                  .filter((sub: any) => catMatches(sub.name, sub.slug))
                  .map((sub: any) => ({ sub, parent }))
              )
            : [];

          const highlightCat = (name: string) => {
            if (!catQuery) return name;
            const idx = name.toLowerCase().indexOf(catQuery);
            if (idx === -1) return name;
            return (<>
              {name.slice(0, idx)}
              <mark className="bg-brand-500/30 text-brand-200 rounded px-0.5">{name.slice(idx, idx + catQuery.length)}</mark>
              {name.slice(idx + catQuery.length)}
            </>);
          };

          // One subcategory card, shared by Step 2 and Step 1 search results.
          // Clicking selects the category directly.
          const renderSubCard = (sub: any, parent?: any) => {
            const dbCat = categories.find((c: any) =>
              c.slug === sub.slug || c.name?.toLowerCase() === sub.name?.toLowerCase()
            ) as any;
            const catId = dbCat?.id ?? null;
            const isSelected = catId !== null && String(formData.category_id) === String(catId);
            const childCount = sub.children?.length ?? 0;
            const specTmpl = getCategorySpecTemplate(catId, sub.slug, sub.name);
            const fieldCount = specTmpl ? specTmpl.sections.flatMap(s => s.fields).length : 0;

            return (
              <button
                key={`${parent?.slug || selectedParentSlug || ''}-${sub.slug}`}
                type="button"
                onClick={() => {
                  if (catId === null) return;
                  handleChange('category_id', catId);
                  // Jump into its group so the Selected state is visible;
                  // the search text stays, and this subcategory matches it.
                  if (parent) setSelectedParentSlug(parent.slug);
                }}
                className={`p-4 rounded-xl border text-left transition-all ${
                  isSelected
                    ? 'border-brand-500 bg-brand-500/10 text-brand-300'
                    : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800'
                } ${catId === null ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <div className="font-bold text-xs mb-0.5">{highlightCat(sub.name)}</div>
                {parent && (
                  <div className="text-[10px] text-slate-500 mt-0.5">in {parent.name}</div>
                )}
                {childCount > 0 && (
                  <div className="text-[10px] text-slate-500 mt-0.5">{childCount} child categories</div>
                )}
                {catId === null && (
                  <div className="text-[10px] text-amber-500 mt-0.5">Not in DB</div>
                )}
                {isSelected && (
                  <div className="text-[10px] text-brand-400 font-semibold flex items-center gap-1 mt-1">
                    <CheckCircle className="w-3 h-3" /> Selected
                  </div>
                )}
                {fieldCount > 0 && (
                  <div className="text-[10px] text-brand-400/80 mt-0.5">
                    {fieldCount} official spec fields
                  </div>
                )}
              </button>
            );
          };

          return (
            <div className="space-y-5 text-xs">
              {/* Header */}
              <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
                {selectedParentSlug && (
                  <button
                    type="button"
                    onClick={() => { setSelectedParentSlug(null); setCategorySearch(''); }}
                    className="p-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                <div className="flex-1">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    2. Hardware Category
                    {selectedParent && (
                      <span className="text-slate-400 font-normal text-sm ml-2">
                        / <span className="text-brand-400">{selectedParent.name}</span>
                      </span>
                    )}
                  </h3>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    {!selectedParentSlug
                      ? 'Step 1 — Choose a product group'
                      : 'Step 2 — Choose a specific category'
                    }
                  </p>
                </div>
                {/* Search — both steps. In Step 1 it finds groups and
                    subcategories across all groups for direct selection. */}
                <div className="relative w-52 sm:w-64 shrink-0">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-500 pointer-events-none" />
                  <input
                    type="text"
                    value={categorySearch}
                    onChange={e => setCategorySearch(e.target.value)}
                    placeholder={selectedParentSlug ? 'Filter...' : 'Search group or category...'}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-7 pr-7 py-1.5 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-brand-500 transition-colors"
                  />
                  {categorySearch && (
                    <button type="button" onClick={() => setCategorySearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* STEP 1 — Parent category cards, or search results across
                  all groups (groups first, then direct-select categories) */}
              {!selectedParentSlug && (
                catQuery && matchedGroups.length === 0 && matchedSubs.length === 0 ? (
                  <div className="text-center py-10 text-slate-500">
                    <Search className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p className="font-semibold">No group or category matches &ldquo;{categorySearch}&rdquo;</p>
                    <button type="button" onClick={() => setCategorySearch('')}
                      className="mt-2 text-brand-400 hover:underline text-[11px]">Clear search</button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {matchedGroups.length > 0 && (
                      <div className="space-y-2">
                        {catQuery && (
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Groups ({matchedGroups.length})
                          </p>
                        )}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          {matchedGroups.map(parent => {
                            const subCount = groupItems(parent).length;
                            return (
                              <button
                                key={parent.slug}
                                type="button"
                                onClick={() => { setSelectedParentSlug(parent.slug); setCategorySearch(''); }}
                                className="p-4 rounded-xl border border-slate-700 bg-slate-800/60 text-slate-300 hover:border-brand-500 hover:bg-brand-500/10 hover:text-brand-300 text-left transition-all group"
                              >
                                <div className="flex items-center justify-between mb-2">
                                  <LayoutGrid className="w-4 h-4 text-slate-500 group-hover:text-brand-400 transition-colors" />
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-brand-400 transition-colors" />
                                </div>
                                <div className="font-bold text-xs">{highlightCat(parent.name)}</div>
                                <div className="text-[10px] text-slate-500 mt-0.5">{subCount} subcategories</div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {catQuery && matchedSubs.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Categories ({matchedSubs.length}) — click to select directly
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          {matchedSubs.map(({ sub, parent }: any) => renderSubCard(sub, parent))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              )}

              {/* STEP 2 — Subcategory cards */}
              {selectedParentSlug && (
                <>
                  {filteredSubs.length === 0 ? (
                    <div className="text-center py-10 text-slate-500">
                      <Search className="w-8 h-8 mx-auto mb-2 opacity-30" />
                      <p className="font-semibold">No subcategories match &ldquo;{categorySearch}&rdquo;</p>
                      <button type="button" onClick={() => setCategorySearch('')}
                        className="mt-2 text-brand-400 hover:underline text-[11px]">Clear filter</button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                      {filteredSubs.map((sub: any) => renderSubCard(sub))}
                    </div>
                  )}
                </>
              )}

              {/* Confirmation bar */}
              {formData.category_id > 0 && (
                <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-brand-500/10 border border-brand-500/30 text-xs text-brand-300">
                  <CheckCircle className="w-4 h-4 text-brand-400 flex-shrink-0" />
                  <span>
                    {(() => {
                      const dbCat = categories.find((c: any) => String(c.id) === String(formData.category_id)) as any;
                      const tmpl = getCategorySpecTemplate(formData.category_id, dbCat?.slug, dbCat?.name);
                      const fieldCount = tmpl ? tmpl.sections.flatMap(s => s.fields).length : 0;
                      return (<>
                        Category: <strong>{dbCat?.name || formData.category_id}</strong>
                        {selectedParent && <> (in <strong>{selectedParent.name}</strong>)</>}
                        {fieldCount > 0 && (
                          <> &mdash; <strong>{fieldCount} official spec fields ({tmpl?.sections.length} sections)</strong> will load in Tab 7</>)}
                      </>);
                    })()}
                  </span>
                </div>
              )}
            </div>
          );
        })()}

        {/* TAB 3: BRAND */}
        {activeTab === 3 && (() => {
          const allBrands = brands.length > 0 ? brands : [
            { id: 1, name: 'MSI', country: 'Taiwan' },
            { id: 2, name: 'ASUS', country: 'Taiwan' },
            { id: 3, name: 'Gigabyte', country: 'Taiwan' },
            { id: 4, name: 'Intel', country: 'USA' },
            { id: 5, name: 'AMD', country: 'USA' },
            { id: 6, name: 'Corsair', country: 'USA' },
            { id: 7, name: 'Samsung', country: 'South Korea' },
            { id: 8, name: 'WD', country: 'USA' },
            { id: 9, name: 'Kingston', country: 'USA' },
            { id: 10, name: 'G.Skill', country: 'Taiwan' },
          ];
          // Search matches name, slug or country
          // ("g skill" ~ "G.Skill", "south korea" ~ country).
          const normBrand = (v: string) => (v || '').toLowerCase().replace(/[-_.]+/g, ' ').trim();
          const brandQuery = normBrand(brandSearch);
          const filteredBrands = brandQuery
            ? allBrands.filter((b: any) =>
                normBrand(b.name).includes(brandQuery) ||
                normBrand(b.slug || '').includes(brandQuery) ||
                normBrand(b.country || '').includes(brandQuery))
            : allBrands;
          const selectedBrand = allBrands.find((b: any) => String(b.id) === String(formData.brand_id));

          const highlightBrand = (name: string) => {
            if (!brandQuery) return name;
            const idx = normBrand(name).indexOf(brandQuery);
            if (idx === -1) return name;
            return (<>
              {name.slice(0, idx)}
              <mark className="bg-brand-500/30 text-brand-200 rounded px-0.5">{name.slice(idx, idx + brandQuery.length)}</mark>
              {name.slice(idx + brandQuery.length)}
            </>);
          };

          return (
          <div className="space-y-5 text-xs">
            <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
              <div className="flex-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  3. Brand Partner Selection
                </h3>
                <p className="text-slate-500 text-[11px] mt-0.5">
                  {brandQuery
                    ? `${filteredBrands.length} of ${allBrands.length} brands match`
                    : `${allBrands.length} brands — click to select`}
                </p>
              </div>
              {/* Search — filters the brand grid, click a result to select */}
              <div className="relative w-52 sm:w-64 shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-500 pointer-events-none" />
                <input
                  type="text"
                  value={brandSearch}
                  onChange={e => setBrandSearch(e.target.value)}
                  placeholder="Search brand..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-7 pr-7 py-1.5 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-brand-500 transition-colors"
                />
                {brandSearch && (
                  <button type="button" onClick={() => setBrandSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white">
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {filteredBrands.length === 0 ? (
              <div className="text-center py-10 text-slate-500">
                <Search className="w-8 h-8 mx-auto mb-2 opacity-30" />
                <p className="font-semibold">No brand matches &ldquo;{brandSearch}&rdquo;</p>
                <button type="button" onClick={() => setBrandSearch('')}
                  className="mt-2 text-brand-400 hover:underline text-[11px]">Clear search</button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {filteredBrands.map((b: any) => {
                  const isSelected = String(formData.brand_id) === String(b.id);
                  return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => handleChange('brand_id', b.id)}
                    className={`p-4 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'border-brand-500 bg-brand-500/10 text-brand-300'
                        : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-500 hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-bold text-xs">{highlightBrand(b.name)}</div>
                    {b.country && <div className="text-[10px] text-slate-500 mt-0.5">{b.country}</div>}
                    {isSelected && (
                      <div className="text-[10px] text-brand-400 font-semibold flex items-center gap-1 mt-1">
                        <CheckCircle className="w-3 h-3" /> Selected
                      </div>
                    )}
                  </button>
                  );
                })}
              </div>
            )}

            {selectedBrand && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-brand-500/10 border border-brand-500/30 text-xs text-brand-300">
                <CheckCircle className="w-4 h-4 text-brand-400 flex-shrink-0" />
                <span>Brand: <strong>{selectedBrand.name}</strong>{selectedBrand.country && <> ({selectedBrand.country})</>}</span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <Link
                href="/admin/brands"
                target="_blank"
                className="text-[11px] text-brand-400 hover:underline font-semibold flex items-center gap-1"
              >
                + Manage Brands in Admin
              </Link>
            </div>
          </div>
          );
        })()}

        {/* TAB 4: PRICING & COST MARGIN */}
        {activeTab === 4 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              4. Product Pricing & Profit Accounting (Requirement 13)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Procurement / Purchase Cost (৳) *</label>
                <input
                  type="number"
                  value={formData.purchase_cost}
                  onChange={(e) => handleChange('purchase_cost', e.target.value)}
                  placeholder="e.g. 65000"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">Never exposed to public storefront</span>
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Selling / Regular Price (৳) *</label>
                <input
                  type="number"
                  value={formData.selling_price}
                  onChange={(e) => handleChange('selling_price', e.target.value)}
                  placeholder="e.g. 78000"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Special Discount Price (৳)</label>
                <input
                  type="number"
                  value={formData.discount_price}
                  onChange={(e) => handleChange('discount_price', e.target.value)}
                  placeholder="e.g. 74900 (Optional)"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
                {discountTooHigh && (
                  <span className="text-[10px] text-red-500 mt-1 block font-semibold">
                    Higher than the selling price — the storefront will ignore it.
                  </span>
                )}
              </div>
            </div>

            {/* Live Profit Calculation Card */}
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between text-xs">
              <div>
                <span className="text-slate-400 block font-semibold">Real-Time Profit per Unit Sold:</span>
                <span className="text-xl font-bold text-emerald-400">৳{calculatedProfit.toLocaleString()}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 block font-semibold">Gross Profit Margin:</span>
                <span className="text-xl font-bold text-brand-400">+{calculatedMargin}%</span>
              </div>
            </div>

            <ProductSpecialPrices productId={productId} sellingPrice={pRegular} />
          </div>
        )}

        {/* TAB 5: MULTI-LOCATION INVENTORY */}
        {activeTab === 5 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              5. Multi-Branch Location Stock
            </h3>
            <p className="text-slate-400">
              Internal stock always updates on purchase, synced or not — these are the real
              branch numbers admin and the stock report use. The website shows them only when
              &ldquo;Sync with website&rdquo; is on; when off, the website shows the manual status
              plus the custom website stock number instead. Edit here only to correct them.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <label className="block text-slate-400 mb-1 font-semibold">Main Central Warehouse (Tejgaon)</label>
                <input
                  type="number"
                  value={formData.wh_stock}
                  onChange={(e) => handleChange('wh_stock', e.target.value)}
                  placeholder="e.g. 20"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <label className="block text-slate-400 mb-1 font-semibold">Shop 1 (Uttara Flagship)</label>
                <input
                  type="number"
                  value={formData.shop1_stock}
                  onChange={(e) => handleChange('shop1_stock', e.target.value)}
                  placeholder="e.g. 8"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <label className="block text-slate-400 mb-1 font-semibold">Shop 2 (Dhanmondi Branch)</label>
                <input
                  type="number"
                  value={formData.shop2_stock}
                  onChange={(e) => handleChange('shop2_stock', e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <label className="block text-slate-400 mb-1 font-semibold">RMA Hub Testing Stock</label>
                <input
                  type="number"
                  value={formData.rma_stock}
                  onChange={(e) => handleChange('rma_stock', e.target.value)}
                  placeholder="e.g. 0"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>
            </div>
          </div>
        )}


        {/* TAB 6: IMAGES */}
        {activeTab === 6 && (
          <div className="space-y-6 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3 flex items-center gap-2">
              <Image className="w-4 h-4 text-sky-400" />
              6. Product Images &amp; Visual Assets
            </h3>

            {/* ── PRIMARY IMAGE ── */}
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center gap-2">
                <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                <span className="font-bold text-slate-200 text-xs uppercase tracking-wide">Primary Image</span>
                <span className="text-slate-500 text-[10px]">(shown on product cards &amp; listing)</span>
              </div>

              <div className="p-4 flex flex-col sm:flex-row gap-4">
                {/* Drop zone / preview */}
                <div
                  className="relative flex-shrink-0 w-40 h-40 rounded-xl border-2 border-dashed border-slate-600 hover:border-sky-500 bg-slate-900 flex items-center justify-center cursor-pointer overflow-hidden group transition-all"
                  onClick={() => !uploadingPrimary && primaryFileRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => {
                    e.preventDefault();
                    const f = e.dataTransfer.files[0];
                    if (f?.type.startsWith('image/')) handlePrimaryUpload(f);
                  }}
                >
                  {formData.primary_image ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={variantUrl(formData.primary_image, 'listing')} alt={primaryAlt || 'Primary'} width={400} height={400} className="w-full h-full object-contain" decoding="async"
                        onError={e => { const img = e.currentTarget; if (img.dataset.fallback !== '1') { img.dataset.fallback = '1'; img.src = formData.primary_image; } }} />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1">
                        {uploadingPrimary ? (
                          <Loader2 className="w-6 h-6 animate-spin text-white" />
                        ) : (
                          <>
                            <Upload className="w-5 h-5 text-white" />
                            <span className="text-white text-[10px] font-bold">Replace</span>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-500">
                      {uploadingPrimary ? (
                        <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
                      ) : (
                        <>
                          <Upload className="w-8 h-8" />
                          <span className="text-[10px] font-semibold text-center">Click or<br />drag & drop</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <input ref={primaryFileRef} type="file" accept="image/*" className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handlePrimaryUpload(f); e.target.value = ''; }}
                />

                {/* URL / alt / actions */}
                <div className="flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1.5 font-semibold">Image URL</label>
                    <input
                      type="text"
                      value={formData.primary_image}
                      onChange={e => handleChange('primary_image', e.target.value)}
                      placeholder="https://... or /uploads/products/..."
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1.5 font-semibold">Alt text</label>
                    <input
                      type="text"
                      value={primaryAlt}
                      onChange={e => setPrimaryAlt(e.target.value)}
                      placeholder={formData.name || 'Describe the primary image'}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors text-xs"
                    />
                  </div>
                  {formData.primary_image && (
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500 text-[10px] font-semibold uppercase tracking-wide">Variants</span>
                      {variantLinks(formData.primary_image)}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => primaryFileRef.current?.click()}
                      disabled={uploadingPrimary}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs transition-colors disabled:opacity-50 w-fit"
                    >
                      {uploadingPrimary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {formData.primary_image ? 'Replace from Computer' : 'Upload from Computer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerPurpose('primary')}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs transition-colors w-fit"
                    >
                      <Image className="w-3.5 h-3.5" />
                      {formData.primary_image ? 'Replace from Image Manager' : 'Choose from Image Manager'}
                    </button>
                    {formData.primary_image && (
                      <button
                        type="button"
                        onClick={() => { handleChange('primary_image', ''); setPrimaryAlt(''); }}
                        className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-700 hover:bg-red-600 text-white font-bold text-xs transition-colors w-fit"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* ── GALLERY IMAGES ── */}
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Image className="w-3.5 h-3.5 text-slate-400" />
                  <span className="font-bold text-slate-200 text-xs uppercase tracking-wide">Gallery Images</span>
                  <span className="text-slate-500 text-[10px]">({gallery.length} added — drag the grip to reorder)</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPickerPurpose('gallery')}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-sky-600 text-slate-200 font-bold text-[11px] transition-colors"
                  >
                    <Image className="w-3 h-3" />
                    Select from Image Manager
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryFileRef.current?.click()}
                    disabled={uploadingGallery > 0}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 font-bold text-[11px] transition-colors disabled:opacity-50"
                  >
                    {uploadingGallery > 0 ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                    Add Images
                  </button>
                </div>
              </div>
              <input ref={galleryFileRef} type="file" accept="image/*" multiple className="hidden"
                onChange={e => { if (e.target.files) handleGalleryUpload(e.target.files); e.target.value = ''; }}
              />
              <input ref={replaceFileRef} type="file" accept="image/*" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) handleReplaceUpload(f); e.target.value = ''; }}
              />

              <div className="p-4 space-y-4">
                {/* URL quick-add */}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                    <input
                      type="text"
                      value={urlInput}
                      onChange={e => setUrlInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addUrlToGallery())}
                      placeholder="Paste image URL and press Enter or Add"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-8 pr-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addUrlToGallery}
                    className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-sky-600 text-white font-bold text-[11px] transition-colors"
                  >
                    Add
                  </button>
                </div>

                {/* Drag-and-drop zone for gallery (multi upload) */}
                <div
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                    galleryDragOver ? 'border-sky-500 bg-sky-500/10' : 'border-slate-700 hover:border-sky-500/60'
                  }`}
                  onDragOver={e => { e.preventDefault(); setGalleryDragOver(true); }}
                  onDragLeave={() => setGalleryDragOver(false)}
                  onDrop={e => {
                    e.preventDefault();
                    setGalleryDragOver(false);
                    if (e.dataTransfer.files.length) handleGalleryUpload(e.dataTransfer.files);
                  }}
                  onClick={() => galleryFileRef.current?.click()}
                >
                  {uploadingGallery > 0 ? (
                    <div className="flex flex-col items-center gap-2 text-sky-400">
                      <Loader2 className="w-6 h-6 animate-spin" />
                      <span className="text-xs font-semibold">Uploading {uploadingGallery} image{uploadingGallery === 1 ? '' : 's'}…</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-500">
                      <Upload className="w-6 h-6" />
                      <span className="text-xs font-semibold">Drop multiple images here or click to browse</span>
                      <span className="text-[10px] text-slate-600">JPEG, PNG, WebP up to 8 MB each</span>
                    </div>
                  )}
                </div>

                {/* Gallery grid: position = order_index (primary is 0) */}
                {gallery.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-2">
                    {gallery.map((item, idx) => (
                      <div
                        key={item.key}
                        onDragOver={e => { e.preventDefault(); dragOverGallery(item.key); }}
                        onDrop={e => e.preventDefault()}
                        className={`relative group rounded-xl border bg-slate-900 overflow-hidden transition-opacity ${
                          dragKey === item.key ? 'border-sky-500 opacity-50' : 'border-slate-700'
                        }`}
                      >
                        <div className="relative aspect-square">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={variantUrl(item.url, 'thumb')}
                            alt={item.alt_text || `Gallery ${idx + 1}`}
                            width={240}
                            height={240}
                            className="w-full h-full object-contain"
                            loading="lazy"
                            decoding="async"
                            onError={e => {
                              const img = e.currentTarget;
                              if (img.dataset.fallback !== '1') { img.dataset.fallback = '1'; img.src = item.url; }
                            }}
                          />
                          {/* Order badge */}
                          <div className="absolute top-1 left-1 min-w-4 h-4 px-1 rounded-full bg-black/70 text-white text-[9px] font-bold flex items-center justify-center">
                            {(formData.primary_image ? 1 : 0) + idx + 1}
                          </div>
                          {/* Drag grip (only the grip starts a drag, so the
                              alt input below stays selectable) */}
                          <div
                            draggable
                            onDragStart={e => {
                              setDragKey(item.key);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', item.key);
                            }}
                            onDragEnd={() => setDragKey(null)}
                            title="Drag to reorder"
                            className="absolute top-1 right-1 rounded-md bg-black/70 p-1 text-white cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </div>
                          {/* Hover overlay with actions */}
                          <div className="absolute inset-x-0 bottom-0 bg-black/70 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5 py-1.5">
                            <button
                              type="button"
                              onClick={() => promoteToPrimary(item.key)}
                              title="Set as primary (star)"
                              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[10px] font-bold transition-colors"
                            >
                              <Star className="w-2.5 h-2.5 fill-black" />
                              Primary
                            </button>
                            <button
                              type="button"
                              onClick={() => { replaceTargetRef.current = item.key; replaceFileRef.current?.click(); }}
                              title="Replace image (keeps position and alt text)"
                              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-700 hover:bg-sky-600 text-white text-[10px] font-bold transition-colors"
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerPurpose({ replaceKey: item.key })}
                              title="Replace from Image Manager (keeps position and alt text)"
                              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-700 hover:bg-sky-600 text-white text-[10px] font-bold transition-colors"
                            >
                              <Image className="w-2.5 h-2.5" />
                              Library
                            </button>
                            <button
                              type="button"
                              onClick={() => removeGalleryImage(item.key)}
                              title="Remove"
                              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[10px] font-bold transition-colors"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>
                        <div className="p-2 space-y-1.5">
                          <input
                            type="text"
                            value={item.alt_text}
                            onChange={e => setGalleryAlt(item.key, e.target.value)}
                            placeholder="Alt text"
                            title="Alt text for this image"
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-sky-500 text-[11px]"
                          />
                          <div className="flex items-center justify-between">
                            {variantLinks(item.url)}
                            <span className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveGallery(item.key, -1)}
                                title="Move earlier"
                                className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === gallery.length - 1}
                                onClick={() => moveGallery(item.key, 1)}
                                title="Move later"
                                className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {gallery.length === 0 && (
                  <p className="text-center text-slate-600 text-[11px] py-2">No gallery images added yet.</p>
                )}
              </div>
            </div>

            {/* Summary */}
            <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-slate-800/60 border border-slate-700 text-xs text-slate-400">
              <CheckCircle className="w-4 h-4 text-emerald-500 flex-shrink-0" />
              <span>
                <strong className="text-slate-200">{(formData.primary_image ? 1 : 0) + gallery.length}</strong> image{(formData.primary_image ? 1 : 0) + gallery.length !== 1 ? 's' : ''} total —
                <strong className="text-amber-400 ml-1">{formData.primary_image ? '1 primary' : 'no primary yet'}</strong> + <strong className="text-sky-400">{gallery.length} gallery</strong>.
                Star a gallery image to make it primary; drag the grip to reorder.
              </span>
            </div>
          </div>
        )}

        {/* TAB 7: PRODUCT OPTIONS & VARIATIONS — kept mounted (hidden) so
            ticked options survive switching to other tabs */}
        <div className={activeTab === 7 ? 'space-y-6 text-xs' : 'hidden'}>
          <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-400" />
            7. Product Options &amp; Price Variations (Color / Switch / Type)
          </h3>
          {optionsVisited &&
            (isEdit ? (
              <ProductOptionsManager productId={productId} categoryId={Number(formData.category_id) || 0} brandId={Number(formData.brand_id) || 0} categorySlug={categorySlug} brandSlug={brandSlug} onPayloadChange={(p, err) => { if (p) setDraftOptions(p); setOptionsError(err || null); setOptionsReady(!err); }} folderSlug={categorySlug} />
            ) : (
              <ProductOptionsManager categoryId={Number(formData.category_id) || 0} brandId={Number(formData.brand_id) || 0} categorySlug={categorySlug} brandSlug={brandSlug} onPayloadChange={(p, err) => { if (p) setDraftOptions(p); setOptionsError(err || null); setOptionsReady(!err); }} folderSlug={categorySlug} />
            ))}
        </div>

        {/* TAB 8: DYNAMIC OFFICIAL SPECIFICATIONS */}
        {activeTab === 8 && (() => {
          const catId = formData.category_id;
          const dbCat = categories.find((c: any) => String(c.id) === String(catId)) as any;
          const template = getCategorySpecTemplate(catId, dbCat?.slug, dbCat?.name);
          const catName = dbCat?.name || template?.categoryName || 'Hardware Component';

          // Flatten fields for count & search
          const allTemplateFields: SpecField[] = template
            ? template.sections.flatMap(sec => sec.fields)
            : [];
          const totalFilledCount = buildSpecPayload({
            templateFields: allTemplateFields,
            specs,
            customSpecs,
          }).length;
          const totalTemplateCount = allTemplateFields.length;

          const loadPresetHandler = () => {
            if (template?.preset) {
              setSpecs(prev => ({ ...prev, ...template.preset }));
            }
          };

          const clearAllSpecsHandler = async () => {
            if (await confirmDialog('Clear all specification values?')) {
              setSpecs({});
              setCustomSpecs([]);
            }
          };

          return (
            <div className="space-y-6 text-xs">
              {/* Header & Action Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-brand-400" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      8. Technical Specifications &mdash; <span className="text-brand-400">{catName}</span>
                    </h3>
                  </div>
                  <p className="text-slate-400 text-[11px] mt-1">
                    Official manufacturer specification standard (Gigabyte, MSI, ASUS, AMD, Intel).
                  </p>
                </div>

                <div className="flex items-center flex-wrap gap-2">
                  {template?.preset && (
                    <button
                      type="button"
                      onClick={loadPresetHandler}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-[11px] flex items-center gap-1.5 shadow-sm transition-all"
                      title="Autofill standard official specs preset"
                    >
                      <span>Load Official Preset</span>
                    </button>
                  )}

                  {totalFilledCount > 0 && (
                    <button
                      type="button"
                      onClick={clearAllSpecsHandler}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 font-semibold text-[11px] transition-colors"
                    >
                      Clear
                    </button>
                  )}

                  {/* Completion badge */}
                  <span className={`px-2.5 py-1 rounded-full font-bold text-[11px] border ${
                    totalFilledCount > 0
                      ? 'bg-emerald-950/80 text-emerald-300 border-emerald-800'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}>
                    {totalFilledCount} {totalTemplateCount > 0 ? `/ ${totalTemplateCount}` : ''} Filled
                  </span>
                </div>
              </div>

              {/* Spec Quick Search / Filter Bar */}
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
                <input
                  type="text"
                  value={specSearch}
                  onChange={e => setSpecSearch(e.target.value)}
                  placeholder={`Search any specification field (e.g. socket, memory, usb, pcie, vrm, displayport)...`}
                  className="w-full bg-slate-800/80 border border-slate-700 rounded-xl pl-9 pr-8 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:border-brand-500 transition-colors text-xs"
                />
                {specSearch && (
                  <button
                    type="button"
                    onClick={() => setSpecSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {!template ? (
                <div className="text-center py-8 rounded-xl border border-dashed border-slate-700 bg-slate-900/50 px-4">
                  <p className="font-bold text-slate-300">Spec Fields for {catName}</p>
                  <p className="text-slate-500 text-[11px] mt-1 max-w-md mx-auto">
                    This category has no official template, so its input fields below are loaded from the
                    specifications of products already in this category. Fill the ones that apply,
                    or add your own with “Add Custom Field”.
                  </p>
                  <button
                    type="button"
                    onClick={() => loadCategorySpecFields(Number(catId), true)}
                    className="mt-3 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-brand-300 hover:text-white font-bold text-[11px] border border-slate-700 transition-colors"
                  >
                    Reload {catName} Spec Fields
                  </button>
                </div>
              ) : (
                <div className="space-y-6">
                  {template.sections.map((section, sIdx) => {
                    const q = specSearch.toLowerCase().trim();
                    const filteredFields = q
                      ? section.fields.filter(
                          f =>
                            f.label.toLowerCase().includes(q) ||
                            f.key.toLowerCase().includes(q) ||
                            (f.placeholder && f.placeholder.toLowerCase().includes(q)) ||
                            section.title.toLowerCase().includes(q)
                        )
                      : section.fields;

                    if (q && filteredFields.length === 0) return null;

                    const sectionFilledCount = section.fields.filter(f => specs[f.key]?.trim()).length;

                    return (
                      <div
                        key={sIdx}
                        className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xs"
                      >
                        {/* Section Header */}
                        <div className="px-5 py-3.5 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wide">
                              {section.title}
                            </h4>
                          </div>
                          <span className="text-[10px] text-slate-400 font-semibold px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700">
                            {sectionFilledCount} / {section.fields.length} filled
                          </span>
                        </div>

                        {/* Section Input Fields */}
                        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                          {filteredFields.map(field => {
                            const val = specs[field.key] || '';
                            const isFilled = Boolean(val.trim());

                            return (
                              <div
                                key={field.key}
                                className={`space-y-1.5 p-3 rounded-xl transition-colors ${
                                  isFilled ? 'bg-slate-800/40 border border-brand-500/20' : 'bg-transparent'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <label className="text-slate-300 font-semibold flex items-center gap-1 text-[11px]">
                                    <span>{field.label}</span>
                                    {field.required && <span className="text-rose-400">*</span>}
                                  </label>
                                  {isFilled && (
                                    <CheckCircle className="w-3 h-3 text-emerald-400" />
                                  )}
                                </div>

                                <textarea
                                  rows={field.placeholder && field.placeholder.length > 50 ? 2 : 1}
                                  value={val}
                                  onChange={e => handleSpecChange(field.key, e.target.value)}
                                  placeholder={field.placeholder || `Enter ${field.label}...`}
                                  className="w-full bg-slate-950/70 border border-slate-700 focus:border-brand-500 rounded-xl px-3 py-2 text-white placeholder:text-slate-600 focus:outline-none transition-colors text-xs resize-y"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* ── CUSTOM SPECIFICATION ATTRIBUTES ── */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-white text-xs uppercase tracking-wide flex items-center gap-2">
                      <Plus className="w-3.5 h-3.5 text-brand-400" />
                      <span>Custom Specification Attributes</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Add any extra manufacturer-specific specifications not covered in the template.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addCustomSpecRow}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-brand-300 hover:text-white font-bold text-[11px] flex items-center gap-1.5 border border-slate-700 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Custom Field</span>
                  </button>
                </div>

                {customSpecs.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    {customSpecs.map(cs => (
                      <div key={cs.id} className="flex items-center gap-2 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800">
                        <input
                          type="text"
                          value={cs.label}
                          onChange={e => updateCustomSpec(cs.id, 'label', e.target.value)}
                          placeholder="Attribute Label (e.g. RGB Sync Software)"
                          className="w-1/3 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                        />
                        <input
                          type="text"
                          value={cs.value}
                          onChange={e => updateCustomSpec(cs.id, 'value', e.target.value)}
                          placeholder="Attribute Value (e.g. GIGABYTE RGB Fusion 2.0)"
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => removeCustomSpec(cs.id)}
                          className="p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900 text-red-400 hover:text-red-200 transition-colors"
                          title="Remove custom field"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ── LIVE FILLED SPECIFICATIONS PREVIEW ── */}
              {totalFilledCount > 0 && (
                <div className="rounded-xl border border-slate-700 bg-slate-900 p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wide flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-brand-400" />
                      <span>Live Storefront Specifications Preview ({totalFilledCount} specs)</span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <tbody className="divide-y divide-slate-800/60">
                        {allTemplateFields
                          .filter(f => specs[f.key]?.trim())
                          .map(f => (
                            <tr key={f.key} className="hover:bg-slate-800/30">
                              <td className="py-2.5 px-3 font-semibold text-slate-400 w-1/3 bg-slate-950/40">
                                {f.label}
                                <span className="text-[10px] text-slate-600 block">{f.section}</span>
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-100 whitespace-pre-line">
                                {specs[f.key]}
                              </td>
                            </tr>
                          ))}
                        {customSpecs
                          .filter(cs => {
                            if (!cs.label?.trim() || !cs.value?.trim()) return false;
                            // Rows naming a filled template field are
                            // duplicates of it, not extra custom specs.
                            const fieldKey = buildSpecFieldMap(template ? [template] : []).get(
                              normalizeSpecKey(cs.label)
                            );
                            return !(fieldKey && specs[fieldKey]?.trim());
                          })
                          .map(cs => (
                            <tr key={cs.id} className="hover:bg-slate-800/30">
                              <td className="py-2.5 px-3 font-semibold text-brand-400 w-1/3 bg-slate-950/40">
                                {cs.label}
                                <span className="text-[10px] text-slate-600 block">Custom</span>
                              </td>
                              <td className="py-2.5 px-3 font-medium text-slate-100 whitespace-pre-line">
                                {cs.value}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* TAB 9: FEATURES */}
        {activeTab === 9 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              9. Key Feature Highlights (Bullet Points)
            </h3>

            <div className="space-y-3">
              {features.map((feature, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <div className="flex-1">
                    <label className="block text-slate-400 mb-1 font-semibold">Highlight Feature {idx + 1}</label>
                    <input
                      type="text"
                      value={feature}
                      onChange={(e) =>
                        setFeatures(prev => prev.map((f, i) => (i === idx ? e.target.value : f)))
                      }
                      placeholder="e.g. Next-Gen Blackwell Architecture with DLSS 4 Support"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                    />
                  </div>
                  {features.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setFeatures(prev => prev.filter((_, i) => i !== idx))}
                      className="mt-5 p-2 rounded-lg bg-slate-800 hover:bg-rose-950 text-slate-400 hover:text-rose-400 border border-slate-700 transition-colors"
                      aria-label={`Remove feature ${idx + 1}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setFeatures(prev => [...prev, ''])}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition-colors"
            >
              + Add Feature
            </button>
          </div>
        )}

        {activeTab === 10 && (() => {
          const descText = String(formData.overview || '');
          const descWords = descText.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).filter(Boolean).length;
          const generateDescription = () => {
            const name = String(formData.name || 'This product');
            const brandName = (brands || []).find((b: any) => String(b.id) === String(formData.brand_id))?.name || '';
            const catName = (categories || []).find((c: any) => String(c.id) === String(formData.category_id))?.name || 'product';
            const price = effectivePrice(formData.selling_price, formData.discount_price);
            const warranty = String(formData.warranty_period || 'No Warranty');
            const featList = (features || []).map((f) => String(f).trim()).filter(Boolean).slice(0, 6);
            const specPairs: Array<[string, string]> = [
              ...Object.entries(specs || {}).filter(([, v]) => String(v).trim()).map(([k, v]) => [k.replace(/_/g, ' '), String(v)] as [string, string]),
              ...(customSpecs || []).filter((cs) => cs.label.trim() && cs.value.trim()).map((cs) => [cs.label.trim(), cs.value.trim()] as [string, string]),
            ].slice(0, 8);
            let out = `<p>The <strong>${name}</strong> is now available in Bangladesh at ${siteName}. This ${brandName ? brandName + ' ' : ''}${catName} is a genuine product with ${warranty} support and fast delivery across the country.</p>`;
            if (featList.length) out += `\n<h3>Key Features</h3>\n<ul>\n${featList.map((f) => `<li>${f}</li>`).join('\n')}\n</ul>`;
            if (specPairs.length) out += `\n<h3>Highlights</h3>\n<ul>\n${specPairs.map(([k, v]) => `<li><strong>${k}:</strong> ${v}</li>`).join('\n')}\n</ul>`;
            if (price > 0) out += `\n<p>Buy the ${name} at the best price in Bangladesh — ৳${price.toLocaleString('en-IN')} at ${siteName}. Order online for home delivery anywhere in BD, or visit our store to buy in person.</p>`;
            handleChange('overview', out);
            setDescVersion((v) => v + 1);
          };
          return (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              10. Product Description
            </h3>
            <p className="-mt-2 text-slate-400">
              This is the main description customers read on the product page (under “Product Description”) and the text Google uses for ranking. Write it here for every product with the visual editor below, just like your other shop's description box.
            </p>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="block text-slate-400 font-semibold">Product Description</label>
                <span className={`font-semibold ${descWords >= 80 ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {descWords} words{descWords < 80 ? ' — aim for 80+ words for better SEO' : ' — good length'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                <button type="button" onClick={generateDescription} className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 font-bold text-white ml-auto">Generate from Product Info</button>
              </div>
              <RichTextEditor
                productId={productId ?? null}
                categoryId={Number(formData.category_id) || 0}
                brandId={Number(formData.brand_id) || 0}
                categorySlug={categorySlug}
                brandSlug={brandSlug}
                value={descText}
                externalVersion={descVersion}
                onChange={(html) => handleChange('overview', html)}
              />
              <p className="mt-1.5 text-slate-500">Write visually with the toolbar — bold, headings, lists, links, text color — or switch to {'</>'} Code view to edit the HTML directly. What you see here is exactly how it appears on the product page.</p>
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">What&apos;s in the Box</label>
              <textarea
                rows={2}
                value={formData.what_in_box}
                onChange={(e) => handleChange('what_in_box', e.target.value)}
                placeholder="e.g. Product, User Manual, Power Cable/Accessories"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1 font-semibold">Warranty Information</label>
              <textarea
                rows={2}
                value={formData.warranty_info}
                onChange={(e) => handleChange('warranty_info', e.target.value)}
                placeholder="e.g. Official Manufacturer Warranty Support"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
              />
            </div>
          </div>
          );
        })()}

        {/* TAB 11: SEO & GOOGLE PREVIEW */}
        {activeTab === 11 && (
          <div className="space-y-5 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              11. Product SEO & Google Search Snippet Preview (Requirement 15)
            </h3>

            {/* Google Search Result Preview Card */}
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
              <span className="text-[10px] text-slate-500 uppercase tracking-wide block font-bold">
                Google SERP Snippet Preview
              </span>
              <div className="text-cyan-400 text-sm font-semibold truncate hover:underline cursor-pointer">
                {formData.meta_title || formData.name || 'Product Title Price in BD | CORENIX'}
              </div>
              <div className="text-[11px] text-emerald-400 truncate">
                {SITE_URL}/{formData.slug || 'product-url-slug'}
              </div>
              <p className="text-slate-400 text-xs line-clamp-2">
                {formData.meta_desc || 'Buy official hardware in Bangladesh with manufacturer warranty from CORENIX. Check specifications, reviews, and multi-branch live stock.'}
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Custom Meta Title</label>
                <input
                  type="text"
                  value={formData.meta_title}
                  onChange={(e) => handleChange('meta_title', e.target.value)}
                  placeholder="e.g. MSI GeForce RTX 5070 Gaming Trio 12GB Price in BD | CORENIX"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Custom Meta Description</label>
                <textarea
                  rows={2}
                  value={formData.meta_desc}
                  onChange={(e) => handleChange('meta_desc', e.target.value)}
                  placeholder="e.g. Buy MSI RTX 5070 Gaming Trio 12GB Graphics Card in Bangladesh with 3 years warranty from CORENIX. Check benchmarks, specs and live branch stock."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Focus Keyword</label>
                <input
                  type="text"
                  value={formData.focus_keyword}
                  onChange={(e) => handleChange('focus_keyword', e.target.value)}
                  placeholder="e.g. msi rtx 5070 gaming trio"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 12: PC BUILDER */}
        {activeTab === 12 && (
          <div className="space-y-4 text-xs">
            <h3 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-800 pb-3">
              12. PC Builder Engine Integration (Requirement 23)
            </h3>

            <div className="space-y-3">
              <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={formData.is_pc_builder}
                  onChange={(e) => handleChange('is_pc_builder', e.target.checked)}
                  className="rounded text-brand-500"
                />
                <span className="font-bold text-slate-900 dark:text-white">Enable this product in PC Builder</span>
              </label>

              {formData.is_pc_builder && (
                <div>
                  <label className="block text-slate-400 mb-1 font-semibold">Component Slot</label>
                  <select
                    value={formData.pc_builder_component}
                    onChange={(e) => handleChange('pc_builder_component', e.target.value)}
                    className="w-full max-w-xs bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white"
                  >
                    <option value="cpu">Processor (CPU)</option>
                    <option value="motherboard">Motherboard</option>
                    <option value="gpu">Graphics Card (GPU)</option>
                    <option value="ram">RAM</option>
                    <option value="storage">Storage (SSD)</option>
                    <option value="psu">Power Supply</option>
                    <option value="case">PC Case</option>
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 13: PUBLISH */}
        {activeTab === 13 && (
          <div className="space-y-6 text-center py-6">

            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{isEdit ? 'Ready to Save Changes?' : 'Ready to Publish Hardware?'}</h2>
              <p className="text-xs text-slate-400">
                {isEdit
                  ? 'Your changes will be saved to the product and reflected on the storefront right away.'
                  : 'The product will immediately be indexed in search, published to the category & brand pages, and added to the sitemap.'}
              </p>
            </div>

            <button
              onClick={handleSubmit}
              disabled={isSubmitting || !!slugError || !!skuError}
              className="px-8 py-3.5 rounded-xl bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-sm shadow-sm transition-all disabled:opacity-50"
            >
              {isSubmitting ? (isEdit ? 'Saving...' : 'Publishing Hardware...') : isEdit ? 'Save Changes' : 'Publish Product to Live Catalogue'}
            </button>
          </div>
        )}
      </div>
    <MediaPicker
      open={pickerPurpose !== null}
      onClose={() => setPickerPurpose(null)}
      multiSelect={pickerPurpose === 'gallery'}
      productId={productId ?? null}
      categoryId={Number(formData.category_id) || 0}
      brandId={Number(formData.brand_id) || 0}
      categorySlug={categorySlug}
      brandSlug={brandSlug}
      section="product"
      title={
        pickerPurpose === 'gallery'
          ? 'Add gallery images'
          : pickerPurpose === 'primary'
            ? 'Choose primary image'
            : 'Replace gallery image'
      }
      onSelect={(url: string, item: MediaSelection) => {
        if (pickerPurpose === 'primary') {
          handleChange('primary_image', url);
          if (item.alt_text) setPrimaryAlt(item.alt_text);
          // Never keep the primary duplicated in the gallery.
          setGallery((prev) => prev.filter((g) => g.url !== url));
        } else if (pickerPurpose && typeof pickerPurpose === 'object') {
          replaceGalleryImage(pickerPurpose.replaceKey, url, item.alt_text);
        }
      }}
      onSelectMany={(items: MediaSelection[]) => {
        // If there is no primary yet, the first picked image becomes it
        // and the rest go to the gallery (no duplicate of the primary).
        if (!formData.primary_image && items.length > 0) {
          handleChange('primary_image', items[0].url);
          if (items[0].alt_text) setPrimaryAlt(items[0].alt_text);
          addToGallery(items.slice(1));
        } else {
          addToGallery(items);
        }
      }}
    />
    </div>
  );
}
