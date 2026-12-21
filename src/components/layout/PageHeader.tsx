'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface PageHeaderProps {
  title: string;
  breadcrumb?: BreadcrumbItem[];
  actions?: React.ReactNode;
}

/** Paces-style page header: title left, breadcrumb + actions right. */
export default function PageHeader({ title, breadcrumb, actions }: PageHeaderProps) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-lg font-bold" style={{ color: 'var(--pa-text)' }}>
        {title}
      </h1>
      <div className="flex flex-wrap items-center gap-3">
        {breadcrumb && breadcrumb.length > 0 && (
          <nav aria-label="Breadcrumb">
            <ol className="flex items-center gap-1 text-[13px]">
              {breadcrumb.map((item, i) => {
                const last = i === breadcrumb.length - 1;
                return (
                  <li key={`${item.label}-${i}`} className="flex items-center gap-1">
                    {i > 0 && (
                      <ChevronRight
                        className="h-3.5 w-3.5 rtl:rotate-180"
                        style={{ color: 'var(--pa-text-muted)' }}
                        aria-hidden="true"
                      />
                    )}
                    {item.href && !last ? (
                      <Link
                        href={item.href}
                        className="paces-focus rounded font-medium transition-colors hover:underline"
                        style={{ color: 'var(--pa-text-muted)' }}
                      >
                        {item.label}
                      </Link>
                    ) : (
                      <span
                        aria-current={last ? 'page' : undefined}
                        className={last ? 'font-semibold' : 'font-medium'}
                        style={{ color: last ? 'var(--pa-primary)' : 'var(--pa-text-muted)' }}
                      >
                        {item.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        {actions}
      </div>
    </div>
  );
}
