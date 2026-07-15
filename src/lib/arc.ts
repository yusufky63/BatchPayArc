import { parseGwei, type Address } from "viem";
import { arcTestnet as viemArcTestnet } from "viem/chains";

const OFFICIAL_ARC_RPC_URLS = [
  "https://rpc.blockdaemon.testnet.arc.network",
  "https://rpc.drpc.testnet.arc.network",
  "https://rpc.testnet.arc.network",
  "https://rpc.quicknode.testnet.arc.network",
] as const;

const configuredRpcUrl = process.env.NEXT_PUBLIC_ARC_RPC_URL?.trim();

/**
 * Public, official Arc Testnet endpoints ordered for resilient browser reads.
 * A user-supplied endpoint remains the first choice, while the official
 * endpoints provide failover when a public node is rate limited.
 */
export const ARC_RPC_URLS = Array.from(
  new Set(
    [configuredRpcUrl, ...OFFICIAL_ARC_RPC_URLS].filter(
      (url): url is string => Boolean(url),
    ),
  ),
) as [string, ...string[]];

export const ARC_RPC_URL = ARC_RPC_URLS[0];

export const arcTestnet = {
  ...viemArcTestnet,
  rpcUrls: {
    ...viemArcTestnet.rpcUrls,
    default: {
      ...viemArcTestnet.rpcUrls.default,
      http: ARC_RPC_URLS,
    },
  },
} as const;

export const ARC_CHAIN_ID = arcTestnet.id;
export const ARC_EXPLORER_URL = arcTestnet.blockExplorers.default.url;

export const USDC_ADDRESS =
  "0x3600000000000000000000000000000000000000" as Address;
export const MULTICALL3_FROM_ADDRESS =
  "0x522fAf9A91c41c443c66765030741e4AaCe147D0" as Address;

export const USDC_DECIMALS = 6;
export const NATIVE_USDC_DECIMALS = 18;
export const ERC20_TO_NATIVE_SCALE = 10n ** 12n;
export const MIN_ARC_GAS_PRICE = parseGwei("20");
export const GAS_RESERVE_BPS = 12_000n;
export const BPS_DENOMINATOR = 10_000n;

export const MULTICALL3_FROM_ABI = [
  {
    type: "function",
    name: "aggregate3",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "calls",
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "allowFailure", type: "bool" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    outputs: [
      {
        name: "returnData",
        type: "tuple[]",
        components: [
          { name: "success", type: "bool" },
          { name: "returnData", type: "bytes" },
        ],
      },
    ],
  },
] as const;

export function getTransactionUrl(hash: string) {
  return `${ARC_EXPLORER_URL}/tx/${hash}`;
}
