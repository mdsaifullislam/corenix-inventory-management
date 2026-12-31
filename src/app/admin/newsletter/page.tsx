import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import { query } from '@/lib/db';
import { ensureNewsletterTable } from '@/lib/newsletter';
import { Mail, Download } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function AdminNewsletterPage() {
  const menuDenied = await menuAccessDenied(['/admin/newsletter']);
  if (menuDenied) return menuDenied;
  let subscribers: any[] = [];
  try {
    await ensureNewsletterTable();
    subscribers = await query<any[]>(
      `SELECT id, email, to_char(created_at, 'YYYY-MM-DD HH24:MI') AS subscribed_at
       FROM newsletter_subscribers ORDER BY created_at DESC`
    );
  } catch {
    subscribers = [];
  }

  return (
    <div className="p-6">
      <div className="flex items-center justify-between flex-wrap gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Mail className="w-6 h-6" /> Newsletter Subscribers
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {subscribers.length} email{subscribers.length === 1 ? '' : 's'} collected from the footer subscribe box.
          </p>
        </div>
        <a
          href="/api/admin/newsletter"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-700"
        >
          <Download className="w-4 h-4" /> Download CSV
        </a>
      </div>

      {subscribers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-slate-500">
          No subscribers yet. When someone enters their email in the footer newsletter box, it will appear here.
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b border-slate-200 dark:border-slate-800">
                <th className="px-4 py-3 font-bold">#</th>
                <th className="px-4 py-3 font-bold">Email</th>
                <th className="px-4 py-3 font-bold">Subscribed</th>
              </tr>
            </thead>
            <tbody>
              {subscribers.map((s, i) => (
                <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                  <td className="px-4 py-2.5 text-slate-400">{i + 1}</td>
                  <td className="px-4 py-2.5 font-medium">{s.email}</td>
                  <td className="px-4 py-2.5 text-slate-500">{s.subscribed_at}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
