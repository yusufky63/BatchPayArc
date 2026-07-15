"use client";

import { useEffect, useRef, useState } from "react";
import { encodeFunctionData, type Address } from "viem";
import { useConfig } from "wagmi";
import {
  estimateGas,
  estimateFeesPerGas,
  getBalance,
  getBytecode,
  simulateContract,
} from "wagmi/actions";

import {
  calculateGasReserveNative18,
  checkBatchBalance,
  type TransferCall,
} from "@/lib/batch";
import {
  ARC_CHAIN_ID,
  MIN_ARC_GAS_PRICE,
  MULTICALL3_FROM_ABI,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
} from "@/lib/arc";
import { toUserFacingError } from "@/lib/errors";

export type BatchPreview = {
  status: "idle" | "loading" | "ready" | "error";
  gasLimit?: bigint;
  gasPrice?: bigint;
  gasReserve?: bigint;
  nativeBalance?: bigint;
  requiredNative?: bigint;
  remainingNative?: bigint;
  isSufficient?: boolean;
  error?: string;
};

const INITIAL_PREVIEW: BatchPreview = { status: "idle" };

export function useBatchPreview({
  account,
  calls,
  totalAmount,
  enabled,
}: {
  account?: Address;
  calls: readonly TransferCall[];
  totalAmount: bigint;
  enabled: boolean;
}): BatchPreview {
  const config = useConfig();
  const requestKey = enabled
    ? [account, totalAmount.toString(), ...calls.map((call) => call.callData)].join(
        ":",
      )
    : "";
  const [previewState, setPreviewState] = useState<{
    key: string;
    value: BatchPreview;
  }>({ key: "", value: INITIAL_PREVIEW });
  const runId = useRef(0);

  useEffect(() => {
    const currentRun = ++runId.current;

    if (!enabled || !account || calls.length === 0) {
      return;
    }

    const timer = window.setTimeout(async () => {
      setPreviewState({ key: requestKey, value: { status: "loading" } });
      try {
        const data = encodeFunctionData({
          abi: MULTICALL3_FROM_ABI,
          functionName: "aggregate3",
          args: [calls],
        });

        const [
          multicallBytecode,
          usdcBytecode,
          simulation,
          gasLimit,
          feeEstimate,
          balance,
        ] =
          await Promise.all([
            getBytecode(config, {
              address: MULTICALL3_FROM_ADDRESS,
              chainId: ARC_CHAIN_ID,
            }),
            getBytecode(config, {
              address: USDC_ADDRESS,
              chainId: ARC_CHAIN_ID,
            }),
            simulateContract(config, {
              account,
              address: MULTICALL3_FROM_ADDRESS,
              abi: MULTICALL3_FROM_ABI,
              functionName: "aggregate3",
              args: [calls],
              chainId: ARC_CHAIN_ID,
            }),
            estimateGas(config, {
              account,
              chainId: ARC_CHAIN_ID,
              to: MULTICALL3_FROM_ADDRESS,
              data,
            }),
            estimateFeesPerGas(config, {
              chainId: ARC_CHAIN_ID,
              type: "eip1559",
            }),
            getBalance(config, { address: account, chainId: ARC_CHAIN_ID }),
          ]);

        if (!multicallBytecode || multicallBytecode === "0x") {
          throw new Error("Arc contract bytecode missing: Multicall3From");
        }

        if (!usdcBytecode || usdcBytecode === "0x") {
          throw new Error("Arc contract bytecode missing: USDC");
        }

        if (!simulation.result.every((item) => item.success)) {
          throw new Error("execution reverted: one or more transfers failed");
        }

        const gasPrice =
          feeEstimate.maxFeePerGas > MIN_ARC_GAS_PRICE
            ? feeEstimate.maxFeePerGas
            : MIN_ARC_GAS_PRICE;
        const gasReserve = calculateGasReserveNative18(gasLimit, gasPrice);
        const funding = checkBatchBalance({
          nativeBalance18: balance.value,
          paymentTotal6: totalAmount,
          gasReserve18: gasReserve,
        });

        if (runId.current !== currentRun) return;
        setPreviewState({
          key: requestKey,
          value: {
            status: "ready",
            gasLimit,
            gasPrice,
            gasReserve,
            nativeBalance: balance.value,
            requiredNative: funding.requiredNative18,
            remainingNative: funding.remainingNative18,
            isSufficient: funding.isSufficient,
            error: funding.isSufficient
              ? undefined
              : "Your Arc balance is not enough to cover both the payments and gas.",
          },
        });
      } catch (error) {
        if (runId.current !== currentRun) return;
        setPreviewState({
          key: requestKey,
          value: { status: "error", error: toUserFacingError(error) },
        });
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [account, calls, config, enabled, requestKey, totalAmount]);

  if (!enabled) return INITIAL_PREVIEW;
  if (previewState.key !== requestKey) return { status: "loading" };
  return previewState.value;
}
