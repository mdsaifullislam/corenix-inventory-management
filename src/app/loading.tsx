export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-7xl animate-pulse px-4 py-8" aria-label="Loading">
      <div className="h-6 w-56 rounded bg-slate-200 dark:bg-slate-800" />
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="border border-slate-200 p-3 dark:border-slate-800">
            <div className="aspect-square rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-3 h-4 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-2 h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-3 h-5 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
    </div>
  );
}
