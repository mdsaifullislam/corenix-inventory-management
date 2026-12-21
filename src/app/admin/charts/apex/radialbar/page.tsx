import PageHeader from '@/components/layout/PageHeader';
import RadialBarCharts from './RadialBarCharts';

export default function ApexRadialBarPage() {
  return (
    <>
      <PageHeader
        title="Radial Bar Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Radial Bar' },
        ]}
      />
      <RadialBarCharts />
    </>
  );
}
