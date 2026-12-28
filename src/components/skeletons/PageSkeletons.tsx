const bar = 'rounded bg-slate-200 dark:bg-slate-800';

export function ProductCardSkeleton() {
  return (
    <div className="border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <div className={`aspect-square ${bar}`} />
      <div className={`mt-3 h-4 ${bar}`} />
      <div className={`mt-2 h-4 w-2/3 ${bar}`} />
      <div className={`mt-3 h-5 w-1/2 ${bar}`} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className={`h-10 ${bar}`} />
        <div className={`h-10 ${bar}`} />
      </div>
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
    <div className="animate-pulse motion-reduce:animate-none" aria-label="Loading">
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
    <div className="mx-auto max-w-7xl animate-pulse motion-reduce:animate-none px-4 py-6" aria-label="Loading">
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
    <div className="mx-auto max-w-7xl animate-pulse motion-reduce:animate-none px-4 py-6" aria-label="Loading">
      <div className={`h-4 w-96 max-w-full ${bar}`} />
      <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div className="flex gap-3">
          <div className="flex flex-col gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className={`h-16 w-16 ${bar}`} />
            ))}
          </div>
          <div className={`aspect-square min-w-0 flex-1 ${bar}`} />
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
    <div className="mx-auto max-w-7xl animate-pulse motion-reduce:animate-none px-4 py-6" aria-label="Loading">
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
    <div className="mx-auto max-w-7xl animate-pulse motion-reduce:animate-none px-4 py-6" aria-label="Loading">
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
    <div className="mx-auto max-w-7xl animate-pulse motion-reduce:animate-none px-4 py-6" aria-label="Loading">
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
    <div className="mx-auto max-w-md animate-pulse motion-reduce:animate-none px-4 py-10" aria-label="Loading">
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

// --- Round 3: skeletons for the remaining storefront routes. Each mirrors
// the real page's container width, padding and card structure so the swap
// to content does not shift layout (Saiful: skeletons must match the page).

/** SitePageView (about / privacy / refund / terms / warranty):
 *  max-w-3xl, py-12, one rounded-3xl article card. */
export function ArticleSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl animate-pulse motion-reduce:animate-none px-4 py-12" aria-label="Loading">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
        <div className={`h-9 w-64 max-w-full ${bar}`} />
        <div className="mt-6 space-y-4">
          <div className={`h-5 w-48 ${bar}`} />
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={`h-4 ${i === 3 ? 'w-2/3' : 'w-full'} ${bar}`} />
          ))}
          <div className={`h-5 w-40 pt-2 ${bar}`} />
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className={`ml-5 h-4 ${i % 2 ? 'w-3/4' : 'w-5/6'} ${bar}`} />
          ))}
          <div className={`h-5 w-44 pt-2 ${bar}`} />
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className={`h-4 ${i === 2 ? 'w-1/2' : 'w-full'} ${bar}`} />
          ))}
        </div>
      </section>
    </div>
  );
}

/** Account portal: max-w-5xl, py-10, breadcrumb + title, then the
 *  lg 7/5 auth card + side panel grid shown to signed-out visitors. */
export function AccountSkeleton() {
  return (
    <div className="animate-pulse motion-reduce:animate-none px-4 py-10 sm:px-6 lg:px-8" aria-label="Loading">
      <div className="mx-auto max-w-5xl">
        <div className={`h-4 w-40 ${bar}`} />
        <div className={`mt-2 h-10 w-96 max-w-full ${bar}`} />
        <div className={`mt-2 h-4 w-full max-w-2xl ${bar}`} />
        <div className="mt-8 grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-8 lg:col-span-7">
            <div className={`h-11 w-full rounded-2xl ${bar}`} />
            <div className={`mt-6 h-16 w-full rounded-2xl ${bar}`} />
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="mt-4">
                <div className={`h-4 w-44 ${bar}`} />
                <div className={`mt-2 h-11 w-full rounded-xl ${bar}`} />
              </div>
            ))}
            <div className={`mt-6 h-12 w-full rounded-xl ${bar}`} />
          </div>
          <div className="space-y-4 lg:col-span-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
                <div className={`h-10 w-10 rounded-xl ${bar}`} />
                <div className={`mt-3 h-5 w-2/3 ${bar}`} />
                <div className={`mt-2 h-4 w-full ${bar}`} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Complaint: max-w-3xl, py-12, rounded-3xl card, icon+title header,
 *  sm 2-col fields, textarea, submit. */
export function ComplaintSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl animate-pulse motion-reduce:animate-none px-4 py-12" aria-label="Loading">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
        <div className="flex items-start gap-4">
          <div className={`h-12 w-12 shrink-0 rounded-2xl ${bar}`} />
          <div className="flex-1">
            <div className={`h-3 w-32 ${bar}`} />
            <div className={`mt-2 h-9 w-72 max-w-full ${bar}`} />
            <div className={`mt-2 h-4 w-full max-w-md ${bar}`} />
          </div>
        </div>
        <div className="mt-8 grid gap-5 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i}>
              <div className={`h-4 w-24 ${bar}`} />
              <div className={`mt-2 h-12 w-full rounded-xl ${bar}`} />
            </div>
          ))}
        </div>
        <div className="mt-5">
          <div className={`h-4 w-24 ${bar}`} />
          <div className={`mt-2 h-12 w-full rounded-xl ${bar}`} />
        </div>
        <div className="mt-5">
          <div className={`h-4 w-24 ${bar}`} />
          <div className={`mt-2 h-32 w-full rounded-xl ${bar}`} />
        </div>
        <div className={`mt-6 h-12 w-48 rounded-xl ${bar}`} />
      </section>
    </div>
  );
}

