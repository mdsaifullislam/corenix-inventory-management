import React from 'react';
import FeatureGate from '@/components/FeatureGate';

// Feature toggle: plain disabled message when 'visitor_analytics' is off in
// Admin → Site Settings (Settings itself is never gated).
export default function FeatureLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="visitor_analytics">{children}</FeatureGate>;
}
