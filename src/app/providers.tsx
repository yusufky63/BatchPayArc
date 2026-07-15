"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { fallback } from "viem";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";

import { ARC_CHAIN_ID, ARC_RPC_URLS, arcTestnet } from "@/lib/arc";

export const wagmiConfig = createConfig({
  chains: [arcTestnet],
  connectors: [injected({ shimDisconnect: true })],
  transports: {
    [ARC_CHAIN_ID]: fallback(
      ARC_RPC_URLS.map((url) =>
        http(url, {
          batch: true,
          retryCount: 0,
          timeout: 12_000,
        }),
      ),
      {
        retryCount: 1,
        retryDelay: 200,
      },
    ),
  },
  multiInjectedProviderDiscovery: true,
  ssr: true,
});

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
            staleTime: 8_000,
          },
        },
      }),
  );

  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
