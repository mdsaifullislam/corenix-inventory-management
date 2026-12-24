import PageHeader from '@/components/layout/PageHeader';
import CandlestickCharts from './CandlestickCharts';

export default function ApexCandlestickPage() {
  return (
    <>
      <PageHeader
        title="Candlestick Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Candlestick' },
        ]}
      />
      <p className="mb-4 rounded border border-amber-600/50 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300">
        Sample data — chart examples only, not shop figures.
      </p>
      <CandlestickCharts />
    </>
  );
}
