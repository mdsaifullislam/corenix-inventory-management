import type { Metadata } from 'next';
import { Lato } from 'next/font/google';

// No 300: nothing in src uses font-light / weight 300, so that woff2
// was preloaded on every page and never painted with.
const lato = Lato({ subsets: ['latin'], weight: ['400', '700', '900'], display: 'swap', variable: '--font-lato' });
// Prices use Lato (900 weight, tabular-nums) via the font-price stack in
// tailwind.config.ts — no second Google Font fetch at build time.
import './globals.css';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { CartProvider } from '@/context/CartContext';
import { SITE_URL, DEFAULT_OG_IMAGE } from '@/lib/site';
import { getSiteName,getSiteSettings } from '@/lib/site-settings';
import {formatConfigFromSettings,setActiveFormat,parseFeatureToggles} from '@/lib/format';
import FeatureProvider from '@/components/FeatureProvider';
import SiteNameProvider from '@/components/SiteNameProvider';
import MenuProvider from '@/components/MenuProvider';
import ToastProvider from '@/components/Toast';
import { getMenuTree } from '@/lib/menu';
import { getPublicEmiConfig } from '@/lib/emi-config';
import EmiConfigProvider from '@/components/EmiConfigProvider';
import dynamic from 'next/dynamic';
// Feature-gated chrome: split out of the shared bundle so a disabled
// compare/analytics module ships no JS at all, and an enabled one
// loads as its own chunk instead of blocking first paint. The tray
// renders nothing until localStorage is read client-side, and the
// beacon has no UI, so neither changes SSR HTML.
const CompareTray = dynamic(() => import('@/components/compare/CompareTray'));
const PageViewBeacon = dynamic(
  () => import('@/components/analytics/PageViewBeacon')
);

export async function generateMetadata(): Promise<Metadata> {
  const settings=await getSiteSettings();const siteName=settings.site_name;setActiveFormat(formatConfigFromSettings(settings));
  const homeTitle = `${siteName} - ${settings.tagline}`;
  const homeDesc = `Buy laptops, gaming PCs, processors, graphics cards, RAM, motherboards and gadgets at the best price in ${settings.country||'Bangladesh'} from ${siteName}. Official warranty, multi-branch stock and fast delivery.`;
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
      images: [{ url: settings.og_image_url||DEFAULT_OG_IMAGE, alt: `${siteName} - Computer, Laptop & Gadget Shop in Bangladesh` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: homeTitle,
      description: homeDesc,
      images: [settings.og_image_url||DEFAULT_OG_IMAGE],
    },
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [settings, menuTree, emiConfig] = await Promise.all([getSiteSettings(), getMenuTree(), getPublicEmiConfig()]);const siteName=settings.site_name;setActiveFormat(formatConfigFromSettings(settings));const features=parseFeatureToggles(settings.feature_toggles);
  return (
    <html lang={settings.language||"en"} style={{"--brand-color":settings.brand_color||"#047857"} as React.CSSProperties} className={`light font-sans ${lato.variable}`} data-theme="light" suppressHydrationWarning>
      <head>{settings.favicon_url?<link rel="icon" href={settings.favicon_url}/>:null}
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
      <body className="bg-slate-50 text-slate-800 min-h-screen selection:bg-brand-600 selection:text-white font-sans antialiased transition-colors duration-200">
        <ThemeProvider>
          <CartProvider>
            <SiteNameProvider initialName={siteName}>
              <MenuProvider initialTree={menuTree}>
                <EmiConfigProvider initialConfig={emiConfig}>
                 <FeatureProvider initialFeatures={features}>
                  {children}
                  {features.visitor_analytics && <PageViewBeacon />}
                  {features.compare && <CompareTray />}
                  <ToastProvider />
                 </FeatureProvider>
                </EmiConfigProvider>
              </MenuProvider>
            </SiteNameProvider>
          </CartProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
