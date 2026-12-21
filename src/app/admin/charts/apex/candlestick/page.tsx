import PageHeader from '@/components/layout/PageHeader';
import CandlestickCharts from './CandlestickCharts';

export default function ApexCandlestickPage() {
  return (
    <>
      <PageHeader
        title="Candlestick Charts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Charts' },
          { label: 'Candlestick' },
        ]}
      />
      <CandlestickCharts />
    </>
  );
}