/** EMI calculator: max-w-2xl, py-12/16, small title, one minimal card
 *  with sm 2-col amount/bank fields and the Calculate button. */
export function EmiCalculatorSkeleton() {
  return (
    <div className="mx-auto w-full max-w-2xl animate-pulse motion-reduce:animate-none px-4 py-12 sm:py-16" aria-label="Loading">
      <div className={`h-7 w-44 ${bar}`} />
      <div className="mt-8 rounded-2xl border border-slate-200 p-6 dark:border-slate-800 sm:p-8">
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i}>
              <div className={`h-4 w-20 ${bar}`} />
              <div className={`mt-2 h-12 w-full rounded-lg ${bar}`} />
            </div>
          ))}
        </div>
        <div className={`mt-5 h-12 w-full rounded-lg sm:w-44 ${bar}`} />
      </div>
    </div>
  );
}

/** UPS calculator: max-w-7xl, py-8/12, hero card (copy + result panel),
 *  then the lg 12-col device-picker / summary grid. */
export function UpsCalculatorSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl animate-pulse motion-reduce:animate-none space-y-10 px-4 py-8 lg:py-12" aria-label="Loading">
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-10">
        <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-center">
          <div className="w-full max-w-2xl space-y-4">
            <div className={`h-7 w-48 rounded-full ${bar}`} />
            <div className={`h-12 w-full ${bar}`} />
            <div className={`h-12 w-3/4 ${bar}`} />
            <div className={`h-4 w-full ${bar}`} />
            <div className={`h-4 w-5/6 ${bar}`} />
          </div>
          <div className={`h-56 w-full shrink-0 rounded-3xl sm:min-w-[320px] lg:w-80 ${bar}`} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <div className={`h-7 w-64 ${bar}`} />
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className={`h-28 rounded-2xl ${bar}`} />
            ))}
          </div>
        </div>
        <aside className="lg:col-span-4">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className={`h-6 w-44 ${bar}`} />
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mt-4 flex justify-between">
                <div className={`h-4 w-28 ${bar}`} />
                <div className={`h-4 w-20 ${bar}`} />
              </div>
            ))}
            <div className={`mt-6 h-12 w-full rounded-xl ${bar}`} />
          </div>
        </aside>
      </div>
    </div>
  );
}

/** RMA hub: max-w-7xl, py-8, centred max-w-3xl tracking card with the
 *  search row, then the max-w-2xl service-request form card. */
export function RmaSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl animate-pulse motion-reduce:animate-none space-y-12 px-4 py-8" aria-label="Loading">
      <div className="mx-auto max-w-3xl space-y-4 rounded-3xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
        <div className={`mx-auto h-12 w-12 rounded-2xl ${bar}`} />
        <div className={`mx-auto h-9 w-80 max-w-full ${bar}`} />
        <div className={`mx-auto h-4 w-full max-w-md ${bar}`} />
        <div className="mx-auto flex max-w-lg gap-2 pt-2">
          <div className={`h-12 flex-1 rounded-xl ${bar}`} />
          <div className={`h-12 w-28 rounded-xl ${bar}`} />
        </div>
      </div>
      <div className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <div className={`h-7 w-64 ${bar}`} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i}>
              <div className={`h-4 w-28 ${bar}`} />
              <div className={`mt-2 h-12 w-full rounded-xl ${bar}`} />
            </div>
          ))}
        </div>
        <div className={`h-24 w-full rounded-xl ${bar}`} />
        <div className={`h-12 w-52 rounded-xl ${bar}`} />
      </div>
    </div>
  );
}

/** Stores: max-w-7xl, py-12, centred header, md 2-col branch cards. */
export function StoresSkeleton() {
  return (
    <div className="mx-auto w-full max-w-7xl animate-pulse motion-reduce:animate-none space-y-12 px-4 py-12" aria-label="Loading">
      <div className="mx-auto max-w-2xl space-y-3">
        <div className={`mx-auto h-4 w-44 ${bar}`} />
        <div className={`mx-auto h-10 w-full max-w-lg ${bar}`} />
        <div className={`mx-auto h-4 w-full ${bar}`} />
        <div className={`mx-auto h-4 w-4/5 ${bar}`} />
      </div>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-8">
            <div className="flex items-center justify-between">
              <div className={`h-6 w-28 rounded-full ${bar}`} />
              <div className={`h-4 w-36 ${bar}`} />
            </div>
            <div>
              <div className={`h-7 w-3/4 ${bar}`} />
              <div className={`mt-2 h-4 w-full ${bar}`} />
            </div>
            <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className={`h-4 w-56 ${bar}`} />
              <div className={`h-4 w-64 max-w-full ${bar}`} />
              <div className={`h-4 w-72 max-w-full ${bar}`} />
            </div>
            <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className={`h-3 w-32 ${bar}`} />
              <div className="mt-3 grid grid-cols-2 gap-2">
                {Array.from({ length: 4 }).map((_, j) => (
                  <div key={j} className={`h-4 w-full ${bar}`} />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
