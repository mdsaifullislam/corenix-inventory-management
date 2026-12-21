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
      <SparklineCharts />
    </>
  );
}
