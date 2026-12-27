import React from 'react';
import FeatureGate from '@/components/FeatureGate';

// Feature toggle: plain disabled message when 'offers' is off in
// Admin → Site Settings (Settings itself is never gated).
export default function FeatureLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="offers">{children}</FeatureGate>;
}
