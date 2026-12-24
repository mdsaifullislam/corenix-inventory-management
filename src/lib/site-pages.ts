import { ensureSchema, query, queryOne } from './db';

export interface SitePage {
  slug: string;
  title: string;
  content: string;
  updated_at?: string;
}

export const SITE_PAGE_SLUGS = [
  'about',
  'terms-and-conditions',
  'refund-policy',
  'privacy-policy',
  'warranty-policy',
] as const;

const DEFAULTS: SitePage[] = [
  {
    slug: 'about',
    title: 'About Us',
    content: `## Who we are
Bytex is a computer and technology shop in Bangladesh, selling laptops, desktop PCs, components, gaming gear and accessories from genuine brands with official warranty.

## What we sell
- Laptops and desktop computers
- PC components: processors, motherboards, graphics cards, RAM, SSDs and more
- Gaming keyboards, mice, headsets and chairs
- Monitors, printers, routers and networking products

## Why buy from us
- Genuine products with official brand warranty
- Competitive prices with regular offers
- Help choosing the right product for your budget and use
- After-sales support through our service centre

Visit our branches or order online for delivery across Bangladesh.`,
  },
  {
    slug: 'terms-and-conditions',
    title: 'Terms & Conditions',
    content: `## Orders
By placing an order on this website you agree to these terms. An order is confirmed once we verify product availability and your delivery details.

## Pricing
- All prices are in Bangladeshi Taka (BDT) and include VAT where applicable.
- Prices and stock can change without notice. If a price was listed incorrectly, we will contact you before processing the order.

## Delivery
- Inside Dhaka: usually 1-2 working days.
- Outside Dhaka: usually 2-4 working days.
- Delivery charges, if any, are shown at checkout.

## Product information
We try to keep specifications, images and prices accurate, but minor differences can occur. Please check the product details before ordering, and contact us if anything is unclear.

## Warranty
Products carry the warranty stated on the product page. See our Warranty Policy page for details.

## Changes
We may update these terms at any time. The version on this page at the time of your order applies to that order.`,
  },
  {
    slug: 'refund-policy',
    title: 'Refund Policy',
    content: `## Checking your product
Please check your product in front of the delivery person where possible, and keep the invoice, box and all accessories.

## Damaged or wrong product
If you receive a damaged, defective or wrong product, contact us within 3 days of delivery. We will replace it or refund you after checking the product.

## Change of mind
Unused products in original sealed packaging may be returned within 7 days of delivery. A restocking or delivery charge may apply. Opened software, used consumables and products damaged by the customer cannot be returned.

## Refund method and time
Approved refunds are sent to your original payment method or mobile banking account within 7-10 working days after we receive and check the returned product.

## Warranty issues
Faults covered by warranty are handled under our Warranty Policy, not as refunds.`,
  },
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    content: `## What we collect
- Your name, phone number, email and delivery address when you order or create an account
- Order history and support messages
- Basic technical data such as device and browser type

## How we use it
- To process and deliver your orders
- To contact you about orders, warranty and support
- To send offers and newsletters only if you subscribed

## What we do not do
- We do not sell your personal information.
- We do not store your full card details; payments are handled by the payment provider.

## Sharing
We share only the information needed with delivery partners and payment providers to complete your order, and where required by law.

## Your choices
You can ask us to update or delete your personal information, and unsubscribe from newsletters at any time using the link in the email or by contacting us.`,
  },
  {
    slug: 'warranty-policy',
    title: 'Warranty Policy',
    content: `## Official warranty
Products sold by Bytex carry the official brand or importer warranty stated on the product page and invoice. Keep your invoice safe - it is required for warranty claims.

## How to claim
- Bring or send the product with the invoice to our service centre.
- We check the product and forward it to the brand or importer service centre if needed.
- Warranty service time depends on the brand; we will keep you updated.

## What warranty does not cover
- Physical damage, liquid damage, burn marks or damage from wrong voltage
- Damage from misuse, unauthorized repair or modification
- Software problems, viruses and data loss - please back up your data before service
- Accessories and consumables unless stated otherwise

## Replacement
If a product cannot be repaired under warranty, the brand or importer decides on repair, replacement or refund according to their policy.`,
  },
];

let ensured: Promise<void> | null = null;

export function ensureSitePagesTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const ready = await ensureSchema('site-pages', [
        `CREATE TABLE IF NOT EXISTS site_pages (
           slug VARCHAR(100) PRIMARY KEY,
           title VARCHAR(255) NOT NULL,
           content TEXT NOT NULL DEFAULT '',
           updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
         )`,
      ]);
      if (!ready) return; // callers fall back to DEFAULTS
      for (const page of DEFAULTS) {
        await query(
          `INSERT INTO site_pages (slug, title, content) VALUES (?, ?, ?)
           ON CONFLICT (slug) DO NOTHING`,
          [page.slug, page.title, page.content]
        ).catch(() => undefined);
      }
    })();
  }
  return ensured;
}

export async function getSitePage(slug: string): Promise<SitePage> {
  const fallback = DEFAULTS.find((p) => p.slug === slug) || { slug, title: slug, content: '' };
  try {
    await ensureSitePagesTable();
    const row = await queryOne<any>(
      `SELECT slug, title, content, to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
       FROM site_pages WHERE slug = ?`,
      [slug]
    );
    return row || fallback;
  } catch {
    return fallback;
  }
}

export async function getAllSitePages(): Promise<SitePage[]> {
  try {
    await ensureSitePagesTable();
    const rows = await query<any[]>(
      `SELECT slug, title, content, to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
       FROM site_pages`
    );
    return SITE_PAGE_SLUGS.map(
      (slug) => rows.find((r) => r.slug === slug) || DEFAULTS.find((p) => p.slug === slug)!
    );
  } catch {
    return DEFAULTS;
  }
}
