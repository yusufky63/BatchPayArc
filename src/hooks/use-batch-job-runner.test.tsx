import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, type Hex } from "viem";

import {
  createBatchJobPlan,
  createBatchJobRun,
  reduceBatchJobRun,
  selectActiveChunk,
  selectRetryableChunk,
  type BatchJobPlan,
  type BatchJobRun,
} from "@/lib/batch-job";
import {
  ARC_CHAIN_ID,
  MULTICALL3_FROM_ADDRESS,
} from "@/lib/arc";

const mocks = vi.hoisted(() => ({
  useConfig: vi.fn(),
  useQueryClient: vi.fn(),
  useBatchHistory: vi.fn(),
  invalidateQueries: vi.fn(),
  estimateFeesPerGas: vi.fn(),
  estimateGas: vi.fn(),
  getBalance: vi.fn(),
  getConnection: vi.fn(),
  getTransactionReceipt: vi.fn(),
  simulateContract: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  writeContract: vi.fn(),
  verifyTransferReceipt: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: mocks.useQueryClient,
}));

vi.mock("wagmi", () => ({
  useConfig: mocks.useConfig,
}));

vi.mock("wagmi/actions", () => ({
  estimateFeesPerGas: mocks.estimateFeesPerGas,
  estimateGas: mocks.estimateGas,
  getBalance: mocks.getBalance,
  getConnection: mocks.getConnection,
  getTransactionReceipt: mocks.getTransactionReceipt,
  simulateContract: mocks.simulateContract,
  waitForTransactionReceipt: mocks.waitForTransactionReceipt,
  writeContract: mocks.writeContract,
}));

vi.mock("@/hooks/use-batch-history", () => ({
  useBatchHistory: mocks.useBatchHistory,
}));

vi.mock("@/lib/batch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/batch")>();
  return {
    ...actual,
    verifyTransferReceipt: mocks.verifyTransferReceipt,
  };
});

import { useBatchJobRunner } from "./use-batch-job-runner";

const SENDER = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const HASH_A = `0x${"a".repeat(64)}` as Hex;
const HASH_B = `0x${"b".repeat(64)}` as Hex;

type MockHistory = {
  runs: BatchJobRun[];
  runsRef: { current: BatchJobRun[] };
  ready: boolean;
  error: string | undefined;
  upsertRun: ReturnType<typeof vi.fn>;
  removeRun: ReturnType<typeof vi.fn>;
  clearSettledHistory: ReturnType<typeof vi.fn>;
  exportHistory: ReturnType<typeof vi.fn>;
  acquireLease: ReturnType<typeof vi.fn>;
  renewLease: ReturnType<typeof vi.fn>;
  releaseLease: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
};

function recipientAt(index: number) {
  return getAddress(`0x${BigInt(index + 1).toString(16).padStart(40, "0")}`);
}

function makePlan(id: string, count: number): BatchJobPlan {
  return createBatchJobPlan({
    id,
    createdAt: 1_000,
    sender: SENDER,
    payments: Array.from({ length: count }, (_, rowIndex) => ({
      rowIndex,
      recipient: recipientAt(rowIndex),
      amount: 1_000_000n,
    })),
  });
}

function makeHistory(initialRuns: BatchJobRun[] = []): MockHistory {
  const runsRef = { current: [...initialRuns] };
  const history: MockHistory = {
    runs: runsRef.current,
    runsRef,
    ready: true,
    error: undefined,
    upsertRun: vi.fn((run: BatchJobRun) => {
      const index = runsRef.current.findIndex((candidate) => candidate.id === run.id);
      runsRef.current = index < 0
        ? [run, ...runsRef.current]
        : runsRef.current.map((candidate) => candidate.id === run.id ? run : candidate);
      history.runs = runsRef.current;
      return runsRef.current;
    }),
    removeRun: vi.fn(),
    clearSettledHistory: vi.fn(),
    exportHistory: vi.fn(() => "{}"),
    acquireLease: vi.fn(() => true),
    renewLease: vi.fn(() => true),
    releaseLease: vi.fn(),
    refresh: vi.fn(),
  };
  return history;
}

function storedRun(history: MockHistory, id: string) {
  const run = history.runsRef.current.find((candidate) => candidate.id === id);
  if (!run) throw new Error(`Missing stored run ${id}`);
  return run;
}

