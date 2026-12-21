import React from 'react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import type { SitePage } from '@/lib/site-pages';

/** Renders simple markdown-ish content: ## headings, - lists, paragraphs. */
function renderContent(content: string): React.ReactNode[] {
  const blocks: React.ReactNode[] = [];
  const lines = content.split('\n');
  let list: string[] = [];
  const flushList = (key: string) => {
    if (list.length) {
      blocks.push(
        <ul key={key} className="list-disc pl-6 space-y-1.5 text-slate-600 dark:text-slate-300">
          {list.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      );
      list = [];
    }
  };
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) {
      flushList(`l-${i}`);
      return;
    }
    if (line.startsWith('## ')) {
      flushList(`l-${i}`);
      blocks.push(
        <h2 key={i} className="text-xl font-black text-slate-900 dark:text-white pt-4 first:pt-0">
          {line.slice(3)}
        </h2>
      );
    } else if (line.startsWith('- ')) {
      list.push(line.slice(2));
    } else {
      flushList(`l-${i}`);
      blocks.push(
        <p key={i} className="text-slate-600 dark:text-slate-300 leading-relaxed">
          {line}
        </p>
      );
    }
  });
  flushList('l-end');
  return blocks;
}

export default function SitePageView({ page }: { page: SitePage }) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-12">
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-navy-900 sm:p-10">
          <h1 className="text-3xl font-black text-slate-900 dark:text-white mb-6">{page.title}</h1>
          <div className="space-y-4">{renderContent(page.content)}</div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
