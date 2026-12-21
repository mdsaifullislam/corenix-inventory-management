export default function AdminLoading() {
  return (
    <div className="animate-pulse p-6" aria-label="Loading">
      <div className="h-6 w-64 rounded bg-slate-200 dark:bg-slate-800" />
      <div className="mt-6 space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-12 rounded bg-slate-200 dark:bg-slate-800" />
        ))}
      </div>
    </div>
  );
}
