import PageHeader from '@/components/layout/PageHeader';
import SparklineCharts from './SparklineCharts';

export default function ApexSparklinesPage() {
  return (
    <>
      <PageHeader
        title="Sparklines"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Sparklines' },
        ]}
      />
      <p className="mb-4 rounded border border-amber-600/50 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300">
        Sample data — chart examples only, not shop figures.
      </p>
      <SparklineCharts />
    </>
  );
}
