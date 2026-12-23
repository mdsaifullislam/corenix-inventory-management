import EmiCalculatorClient from './EmiCalculatorClient';
import { getPublicEmiConfig } from '@/lib/emi-config';

// Admin-customizable (Admin → EMI Calculator): always read the current
// config so bank/tenure/fee edits show up without a rebuild. The config
// itself is cached server-side for 30s and invalidated on save.
export const dynamic = 'force-dynamic';

export default async function EmiCalculatorPage() {
  const config = await getPublicEmiConfig();
  return <EmiCalculatorClient config={config} />;
}
