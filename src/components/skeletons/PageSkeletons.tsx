const bar = 'rounded bg-slate-200 dark:bg-slate-800';

export function ProductCardSkeleton() {
  return (
    <div className="border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <div className={`aspect-square ${bar}`} />
      <div className={`mt-3 h-4 ${bar}`} />
      <div className={`mt-2 h-4 w-2/3 ${bar}`} />
      <div className={`mt-3 h-5 w-1/2 ${bar}`} />
      <div className={`mt-3 h-9 ${bar}`} />
    </div>
  );
}

export function ProductGridSkeleton({ count = 10, cols = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5' }: { count?: number; cols?: string }) {
  return (
    <div className={`grid ${cols} gap-4`}>
      {Array.from({ length: count }).map((_, i) => <ProductCardSkeleton key={i} />)}
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="animate-pulse" aria-label="Loading">
      <div className="mx-auto max-w-7xl px-4 pt-4">
        <div className={`aspect-[21/9] w-full ${bar}`} />
      </div>
      <section className="mx-auto max-w-7xl px-4 py-8">
        <div className={`h-6 w-64 ${bar}`} />
        <div className="mt-5"><ProductGridSkeleton count={5} /></div>
      </section>
      <section className="mx-auto max-w-7xl px-4 py-8">
        <div className={`h-6 w-56 ${bar}`} />
        <div className="mt-5"><ProductGridSkeleton count={5} /></div>
      </section>
    </div>
  );
}

export function ListingSkeleton() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-6" aria-label="Loading">
      <div className={`h-4 w-72 ${bar}`} />
      <div className={`mt-3 h-8 w-80 ${bar}`} />
      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <aside className="hidden lg:col-span-3 lg:block">
          <div className={`h-6 w-32 ${bar}`} />
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className={`mt-4 h-4 ${i % 2 ? 'w-3/4' : 'w-full'} ${bar}`} />
          ))}
        </aside>
        <div className="lg:col-span-9">
          <ProductGridSkeleton count={9} cols="grid-cols-2 sm:grid-cols-3" />
        </div>
      </div>
    </div>
  );
}

export function ProductDetailSkeleton() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-6" aria-label="Loading">
      <div className={`h-4 w-96 max-w-full ${bar}`} />
      <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div>
          <div className={`aspect-square w-full ${bar}`} />
          <div className="mt-3 flex gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className={`h-20 w-20 ${bar}`} />
            ))}
          </div>
        </div>
        <div>
          <div className={`h-8 w-full ${bar}`} />
          <div className={`mt-2 h-8 w-2/3 ${bar}`} />
          <div className={`mt-4 h-4 w-48 ${bar}`} />
          <div className={`mt-6 h-10 w-56 ${bar}`} />
          <div className={`mt-4 h-16 w-full ${bar}`} />
          <div className="mt-6 flex gap-3">
            <div className={`h-12 flex-1 ${bar}`} />
            <div className={`h-12 flex-1 ${bar}`} />
          </div>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className={`mt-4 h-4 ${i % 2 ? 'w-5/6' : 'w-full'} ${bar}`} />
          ))}
        </div>
      </div>
      <div className={`mt-10 h-6 w-64 ${bar}`} />
      <div className="mt-4 space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className={`h-5 w-full ${bar}`} />
        ))}
      </div>
    </div>
  );
}

export function OfferListSkeleton() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-6" aria-label="Loading">
      <div className={`h-4 w-40 ${bar}`} />
      <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className={`aspect-[4/3] w-full ${bar}`} />
            <div className="p-4">
              <div className="flex justify-between">
                <div className={`h-4 w-32 ${bar}`} />
                <div className={`h-4 w-20 ${bar}`} />
              </div>
              <div className={`mx-auto mt-4 h-6 w-40 ${bar}`} />
              <div className={`mx-auto mt-3 h-4 w-56 ${bar}`} />
              <div className={`mx-auto mt-4 h-8 w-44 rounded-full ${bar}`} />
              <div className={`mt-4 h-10 w-full ${bar}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OfferDetailSkeleton() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-6" aria-label="Loading">
      <div className={`h-4 w-56 ${bar}`} />
      <div className={`mt-4 aspect-[21/9] w-full ${bar}`} />
      <div className={`mx-auto mt-6 h-8 w-72 ${bar}`} />
      <div className={`mx-auto mt-3 h-4 w-96 max-w-full ${bar}`} />
      <div className="mt-6 flex justify-center gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={`h-16 w-16 ${bar}`} />
        ))}
      </div>
      <div className="mt-10">
        <ProductGridSkeleton count={10} />
      </div>
    </div>
  );
}

export function CartSkeleton() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-6" aria-label="Loading">
      <div className={`h-8 w-48 ${bar}`} />
      <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex gap-4 border border-slate-200 p-4 dark:border-slate-800">
              <div className={`h-24 w-24 shrink-0 ${bar}`} />
              <div className="flex-1">
                <div className={`h-5 w-3/4 ${bar}`} />
                <div className={`mt-2 h-4 w-32 ${bar}`} />
                <div className={`mt-4 h-5 w-24 ${bar}`} />
              </div>
            </div>
          ))}
        </div>
        <aside className="lg:col-span-4">
          <div className="border border-slate-200 p-5 dark:border-slate-800">
            <div className={`h-6 w-40 ${bar}`} />
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mt-4 flex justify-between">
                <div className={`h-4 w-24 ${bar}`} />
                <div className={`h-4 w-20 ${bar}`} />
              </div>
            ))}
            <div className={`mt-6 h-12 w-full ${bar}`} />
          </div>
        </aside>
      </div>
    </div>
  );
}

export function FormSkeleton() {
  return (
    <div className="mx-auto max-w-md animate-pulse px-4 py-10" aria-label="Loading">
      <div className={`mx-auto h-8 w-48 ${bar}`} />
      <div className="mt-8 space-y-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i}>
            <div className={`h-4 w-28 ${bar}`} />
            <div className={`mt-2 h-11 w-full ${bar}`} />
          </div>
        ))}
        <div className={`h-12 w-full ${bar}`} />
      </div>
    </div>
  );
}
