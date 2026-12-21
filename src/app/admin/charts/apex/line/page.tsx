import PageHeader from '@/components/layout/PageHeader';
import LineCharts from './LineCharts';

export default function ApexLinePage() {
  return (
    <>
      <PageHeader
        title="Line Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Line' },
        ]}
      />
      <LineCharts />
    </>
  );
}
