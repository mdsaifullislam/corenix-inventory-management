import PageHeader from '@/components/layout/PageHeader';
import HeatmapCharts from './HeatmapCharts';

export default function ApexHeatmapPage() {
  return (
    <>
      <PageHeader
        title="Heatmap Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Heatmap' },
        ]}
      />
      <HeatmapCharts />
    </>
  );
}
