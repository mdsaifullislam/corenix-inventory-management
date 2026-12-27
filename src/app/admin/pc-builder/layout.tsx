import React from 'react';
import FeatureGate from '@/components/FeatureGate';

// Feature toggle: plain disabled message when 'pc_builder' is off in
// Admin → Site Settings (Settings itself is never gated).
export default function FeatureLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="pc_builder">{children}</FeatureGate>;
}
