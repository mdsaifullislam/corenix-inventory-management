import type { Metadata } from 'next';
import SitePageView from '@/components/SitePageView';
import { getSitePage } from '@/lib/site-pages';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const page = await getSitePage('terms-and-conditions');
  return { title: page.title };
}

export default async function Page() {
  const page = await getSitePage('terms-and-conditions');
  return <SitePageView page={page} />;
}
