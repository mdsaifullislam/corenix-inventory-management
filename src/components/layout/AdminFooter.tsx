'use client';

import React from 'react';
import Link from 'next/link';
import { useSiteName } from '@/components/SiteNameProvider';

export default function AdminFooter() {
  const siteName = useSiteName();
  const year = new Date().getFullYear();
  return (
    <footer
      className="mt-auto flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 py-4 text-[13px] print:hidden"
      style={{
        borderTop: 'var(--pa-border-width) solid var(--pa-border)',
        color: 'var(--pa-text-muted)',
        background: 'var(--pa-surface)',
      }}
    >
      <p>
        © {year} <span className="font-semibold" style={{ color: 'var(--pa-text-2)' }}>{siteName}</span> Admin.
        All rights reserved.
      </p>
      <nav aria-label="Footer" className="flex items-center gap-4">
        {[
          ['About', '/about'],
          ['Support', '/admin/complaints'],
          ['Contact', '/admin/settings'],
        ].map(([label, href]) => (
          <Link
            key={label}
            href={href}
            className="paces-focus rounded font-medium transition-colors hover:underline"
            style={{ color: 'var(--pa-text-muted)' }}
          >
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
