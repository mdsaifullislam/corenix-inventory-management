import PageHeader from '@/components/layout/PageHeader';
import BarCharts from './BarCharts';

export default function ApexBarPage() {
  return (
    <>
      <PageHeader
        title="Bar Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Bar' },
        ]}
      />
      <BarCharts />
    </>
  );
}
