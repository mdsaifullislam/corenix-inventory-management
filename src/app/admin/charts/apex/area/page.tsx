import PageHeader from '@/components/layout/PageHeader';
import AreaCharts from './AreaCharts';

export default function ApexAreaPage() {
  return (
    <>
      <PageHeader
        title="Area Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Area' },
        ]}
      />
      <p className="mb-4 rounded border border-amber-600/50 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300">
        Sample data — chart examples only, not shop figures.
      </p>
      <AreaCharts />
    </>
  );
}
