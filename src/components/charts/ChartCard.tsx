import type { ReactNode } from 'react';

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  /** Optional header-right content (e.g. range buttons). */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Titled admin card (.paces-card) that hosts a chart. */
export default function ChartCard({
  title,
  subtitle,
  action,
  children,
  className,
}: ChartCardProps) {
  return (
    <section
      className={`paces-card ${className ?? ''}`}
      style={{ padding: 'var(--pa-card-padding)', minHeight: 200 }}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="paces-card-title">{title}</h3>
          {subtitle ? (
            <p className="mt-0.5 text-[13px]" style={{ color: 'var(--pa-text-muted)' }}>
              {subtitle}
            </p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
