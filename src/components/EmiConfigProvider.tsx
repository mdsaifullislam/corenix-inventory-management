'use client';

import React, { createContext, useContext } from 'react';
import {
  cloneDefaultEmiConfig,
  publicEmiConfig,
  type EmiConfig,
} from '@/lib/emi-config-shared';

// The server root layout seeds this with the public EMI config (enabled
// banks only, cached server-side), so every client surface that mentions
// EMI — product cards, checkout, PC Builder, header — follows the admin
// settings with no per-component fetch and no flash of a wrong badge.
const EmiConfigContext = createContext<EmiConfig>(
  publicEmiConfig(cloneDefaultEmiConfig())
);

export function useEmiConfig(): EmiConfig {
  return useContext(EmiConfigContext);
}

export default function EmiConfigProvider({
  initialConfig,
  children,
}: {
  initialConfig: EmiConfig;
  children: React.ReactNode;
}) {
  return (
    <EmiConfigContext.Provider value={initialConfig}>
      {children}
    </EmiConfigContext.Provider>
  );
}
