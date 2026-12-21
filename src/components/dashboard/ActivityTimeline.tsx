'use client';

/**
 * Recent admin activity timeline from REAL audit logs
 * (super-admin only upstream; may legitimately be empty).
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import type { AuditLogEntry } from './types';
import { formatDateTime } from './format';

interface ActionStyle {
  icon: LucideIcon;
  bg: string;
  fg: string;
}

function actionStyle(action: string): ActionStyle {
  const a = action.toLowerCase();
  if (/(delete|archive|remove)/.test(a))
    return { icon: Trash2, bg: 'var(--pa-danger-soft)', fg: 'var(--pa-danger)' };
  if (/(create|add|insert)/.test(a))
    return { icon: Plus, bg: 'var(--pa-success-soft)', fg: 'var(--pa-success)' };
  if (/(toggle|status)/.test(a))
    return { icon: RefreshCw, bg: 'var(--pa-warning-soft)', fg: 'var(--pa-warning)' };
  if (/(update|edit)/.test(a))
    return { icon: Pencil, bg: 'var(--pa-info-soft)', fg: 'var(--pa-info)' };
  return { icon: Activity, bg: 'var(--pa-primary-soft)', fg: 'var(--pa-primary)' };
}

function relativeTime(value: string | Date, now: number): string {
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '';
  const diffSec = Math.max(0, Math.floor((now - then) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatDateTime(value);
}

export default function ActivityTimeline({ logs }: { logs: AuditLogEntry[] }) {
  // Relative times computed after mount to avoid SSR/client clock mismatch;
  // until then the absolute timestamp is shown.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="paces-card h-full p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="paces-card-title flex items-center gap-2">
            <Shield className="h-4 w-4" style={{ color: 'var(--pa-primary)' }} />
            Recent Activity
          </h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
            Latest staff changes across the admin
          </p>
        </div>
        <Link
          href="/admin/activity-log"
          className="paces-focus inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold hover:underline"
          style={{ color: 'var(--pa-primary)' }}
        >
          Full log
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {logs.length === 0 ? (
        <div className="py-10 text-center">
          <Activity
            className="mx-auto h-8 w-8"
            style={{ color: 'var(--pa-text-muted)' }}
          />
          <p className="mt-2 text-sm font-medium" style={{ color: 'var(--pa-text)' }}>
            No recent activity
          </p>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
            Admin changes will show up here as they happen.
          </p>
        </div>
      ) : (
        <ol className="relative mt-5 space-y-5">
          {/* Vertical rail */}
          <span
            aria-hidden="true"
            className="absolute bottom-2 left-[15px] top-2 w-px"
            style={{ background: 'var(--pa-border)' }}
          />
          {logs.map((log) => {
            const action = log.action?.trim() || 'Activity';
            const style = actionStyle(action);
            const Icon = style.icon;
            const user = log.user_name?.trim() || 'System Admin';
            return (
              <li key={log.id} className="relative flex gap-3.5">
                <span
                  className="z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  style={{
                    background: style.bg,
                    color: style.fg,
                    boxShadow: '0 0 0 4px var(--pa-surface)',
                  }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1 pb-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span
                      className="max-w-[180px] truncate text-[13px] font-semibold"
                      style={{ color: 'var(--pa-text)' }}
                      title={user}
                    >
                      {user}
                    </span>
                    <span
                      className="paces-badge"
                      style={{ background: style.bg, color: style.fg }}
                    >
                      {action}
                    </span>
                    {log.module ? (
                      <span
                        className="paces-badge uppercase"
                        style={{
                          background: 'var(--pa-surface-2)',
                          color: 'var(--pa-text-2)',
                        }}
                      >
                        {log.module}
                        {log.record_id != null && log.record_id !== ''
                          ? ` #${log.record_id}`
                          : ''}
                      </span>
                    ) : null}
                  </div>
                  <p
                    className="mt-0.5 text-xs"
                    style={{ color: 'var(--pa-text-muted)' }}
                  >
                    {log.role_name ? `${log.role_name} · ` : ''}
                    <time
                      dateTime={new Date(log.created_at).toISOString()}
                      title={formatDateTime(log.created_at)}
                    >
                      {now === null
                        ? formatDateTime(log.created_at)
                        : relativeTime(log.created_at, now)}
                    </time>
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
