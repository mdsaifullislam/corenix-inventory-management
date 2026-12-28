'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  ShoppingBag,
  PackageX,
  X,
} from 'lucide-react';
import { ADMIN_ALERT_EVENT, type AdminAlertDetail, type AdminAlertType } from '@/lib/admin-events';

interface Toast extends AdminAlertDetail {
  id: number;
  leaving?: boolean;
}

const STYLE: Record<AdminAlertType, { icon: string; barTrack: string }> = {
  success: { icon: 'text-green-600 dark:text-green-400', barTrack: 'bg-green-600' },
  error: { icon: 'text-red-600 dark:text-red-400', barTrack: 'bg-red-600' },
  warning: { icon: 'text-amber-600 dark:text-amber-400', barTrack: 'bg-amber-500' },
  info: { icon: 'text-slate-500 dark:text-slate-400', barTrack: 'bg-slate-400' },
  order: { icon: 'text-green-600 dark:text-green-400', barTrack: 'bg-green-600' },
  stock: { icon: 'text-red-600 dark:text-red-400', barTrack: 'bg-red-600' },
};

function ToastIcon({ type }: { type: AdminAlertType }) {
  const cls = 'w-5 h-5 shrink-0';
  switch (type) {
    case 'success':
      return <CheckCircle2 className={cls} />;
    case 'error':
      return <XCircle className={cls} />;
    case 'warning':
      return <AlertTriangle className={cls} />;
    case 'order':
      return <ShoppingBag className={cls} />;
    case 'stock':
      return <PackageX className={cls} />;
    default:
      return <Info className={cls} />;
  }
}

let toastSeq = 0;

export default function AdminEventAlerts() {
  const router = useRouter();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const seenNotificationsRef = useRef<Set<string> | null>(null);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 240);
  }, []);

  const push = useCallback(
    (detail: AdminAlertDetail) => {
      const id = ++toastSeq;
      const duration = detail.duration ?? (detail.type === 'error' ? 6000 : 4000);
      setToasts((prev) => [...prev.slice(-3), { ...detail, id }]);
      const timer = setTimeout(() => dismiss(id), duration);
      timersRef.current.set(id, timer);
    },
    [dismiss]
  );

  // 1) Local event alerts fired by admin actions after a save completes.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<AdminAlertDetail>).detail;
      if (detail && detail.title) push(detail);
    };
    window.addEventListener(ADMIN_ALERT_EVENT, handler);
    return () => window.removeEventListener(ADMIN_ALERT_EVENT, handler);
  }, [push]);

  // 2) Live event watcher: poll the notifications feed and pop a toast for
  // each genuinely new event (new order, stock alert). The first fetch only
  // seeds the seen set, so existing items never flood in on page load.
  useEffect(() => {
    let cancelled = false;

    async function poll() {
      // Hidden tab: toasts can't be seen; skip and catch up next tick.
      if (document.hidden) return;
      try {
        const res = await fetch('/api/admin/notifications');
        if (!res.ok) return;
        const data = await res.json();
        const items: any[] = Array.isArray(data.notifications) ? data.notifications : [];
        if (cancelled) return;

        if (seenNotificationsRef.current === null) {
          seenNotificationsRef.current = new Set(items.map((n) => String(n.id)));
          return;
        }
        const seen = seenNotificationsRef.current;
        const fresh = items.filter((n) => !seen.has(String(n.id)));
        for (const n of items) seen.add(String(n.id));

        for (const n of fresh.slice(0, 3)) {
          if (n.category === 'new_order') {
            push({ type: 'order', title: n.title, message: n.details, link: n.link });
          } else if (n.type === 'out_of_stock') {
            push({ type: 'stock', title: n.title, message: n.message, link: n.link });
          } else if (n.category === 'low_stock') {
            push({ type: 'warning', title: n.title, message: n.message, link: n.link });
          }
        }
      } catch {
        // transient network errors are ignored; the next poll retries
      }
    }

    poll();
    const interval = setInterval(poll, 30000);
    const onVisible = () => {
      if (!document.hidden) poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [push]);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-16 right-3 sm:right-5 z-[100] flex flex-col gap-2 w-[330px] max-w-[calc(100vw-24px)] pointer-events-none">
      <style>{`
        @keyframes corenix-toast-in {
          from { opacity: 0; transform: translateX(28px) scale(0.97); }
          to { opacity: 1; transform: translateX(0) scale(1); }
        }
        @keyframes corenix-toast-out {
          from { opacity: 1; transform: translateX(0); }
          to { opacity: 0; transform: translateX(20px); }
        }
        @keyframes corenix-toast-bar {
          from { width: 100%; }
          to { width: 0%; }
        }
      `}</style>
      {toasts.map((t) => {
        const style = STYLE[t.type] || STYLE.info;
        const duration = t.duration ?? (t.type === 'error' ? 6000 : 4000);
        return (
          <div
            key={t.id}
            onClick={() => {
              if (t.link) router.push(t.link);
              dismiss(t.id);
            }}
            className={`pointer-events-auto relative overflow-hidden flex items-start gap-2.5 pl-3 pr-2 py-2.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700/80 shadow-md ${
              t.link ? 'cursor-pointer' : ''
            }`}
            style={{
              animation: t.leaving
                ? 'corenix-toast-out 0.24s ease-in forwards'
                : 'corenix-toast-in 0.35s cubic-bezier(0.21, 1.02, 0.73, 1) forwards',
            }}
          >
            <span className={`mt-0.5 shrink-0 ${style.icon}`}>
              <ToastIcon type={t.type} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-bold text-slate-900 dark:text-white leading-snug line-clamp-1">
                {t.title}
              </span>
              {t.message && (
                <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2 mt-0.5">
                  {t.message}
                </span>
              )}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                dismiss(t.id);
              }}
              className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <span
              className={`absolute bottom-0 left-0 h-[2.5px] ${style.barTrack} opacity-70`}
              style={{ animation: `corenix-toast-bar ${duration}ms linear forwards` }}
            />
          </div>
        );
      })}
    </div>
  );
}
