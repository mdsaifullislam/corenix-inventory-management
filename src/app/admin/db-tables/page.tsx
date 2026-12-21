import React from 'react';
import DbTablesViewer from '@/components/admin/DbTablesViewer';

export const dynamic = 'force-dynamic';

/**
 * Database Tables: read-only, table-by-table view of the Postgres
 * database (Super Admin only — menu-gated and enforced again in
 * /api/admin/db-tables). Sensitive columns are masked server-side.
 */
export default function AdminDbTablesPage() {
  return (
    <div className="space-y-4 min-w-0">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-brand-400">
          System
        </span>
        <h1 className="text-2xl font-black" style={{ color: 'var(--pa-text)' }}>
          Database Tables
        </h1>
        <p className="text-xs mt-1" style={{ color: 'var(--pa-text-muted)' }}>
          Every table in the database, table by table. Read-only — nothing here
          can be edited or deleted. Password, hash, secret and token columns are
          always masked.
        </p>
      </div>

      <DbTablesViewer />
    </div>
  );
}
