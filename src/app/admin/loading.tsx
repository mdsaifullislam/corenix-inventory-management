export default function AdminLoading() {
  return (
    <div className="p-6" role="status" aria-busy="true" aria-label="Loading admin page">
      <span className="sr-only">Loading admin page…</span>
      <div className="h-6 w-64 rounded bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
      <div className="mt-6 space-y-3" aria-hidden="true">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-12 rounded bg-slate-200 dark:bg-slate-800" />
        ))}
      </div>
    </div>
  );
}
