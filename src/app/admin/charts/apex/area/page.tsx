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
      <AreaCharts />
    </>
  );
}
