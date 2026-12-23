import type { Metadata } from 'next';
import { Lato, Plus_Jakarta_Sans } from 'next/font/google';

const lato = Lato({ subsets: ['latin'], weight: ['300', '400', '700', '900'], display: 'swap', variable: '--font-lato' });
// Price display font: strong geometric digits for product-page prices.
// Latin only — the ৳ glyph falls back via the font-price stack
// (Noto Sans Bengali / system) in tailwind.config.ts.
const priceFont = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['600', '700', '800'], display: 'swap', variable: '--font-price' });
import './globals.css';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { CartProvider } from '@/context/CartContext';
import { SITE_URL, DEFAULT_OG_IMAGE } from '@/lib/site';
import { getSiteName } from '@/lib/site-settings';
import SiteNameProvider from '@/components/SiteNameProvider';
import MenuProvider from '@/components/MenuProvider';
import ToastProvider from '@/components/Toast';
import { getMenuTree } from '@/lib/menu';
import { getPublicEmiConfig } from '@/lib/emi-config';
import EmiConfigProvider from '@/components/EmiConfigProvider';

export async function generateMetadata(): Promise<Metadata> {
  const siteName = await getSiteName();
  const homeTitle = `${siteName} - Largest Computer, Laptop & Gadget Shop in Bangladesh`;
  const homeDesc = `Buy laptops, gaming PCs, processors, graphics cards, RAM, motherboards and gadgets at the best price in Bangladesh from ${siteName}. Official warranty, multi-branch stock and fast delivery.`;
  return {
    metadataBase: new URL(SITE_URL),
    title: homeTitle,
    description: homeDesc,
    keywords: 'computer price in bangladesh, laptop price in bangladesh, graphics card price in bd, gaming pc bd, pc builder bangladesh, processor price in bd, ram price in bd',
    alternates: { canonical: '/' },
    openGraph: {
      title: homeTitle,
      description: homeDesc,
      url: SITE_URL,
      siteName,
      type: 'website',
      images: [{ url: DEFAULT_OG_IMAGE, alt: `${siteName} - Computer, Laptop & Gadget Shop in Bangladesh` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: homeTitle,
      description: homeDesc,
      images: [DEFAULT_OG_IMAGE],
    },
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [siteName, menuTree, emiConfig] = await Promise.all([getSiteName(), getMenuTree(), getPublicEmiConfig()]);
  return (
    <html lang="en" className={`light font-sans ${lato.variable} ${priceFont.variable}`} data-theme="light" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                document.documentElement.classList.remove('dark');
                document.documentElement.classList.add('light');
                document.documentElement.setAttribute('data-theme', 'light');
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="bg-slate-50 text-slate-800 min-h-screen selection:bg-stone-500 selection:text-white font-sans antialiased transition-colors duration-200">
        <ThemeProvider>
          <CartProvider>
            <SiteNameProvider initialName={siteName}>
              <MenuProvider initialTree={menuTree}>
                <EmiConfigProvider initialConfig={emiConfig}>
                  {children}
                  <ToastProvider />
                </EmiConfigProvider>
              </MenuProvider>
            </SiteNameProvider>
          </CartProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