function successReceipt(hash: Hex) {
  return {
    blockNumber: 123n,
    gasUsed: 500_000n,
    effectiveGasPrice: 20_000_000_000n,
    status: "success" as const,
    transactionHash: hash,
    logs: [],
    to: MULTICALL3_FROM_ADDRESS,
    from: SENDER,
  };
}

function submittedRun(plan: BatchJobPlan) {
  const started = reduceBatchJobRun(createBatchJobRun(plan), {
    type: "start_attempt",
    chunkIndex: 0,
    attemptId: "attempt-existing",
    at: plan.createdAt + 1,
  });
  return reduceBatchJobRun(started, {
    type: "submit_transaction",
    chunkIndex: 0,
    attemptId: "attempt-existing",
    hash: HASH_A,
    at: plan.createdAt + 2,
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function useHistory(history: MockHistory) {
  mocks.useBatchHistory.mockReturnValue(history);
}

describe("useBatchJobRunner safety orchestration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.useConfig.mockReturnValue({ test: true });
    mocks.useQueryClient.mockReturnValue({
      invalidateQueries: mocks.invalidateQueries,
    });
    mocks.invalidateQueries.mockResolvedValue(undefined);
    mocks.getConnection.mockReturnValue({
      status: "connected",
      address: SENDER,
      chainId: ARC_CHAIN_ID,
    });
    mocks.simulateContract.mockResolvedValue({
      result: [{ success: true, returnData: "0x" }],
    });
    mocks.estimateGas.mockResolvedValue(1_000_000n);
    mocks.estimateFeesPerGas.mockResolvedValue({
      maxFeePerGas: 20_000_000_000n,
      maxPriorityFeePerGas: 1n,
    });
    mocks.getBalance.mockResolvedValue({ value: 10n ** 30n });
    mocks.writeContract.mockResolvedValue(HASH_A);
    mocks.waitForTransactionReceipt.mockResolvedValue(successReceipt(HASH_A));
    mocks.getTransactionReceipt.mockResolvedValue(successReceipt(HASH_A));
    mocks.verifyTransferReceipt.mockReturnValue({
      isValid: true,
      reason: "verified",
      message: "All USDC transfers were verified.",
      expectedCount: 0,
      actualCount: 0,
      missing: [],
      unexpected: [],
    });
  });

  it("keeps an immutable completion snapshot for a finished multi-chunk run", async () => {
    const plan = makePlan("run-complete", 101);
    const history = makeHistory();
    useHistory(history);
    mocks.writeContract
      .mockResolvedValueOnce(HASH_A)
      .mockResolvedValueOnce(HASH_B);
    mocks.waitForTransactionReceipt
      .mockResolvedValueOnce(successReceipt(HASH_A))
      .mockResolvedValueOnce(successReceipt(HASH_B));

    const { result } = renderHook(() => useBatchJobRunner());
    act(() => result.current.startRun(plan));

    await waitFor(() => {
      expect(result.current.completedRun?.id).toBe(plan.id);
      expect(result.current.activeRunId).toBeUndefined();
    });

    const completed = storedRun(history, plan.id);
    expect(result.current.stage).toBe("idle");
    expect(result.current.lastRunId).toBe(plan.id);
    expect(result.current.completedRun).toBe(completed);
    expect(result.current.completedRun?.plan.digest).toBe(plan.digest);
    expect(result.current.completedRun?.chunks.map((chunk) => chunk.status))
      .toEqual(["verified", "verified"]);
    expect(selectActiveChunk(completed)).toBeUndefined();
    expect(Object.isFrozen(result.current.completedRun)).toBe(true);
    expect(mocks.writeContract).toHaveBeenCalledTimes(2);
  });

  it("records an explicit wallet rejection as failed and retryable under the exact run id", async () => {
    const plan = makePlan("run-rejected", 2);
    const history = makeHistory();
    useHistory(history);
    mocks.writeContract.mockRejectedValue({
      cause: { code: 4001, shortMessage: "User rejected" },
    });

    const { result } = renderHook(() => useBatchJobRunner());
    act(() => result.current.startRun(plan));

    await waitFor(() => {
      expect(result.current.stage).toBe("error");
      expect(result.current.activeRunId).toBeUndefined();
    });

    const failed = storedRun(history, plan.id);
    expect(result.current.lastRunId).toBe(plan.id);
    expect(result.current.completedRun).toBeUndefined();
    expect(result.current.transactionError).toMatch(/rejected in your wallet/i);
    expect(selectRetryableChunk(failed)?.status).toBe("failed");
    expect(failed.chunks[0].attempts.at(-1)).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/rejected in your wallet/i),
    });
    expect(history.upsertRun.mock.calls.every(([run]) => run.id === plan.id))
      .toBe(true);
  });

  it("leaves an ambiguous no-hash wallet/RPC failure submitting and non-retryable", async () => {
    const plan = makePlan("run-ambiguous", 2);
    const history = makeHistory();
    useHistory(history);
    mocks.writeContract.mockRejectedValue(new Error("provider timeout"));

    const { result } = renderHook(() => useBatchJobRunner());
    act(() => result.current.startRun(plan));

    await waitFor(() => {
      expect(result.current.stage).toBe("error");
      expect(result.current.activeRunId).toBeUndefined();
    });

    const ambiguous = storedRun(history, plan.id);
    expect(result.current.lastRunId).toBe(plan.id);
    expect(result.current.transactionHash).toBeUndefined();
    expect(result.current.transactionError).toMatch(/broadcast status is unknown/i);
    expect(selectActiveChunk(ambiguous)?.status).toBe("submitting");
    expect(selectRetryableChunk(ambiguous)).toBeUndefined();
    expect(mocks.waitForTransactionReceipt).not.toHaveBeenCalled();
  });

  it("reconciles a submitted hash without ever resending when its receipt is unavailable", async () => {
    const plan = makePlan("run-reconcile", 2);
    const submitted = submittedRun(plan);
    const history = makeHistory([submitted]);
    useHistory(history);
    mocks.getTransactionReceipt.mockRejectedValue(new Error("receipt not found"));

    const { result } = renderHook(() => useBatchJobRunner());
    act(() => result.current.resumeRun(plan.id));

    await waitFor(() => {
      expect(result.current.stage).toBe("error");
      expect(result.current.activeRunId).toBeUndefined();
    });

    expect(result.current.lastRunId).toBe(plan.id);
    expect(result.current.transactionHash).toBe(HASH_A);
    expect(result.current.transactionError).toMatch(/do not resend/i);
    expect(storedRun(history, plan.id)).toBe(submitted);
    expect(selectActiveChunk(storedRun(history, plan.id))?.status)
      .toBe("submitted");
    expect(mocks.getTransactionReceipt).toHaveBeenCalledOnce();
    expect(mocks.writeContract).not.toHaveBeenCalled();
    expect(mocks.simulateContract).not.toHaveBeenCalled();
    expect(history.upsertRun).not.toHaveBeenCalled();
  });

  it("does not start the next chunk until the current receipt is verified", async () => {
    const plan = makePlan("run-gated", 101);
    const history = makeHistory();
    const firstReceipt = deferred<ReturnType<typeof successReceipt>>();
    useHistory(history);
    mocks.writeContract
      .mockResolvedValueOnce(HASH_A)
      .mockResolvedValueOnce(HASH_B);
    mocks.waitForTransactionReceipt
      .mockImplementationOnce(() => firstReceipt.promise)
      .mockResolvedValueOnce(successReceipt(HASH_B));

    const { result } = renderHook(() => useBatchJobRunner());
    act(() => result.current.startRun(plan));

    await waitFor(() => {
      expect(selectActiveChunk(storedRun(history, plan.id))?.status)
        .toBe("submitted");
    });
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
    expect(mocks.verifyTransferReceipt).not.toHaveBeenCalled();
    expect(storedRun(history, plan.id).chunks[1].status).toBe("pending");

    await act(async () => {
      firstReceipt.resolve(successReceipt(HASH_A));
      await firstReceipt.promise;
    });

    await waitFor(() => expect(mocks.writeContract).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.completedRun?.id).toBe(plan.id));
    expect(storedRun(history, plan.id).chunks.map((chunk) => chunk.status))
      .toEqual(["verified", "verified"]);
  });
});
