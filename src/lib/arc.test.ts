import { describe, expect, it } from "vitest";

import {
  ARC_CHAIN_ID,
  ARC_RPC_URL,
  ARC_RPC_URLS,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
  arcTestnet,
} from "./arc";

describe("Arc Testnet configuration", () => {
  it("uses the canonical chain and contract constants", () => {
    expect(ARC_CHAIN_ID).toBe(5_042_002);
    expect(ARC_CHAIN_ID.toString(16)).toBe("4cef52");
    expect(USDC_ADDRESS).toBe(
      "0x3600000000000000000000000000000000000000",
    );
    expect(MULTICALL3_FROM_ADDRESS).toBe(
      "0x522fAf9A91c41c443c66765030741e4AaCe147D0",
    );
  });

  it("provides unique official fallback RPC endpoints to the chain", () => {
    expect(ARC_RPC_URLS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(ARC_RPC_URLS).size).toBe(ARC_RPC_URLS.length);
    expect(ARC_RPC_URL).toBe(ARC_RPC_URLS[0]);
    expect(arcTestnet.rpcUrls.default.http).toEqual(ARC_RPC_URLS);
    expect(ARC_RPC_URLS).toContain(
      "https://rpc.blockdaemon.testnet.arc.network",
    );
    expect(ARC_RPC_URLS).toContain(
      "https://rpc.drpc.testnet.arc.network",
    );
  });
});
