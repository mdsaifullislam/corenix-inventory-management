import PageHeader from '@/components/layout/PageHeader';
import ColumnCharts from './ColumnCharts';

export default function ApexColumnPage() {
  return (
    <>
      <PageHeader
        title="Column Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Column' },
        ]}
      />
      <ColumnCharts />
    </>
  );
}
