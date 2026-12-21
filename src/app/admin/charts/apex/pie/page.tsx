import PageHeader from '@/components/layout/PageHeader';
import PieCharts from './PieCharts';

export default function ApexPiePage() {
  return (
    <>
      <PageHeader
        title="Pie Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Pie' },
        ]}
      />
      <PieCharts />
    </>
  );
}
