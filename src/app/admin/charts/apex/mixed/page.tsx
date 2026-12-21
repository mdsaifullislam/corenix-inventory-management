import PageHeader from '@/components/layout/PageHeader';
import MixedCharts from './MixedCharts';

export default function ApexMixedPage() {
  return (
    <>
      <PageHeader
        title="Mixed Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Mixed' },
        ]}
      />
      <MixedCharts />
    </>
  );
}
