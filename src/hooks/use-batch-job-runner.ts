"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { type Hex } from "viem";
import { useConfig } from "wagmi";
import {
  estimateFeesPerGas,
  estimateGas,
  getBalance,
  getConnection,
  getTransactionReceipt,
  simulateContract,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";

import type {
  BatchResult,
  TransactionStage,
} from "@/components/transaction-panel";
import { useBatchHistory } from "@/hooks/use-batch-history";
import {
  buildBatchTransaction,
  calculateGasReserveNative18,
  checkBatchBalance,
  verifyTransferReceipt,
} from "@/lib/batch";
import {
  createBatchJobRun,
  reduceBatchJobRun,
  selectActiveChunk,
  type BatchJobPlan,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "@/lib/batch-job";
import {
  ARC_CHAIN_ID,
  MIN_ARC_GAS_PRICE,
  MULTICALL3_FROM_ABI,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
} from "@/lib/arc";
import {
  isExplicitWalletRejection,
  toUserFacingError,
} from "@/lib/errors";

const ACTIVE_STAGES: TransactionStage[] = [
  "preparing",
  "signature",
  "pending",
  "verifying",
];

function addTwentyPercent(value: bigint) {
  return (value * 12_000n + 9_999n) / 10_000n;
}

function createId(prefix: string) {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${id}`;
}

function receiptRecord(input: {
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  verified: boolean;
}): BatchJobReceiptRecord {
  return {
    blockNumber: input.blockNumber,
    gasUsed: input.gasUsed,
    effectiveGasPrice: input.effectiveGasPrice,
    verified: input.verified,
  };
}

export function useBatchJobRunner() {
  const config = useConfig();
  const queryClient = useQueryClient();
  const history = useBatchHistory();
  const runningRef = useRef(false);
  const pauseRequestedRef = useRef(false);
  const [stage, setStage] = useState<TransactionStage>("idle");
  const [transactionHash, setTransactionHash] = useState<Hex>();
  const [transactionError, setTransactionError] = useState<string>();
  const [result, setResult] = useState<BatchResult>();
  const [activeRunId, setActiveRunId] = useState<string>();
  const [lastRunId, setLastRunId] = useState<string>();
  const [completedRun, setCompletedRun] = useState<BatchJobRun>();
  const [pauseRequested, setPauseRequested] = useState(false);

  const commitAction = useCallback((
    run: BatchJobRun,
    action: Parameters<typeof reduceBatchJobRun>[1],
  ) => {
    const next = reduceBatchJobRun(run, action);
    history.upsertRun(next);
    return next;
  }, [history]);

  const executeRun = useCallback(async (runId: string) => {
    if (runningRef.current) return;
    setLastRunId(runId);
    setCompletedRun(undefined);
    if (!history.ready || history.error) {
      setTransactionError(
        history.error ?? "Local history is not ready yet.",
      );
      setStage("error");
      return;
    }
    const storedRun = history.runsRef.current.find((run) => run.id === runId);
    if (!storedRun) {
      setTransactionError("The selected local run could not be found.");
      setStage("error");
      return;
    }
    if (!history.acquireLease(runId)) {
      setTransactionError(
        "This run is already active in another tab. Return to that tab or wait for its execution lock to expire.",
      );
      setStage("error");
      return;
    }

    runningRef.current = true;
    pauseRequestedRef.current = false;
    setPauseRequested(false);
    setActiveRunId(runId);
    setResult(undefined);
    setTransactionError(undefined);
    let run = storedRun;
    const heartbeat = window.setInterval(() => {
      history.renewLease(runId);
    }, 20_000);

    try {
      while (true) {
        const active = selectActiveChunk(run);
        if (!active) {
          setTransactionHash(undefined);
          setTransactionError(undefined);
          setCompletedRun(run);
          setStage(run.plan.chunks.length === 1 ? "success" : "idle");
          await queryClient.invalidateQueries();
          return;
        }
        if (active.status === "needs_review") {
          setTransactionHash(active.attempts.at(-1)?.hash);
          setTransactionError(
            "This finalized batch needs manual transfer-proof review. Do not resend it.",
          );
          setStage("error");
          return;
        }

        const liveConnection = getConnection(config);
        if (
          liveConnection.status !== "connected" ||
          liveConnection.address.toLowerCase() !==
            run.plan.sender.toLowerCase() ||
          liveConnection.chainId !== run.plan.chainId
        ) {
          setTransactionError(
            `Connect ${run.plan.sender} on Arc Testnet to continue this run.`,
          );
          setStage("error");
          return;
        }

        const chunkPlan = run.plan.chunks[active.index];

        if (active.status === "submitted") {
          const attempt = active.attempts.at(-1);
          if (!attempt?.hash) {
            setTransactionError(
              "The submitted checkpoint is missing its hash and cannot be resumed safely.",
            );
            setStage("error");
            return;
          }
          setTransactionHash(attempt.hash);
          setStage("pending");

          let receipt;
          try {
            receipt = await getTransactionReceipt(config, {
              chainId: ARC_CHAIN_ID,
              hash: attempt.hash,
            });
          } catch {
            setTransactionError(
              "No final receipt is available for this hash yet. It may be pending or dropped. Do not resend; check ArcScan and reconcile again.",
            );
            setStage("error");
            return;
          }

          const record = receiptRecord({
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed,
            effectiveGasPrice: receipt.effectiveGasPrice,
            verified: false,
          });
          if (receipt.status !== "success") {
            run = commitAction(run, {
              type: "mark_reverted",
              chunkIndex: active.index,
              attemptId: attempt.id,
              hash: attempt.hash,
              at: Math.max(Date.now(), run.updatedAt),
              receipt: record,
            });
            setTransactionError(
              `Batch ${active.index + 1}/${run.plan.chunks.length} reverted. Earlier batches remain settled; this batch sent no payments and can be explicitly retried.`,
            );
            setStage("error");
            return;
          }

          setStage("verifying");
          const verification = verifyTransferReceipt({
            logs: receipt.logs,
            usdcAddress: USDC_ADDRESS,
            sender: run.plan.sender,
            payments: chunkPlan.payments,
            chainId: ARC_CHAIN_ID,
            transactionTo: receipt.to ?? undefined,
            transactionSender: receipt.from,
          });
          const verifiedRecord = { ...record, verified: verification.isValid };
          run = commitAction(run, verification.isValid
            ? {
                type: "mark_verified",
                chunkIndex: active.index,
                attemptId: attempt.id,
                hash: attempt.hash,
                at: Math.max(Date.now(), run.updatedAt),
                receipt: verifiedRecord,
              }
            : {
                type: "mark_needs_review",
                chunkIndex: active.index,
                attemptId: attempt.id,
                hash: attempt.hash,
                at: Math.max(Date.now(), run.updatedAt),
                receipt: verifiedRecord,
                error: verification.message,
              });
          if (!verification.isValid) {
            setTransactionError(
              `${verification.message} Do not resend this finalized transaction.`,
            );
            setStage("error");
            return;
          }
          if (run.plan.chunks.length === 1) {
            setResult({
              hash: attempt.hash,
              blockNumber: receipt.blockNumber,
              gasCost: receipt.gasUsed * receipt.effectiveGasPrice,
              totalAmount: chunkPlan.totalAmount,
              verified: true,
              payments: chunkPlan.payments.map((payment) => ({
                recipient: payment.recipient,
                amount: payment.amount,
              })),
            });
          }
          await queryClient.invalidateQueries();
          if (pauseRequestedRef.current) {
            setStage("idle");
            setTransactionHash(undefined);
            return;
          }
          continue;
        }

        if (
          active.status !== "pending" &&
          active.status !== "failed" &&
          active.status !== "reverted"
        ) {
          setTransactionError("This batch checkpoint cannot be retried safely.");
          setStage("error");
          return;
        }
        if (pauseRequestedRef.current) {
          setStage("idle");
          setTransactionHash(undefined);
          return;
        }
        if (!history.renewLease(runId)) {
          setTransactionError(
            "The local execution lock was lost. No next batch was started.",
          );
          setStage("error");
          return;
        }

        const attemptId = createId(`attempt-${active.index + 1}`);
        run = commitAction(run, {
          type: "start_attempt",
          chunkIndex: active.index,
          attemptId,
          at: Math.max(Date.now(), run.updatedAt),
        });
        setTransactionHash(undefined);
        setStage("preparing");
        let submittedHash: Hex | undefined;
        let walletRequestStarted = false;

        try {
          const transaction = buildBatchTransaction({
            payments: chunkPlan.payments,
            usdcAddress: USDC_ADDRESS,
            multicallAddress: MULTICALL3_FROM_ADDRESS,
            chainId: ARC_CHAIN_ID,
          });
          const [simulation, gasLimit, feeEstimate, nativeBalance] =
            await Promise.all([
              simulateContract(config, {
                account: run.plan.sender,
                address: MULTICALL3_FROM_ADDRESS,
                abi: MULTICALL3_FROM_ABI,
                functionName: "aggregate3",
                args: [transaction.calls],
                chainId: ARC_CHAIN_ID,
              }),
              estimateGas(config, {
                account: run.plan.sender,
                chainId: ARC_CHAIN_ID,
                to: transaction.to,
                data: transaction.data,
              }),
              estimateFeesPerGas(config, {
                chainId: ARC_CHAIN_ID,
                type: "eip1559",
              }),
              getBalance(config, {
                address: run.plan.sender,
                chainId: ARC_CHAIN_ID,
              }),
            ]);

          if (!simulation.result.every((item) => item.success)) {
            throw new Error("execution reverted: one or more transfers failed");
          }
          const maxFeePerGas =
            feeEstimate.maxFeePerGas > MIN_ARC_GAS_PRICE
              ? feeEstimate.maxFeePerGas
              : MIN_ARC_GAS_PRICE;
          const gasReserve = calculateGasReserveNative18(
            gasLimit,
            maxFeePerGas,
          );
          const funding = checkBatchBalance({
            nativeBalance18: nativeBalance.value,
            paymentTotal6: chunkPlan.totalAmount,
            gasReserve18: gasReserve,
          });
          if (!funding.isSufficient) {
            throw new Error("insufficient funds for payment and gas");
          }

          const currentConnection = getConnection(config);
          if (
            currentConnection.status !== "connected" ||
            currentConnection.address.toLowerCase() !==
              run.plan.sender.toLowerCase() ||
            currentConnection.chainId !== ARC_CHAIN_ID
          ) {
            throw new Error(
              "The wallet account or network changed during preparation.",
            );
          }

          setStage("signature");
          walletRequestStarted = true;
          submittedHash = await writeContract(config, {
            account: run.plan.sender,
            address: MULTICALL3_FROM_ADDRESS,
            abi: MULTICALL3_FROM_ABI,
            functionName: "aggregate3",
            args: [transaction.calls],
            chainId: ARC_CHAIN_ID,
            gas: addTwentyPercent(gasLimit),
            maxFeePerGas,
            maxPriorityFeePerGas: feeEstimate.maxPriorityFeePerGas,
          });

          run = commitAction(run, {
            type: "submit_transaction",
            chunkIndex: active.index,
            attemptId,
            hash: submittedHash,
            at: Math.max(Date.now(), run.updatedAt),
          });
          setTransactionHash(submittedHash);
          setStage("pending");

          const receipt = await waitForTransactionReceipt(config, {
            chainId: ARC_CHAIN_ID,
            hash: submittedHash,
            confirmations: 1,
            timeout: 120_000,
          });
          const baseRecord = receiptRecord({
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed,
            effectiveGasPrice: receipt.effectiveGasPrice,
            verified: false,
          });

          if (receipt.status !== "success") {
            run = commitAction(run, {
              type: "mark_reverted",
              chunkIndex: active.index,
              attemptId,
              hash: submittedHash,
              at: Math.max(Date.now(), run.updatedAt),
              receipt: baseRecord,
            });
            setTransactionError(
              `Batch ${active.index + 1}/${run.plan.chunks.length} reverted onchain. Earlier settled batches remain final; rows ${chunkPlan.rowStart}–${chunkPlan.rowEnd} were not sent.`,
            );
            setStage("error");
            return;
          }

          setStage("verifying");
          const verification = verifyTransferReceipt({
            logs: receipt.logs,
            usdcAddress: USDC_ADDRESS,
            sender: run.plan.sender,
            payments: chunkPlan.payments,
            chainId: ARC_CHAIN_ID,
            transactionTo: receipt.to ?? undefined,
            transactionSender: receipt.from,
          });
          const finalRecord = {
            ...baseRecord,
            verified: verification.isValid,
          };
          run = commitAction(run, verification.isValid
            ? {
                type: "mark_verified",
                chunkIndex: active.index,
                attemptId,
                hash: submittedHash,
                at: Math.max(Date.now(), run.updatedAt),
                receipt: finalRecord,
              }
            : {
                type: "mark_needs_review",
                chunkIndex: active.index,
                attemptId,
                hash: submittedHash,
                at: Math.max(Date.now(), run.updatedAt),
                receipt: finalRecord,
                error: verification.message,
              });

          if (!verification.isValid) {
            setTransactionError(
              `${verification.message} The receipt is final; do not resend this batch.`,
            );
            setStage("error");
            return;
          }

          if (run.plan.chunks.length === 1) {
            setResult({
              hash: submittedHash,
              blockNumber: receipt.blockNumber,
              gasCost: receipt.gasUsed * receipt.effectiveGasPrice,
              totalAmount: chunkPlan.totalAmount,
              verified: true,
              payments: chunkPlan.payments.map((payment) => ({
                recipient: payment.recipient,
                amount: payment.amount,
              })),
            });
          }
          await queryClient.invalidateQueries();
        } catch (batchError) {
          const explicitlyRejected = isExplicitWalletRejection(batchError);
          if (!submittedHash && (!walletRequestStarted || explicitlyRejected)) {
            run = commitAction(run, {
              type: "fail_attempt",
              chunkIndex: active.index,
              attemptId,
              at: Math.max(Date.now(), run.updatedAt),
              error: toUserFacingError(batchError),
            });
          }
          setTransactionError(!submittedHash && walletRequestStarted && !explicitlyRejected
            ? "The wallet or RPC did not return a transaction hash, so broadcast status is unknown. Do not retry this batch. Review the sender's wallet activity and ArcScan before taking any action."
            : toUserFacingError(batchError, {
                transactionSubmitted: Boolean(submittedHash),
              }));
          if (submittedHash) setTransactionHash(submittedHash);
          setStage("error");
          return;
        }

        if (pauseRequestedRef.current) {
          setStage("idle");
          setTransactionHash(undefined);
          return;
        }
      }
    } catch {
      setTransactionError(
        "The local checkpoint could not be saved. No next batch was started. Review the stored run before continuing.",
      );
      setStage("error");
    } finally {
      window.clearInterval(heartbeat);
      history.releaseLease(runId);
      runningRef.current = false;
      setActiveRunId(undefined);
      pauseRequestedRef.current = false;
      setPauseRequested(false);
    }
  }, [commitAction, config, history, queryClient]);

  const startRun = useCallback((plan: BatchJobPlan) => {
    if (runningRef.current) return;
    const run = createBatchJobRun(plan);
    history.upsertRun(run);
    void executeRun(run.id);
  }, [executeRun, history]);

  const resumeRun = useCallback((runId: string) => {
    void executeRun(runId);
  }, [executeRun]);

  const requestPause = useCallback(() => {
    if (!runningRef.current) return;
    pauseRequestedRef.current = true;
    setPauseRequested(true);
  }, []);

  const resetStatus = useCallback(() => {
    if (runningRef.current) return;
    setStage("idle");
    setTransactionHash(undefined);
    setTransactionError(undefined);
    setResult(undefined);
    setLastRunId(undefined);
    setCompletedRun(undefined);
  }, []);

  return {
    ...history,
    stage,
    transactionHash,
    transactionError,
    result,
    activeRunId,
    lastRunId,
    completedRun,
    pauseRequested,
    isBusy: ACTIVE_STAGES.includes(stage) || Boolean(activeRunId),
    startRun,
    resumeRun,
    requestPause,
    resetStatus,
  };
}
