import { beforeEach, describe, expect, it } from "vitest";
import { getAddress, type Address, type Hex } from "viem";

import { MAX_UINT256 } from "./batch";
import {
  createBatchJobPlan,
  createBatchJobRun,
  reduceBatchJobRun,
  type BatchJobPlan,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "./batch-job";
import {
  BATCH_HISTORY_SCHEMA_VERSION,
  BATCH_HISTORY_STORAGE_KEY,
  MAX_HISTORY_CHARACTERS,
  MAX_HISTORY_RUNS,
  BatchHistoryError,
  acquireBatchRunLease,
  clearBatchHistory,
  loadBatchHistory,
  parseBatchHistory,
  releaseBatchRunLease,
  renewBatchRunLease,
  saveBatchHistory,
  serializeBatchHistory,
} from "./batch-history";

const SENDER = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");

interface MutableStoredAttempt extends Record<string, unknown> {
  status: string;
  startedAt: number;
  updatedAt: number;
  hash?: string;
  error?: string;
  receipt?: Record<string, unknown>;
}

interface MutableStoredChunk extends Record<string, unknown> {
  status: string;
  attempts: MutableStoredAttempt[];
}

interface MutableStoredRun extends Record<string, unknown> {
  plan: Record<string, unknown>;
  chunks: MutableStoredChunk[];
}

interface MutableEnvelope {
  schemaVersion: number;
  runs: MutableStoredRun[];
}

function recipientAt(index: number): Address {
  return getAddress(`0x${BigInt(index + 1).toString(16).padStart(40, "0")}`);
}

function hashAt(index: number): Hex {
  return `0x${BigInt(index + 1).toString(16).padStart(64, "0")}` as Hex;
}

function makePlan(
  id = "job-1",
  createdAt = 1_000,
  count = 2,
  amounts?: readonly bigint[],
): BatchJobPlan {
  return createBatchJobPlan({
    id,
    createdAt,
    sender: SENDER,
    payments: Array.from({ length: count }, (_, rowIndex) => ({
      rowIndex,
      recipient: recipientAt(rowIndex),
      amount: amounts?.[rowIndex] ?? BigInt(rowIndex + 1) * 1_000_001n,
    })),
  });
}

function completeRun(
  plan: BatchJobPlan,
  receiptOverrides: Partial<BatchJobReceiptRecord> = {},
): BatchJobRun {
  let run = createBatchJobRun(plan);
  let at = plan.createdAt;

  for (const chunk of plan.chunks) {
    const attemptId = `attempt-${chunk.index + 1}`;
    const hash = hashAt(chunk.index);
    run = reduceBatchJobRun(run, {
      type: "start_attempt",
      chunkIndex: chunk.index,
      attemptId,
      at: ++at,
    });
    run = reduceBatchJobRun(run, {
      type: "submit_transaction",
      chunkIndex: chunk.index,
      attemptId,
      hash,
      at: ++at,
    });
    run = reduceBatchJobRun(run, {
      type: "mark_verified",
      chunkIndex: chunk.index,
      attemptId,
      hash,
      at: ++at,
      receipt: {
        blockNumber: 123n,
        gasUsed: 500_000n,
        effectiveGasPrice: 20_000_000_000n,
        verified: true,
        ...receiptOverrides,
      },
    });
  }

  return run;
}

function failRun(plan: BatchJobPlan): BatchJobRun {
  let run = createBatchJobRun(plan);
  run = reduceBatchJobRun(run, {
    type: "start_attempt",
    chunkIndex: 0,
    attemptId: "attempt-1",
    at: plan.createdAt + 1,
  });
  return reduceBatchJobRun(run, {
    type: "fail_attempt",
    chunkIndex: 0,
    attemptId: "attempt-1",
    at: plan.createdAt + 2,
    error: "Wallet rejected the signature",
  });
}

function mutateStoredRun(
  run: BatchJobRun,
  mutate: (stored: MutableStoredRun) => void,
) {
  const envelope = JSON.parse(serializeBatchHistory([run])) as MutableEnvelope;
  mutate(envelope.runs[0]);
  return JSON.stringify(envelope);
}

function expectHistoryError(
  action: () => unknown,
  reason: BatchHistoryError["reason"],
) {
  try {
    action();
    throw new Error("Expected BatchHistoryError");
  } catch (error) {
    expect(error).toBeInstanceOf(BatchHistoryError);
    expect((error as BatchHistoryError).reason).toBe(reason);
  }
}

beforeEach(() => {
  localStorage.clear();
});

describe("batch history serialization", () => {
  it("round-trips canonical decimal BigInts without precision loss", () => {
    const plan = makePlan(
      "bigint-job",
      9_000,
      2,
      [MAX_UINT256 - 1n, 1n],
    );
    const run = completeRun(plan, {
      blockNumber: MAX_UINT256,
      gasUsed: MAX_UINT256 - 2n,
      effectiveGasPrice: MAX_UINT256 - 3n,
    });

    const serialized = serializeBatchHistory([run]);
    const stored = JSON.parse(serialized) as MutableEnvelope;
    const storedPayments = stored.runs[0].plan.payments as Record<
      string,
      unknown
    >[];
    expect(typeof storedPayments[0].amount).toBe("string");
    const [restored] = parseBatchHistory(serialized);

    expect(restored.plan.totalAmount).toBe(MAX_UINT256);
    expect(restored.plan.payments.map(({ amount }) => amount)).toEqual([
      MAX_UINT256 - 1n,
      1n,
    ]);
    expect(restored.chunks[0].attempts[0].receipt).toEqual({
      blockNumber: MAX_UINT256,
      gasUsed: MAX_UINT256 - 2n,
      effectiveGasPrice: MAX_UINT256 - 3n,
      verified: true,
    });
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored.plan.payments)).toBe(true);
    expect(Object.isFrozen(restored.chunks)).toBe(true);
  });

  it("round-trips an aggregate payment total larger than uint256", () => {
    const run = createBatchJobRun(
      makePlan(
        "aggregate-bigint-job",
        9_500,
        2,
        [MAX_UINT256, MAX_UINT256],
      ),
    );

    const [restored] = parseBatchHistory(serializeBatchHistory([run]));

    expect(restored.plan.totalAmount).toBe(MAX_UINT256 * 2n);
    expect(restored.plan.payments.map(({ amount }) => amount)).toEqual([
      MAX_UINT256,
      MAX_UINT256,
    ]);
  });

  it(
    "saves and restores a representative 20,000-recipient run",
    () => {
      const run = createBatchJobRun(makePlan("large-job", 10_000, 20_000));
      const serialized = serializeBatchHistory([run]);

      expect(serialized.length).toBeLessThan(MAX_HISTORY_CHARACTERS);
      expect(saveBatchHistory(localStorage, [run])).toEqual([run]);

      const [restored] = loadBatchHistory(localStorage);
      expect(restored.plan.payments).toHaveLength(20_000);
      expect(restored.plan.chunks).toHaveLength(200);
      expect(restored.plan.payments.at(-1)?.rowIndex).toBe(19_999);
    },
    15_000,
  );

  it("saves, loads, and clears a history envelope through localStorage", () => {
    const run = createBatchJobRun(makePlan());

    expect(saveBatchHistory(localStorage, [run])).toEqual([run]);
    expect(localStorage.getItem(BATCH_HISTORY_STORAGE_KEY)).not.toBeNull();
    expect(loadBatchHistory(localStorage)).toEqual([run]);

    clearBatchHistory(localStorage);
    expect(loadBatchHistory(localStorage)).toEqual([]);
  });

  it("rejects malformed JSON and oversized serialized input", () => {
    expectHistoryError(() => parseBatchHistory("{not-json"), "corrupt");
    expectHistoryError(
      () => parseBatchHistory(" ".repeat(MAX_HISTORY_CHARACTERS + 1)),
      "quota",
    );
  });

  it("rejects a future envelope schema version", () => {
    expectHistoryError(
      () =>
        parseBatchHistory(
          JSON.stringify({
            schemaVersion: BATCH_HISTORY_SCHEMA_VERSION + 1,
            runs: [],
          }),
        ),
      "unsupported_version",
    );
  });

  it("rejects tampered payment data and a mismatched plan digest", () => {
    const run = createBatchJobRun(makePlan());
    const tamperedAmount = mutateStoredRun(run, (stored) => {
      const payments = stored.plan.payments as Record<string, unknown>[];
      payments[0].amount = "999";
    });
    const tamperedDigest = mutateStoredRun(run, (stored) => {
      stored.plan.digest = hashAt(99);
    });

    expectHistoryError(() => parseBatchHistory(tamperedAmount), "corrupt");
    expectHistoryError(() => parseBatchHistory(tamperedDigest), "corrupt");
  });

  it("normalizes invalid reconstructed plan fields into a corrupt-history error", () => {
    const run = createBatchJobRun(makePlan());
    const tampered = mutateStoredRun(run, (stored) => {
      stored.plan.maxChunkSize = 101;
    });

    expectHistoryError(() => parseBatchHistory(tampered), "corrupt");
  });
});

describe("batch history state integrity", () => {
  it("rejects verified chunks that skip an earlier unverified chunk", () => {
    const run = completeRun(makePlan("ordered-job", 2_000, 101));
    const tampered = mutateStoredRun(run, (stored) => {
      stored.chunks[0].status = "pending";
      stored.chunks[0].attempts = [];
    });

    expectHistoryError(() => parseBatchHistory(tampered), "corrupt");
  });

  it("rejects work on a later chunk before its predecessor is verified", () => {
    const run = createBatchJobRun(makePlan("early-job", 3_000, 101));
    const tampered = mutateStoredRun(run, (stored) => {
      stored.chunks[1].status = "submitting";
      stored.chunks[1].attempts = [
        {
          id: "early-attempt",
          status: "submitting",
          startedAt: 3_001,
          updatedAt: 3_001,
        },
      ];
    });

    expectHistoryError(() => parseBatchHistory(tampered), "corrupt");
  });

  it("rejects a verified attempt whose receipt lacks verified evidence", () => {
    const run = completeRun(makePlan());
    const tampered = mutateStoredRun(run, (stored) => {
      const receipt = stored.chunks[0].attempts[0].receipt;
      expect(receipt).toBeDefined();
      if (receipt) receipt.verified = false;
    });

    expectHistoryError(() => parseBatchHistory(tampered), "corrupt");
  });

  it("rejects impossible retry history and unordered attempt timestamps", () => {
    const run = failRun(makePlan("failed-job", 4_000));
    const impossibleRetry = mutateStoredRun(run, (stored) => {
      stored.chunks[0].attempts.unshift({
        id: "submitted-before-retry",
        status: "submitted",
        startedAt: 3_990,
        updatedAt: 3_991,
        hash: hashAt(8),
      });
    });
    const reversedTimestamps = mutateStoredRun(run, (stored) => {
      stored.chunks[0].attempts[0].startedAt = 4_003;
      stored.chunks[0].attempts[0].updatedAt = 4_002;
    });

    expectHistoryError(() => parseBatchHistory(impossibleRetry), "corrupt");
    expectHistoryError(() => parseBatchHistory(reversedTimestamps), "corrupt");
  });

  it("rejects missing failure evidence and inconsistent terminal receipt flags", () => {
    const failed = failRun(makePlan("failed-evidence", 5_000));
    const missingError = mutateStoredRun(failed, (stored) => {
      delete stored.chunks[0].attempts[0].error;
    });
    const verified = completeRun(makePlan("reverted-evidence", 6_000));
    const falseRevert = mutateStoredRun(verified, (stored) => {
      stored.chunks[0].status = "reverted";
      stored.chunks[0].attempts[0].status = "reverted";
    });

    expectHistoryError(() => parseBatchHistory(missingError), "corrupt");
    expectHistoryError(() => parseBatchHistory(falseRevert), "corrupt");
  });
});

describe("batch history retention", () => {
  it("preserves every unfinished run and caps completed runs independently", () => {
    const unfinished = [
      createBatchJobRun(makePlan("unfinished-new", 100_000)),
      failRun(makePlan("unfinished-old", 90_000)),
    ];
    const completed = Array.from({ length: MAX_HISTORY_RUNS + 5 }, (_, index) =>
      completeRun(makePlan(`completed-${index}`, 10_000 + index * 10)),
    );

    const retained = saveBatchHistory(localStorage, [
      ...completed,
      ...unfinished,
    ]);
    const retainedIds = new Set(retained.map(({ id }) => id));

    expect(retained).toHaveLength(unfinished.length + MAX_HISTORY_RUNS);
    expect(retainedIds).toEqual(
      new Set([
        ...unfinished.map(({ id }) => id),
        ...completed.slice(-MAX_HISTORY_RUNS).map(({ id }) => id),
      ]),
    );
    expect(loadBatchHistory(localStorage).map(({ id }) => id)).toEqual(
      retained.map(({ id }) => id),
    );
  });
});

describe("batch run localStorage leases", () => {
  it("acquires, renews, protects, and releases a live lease by owner", () => {
    expect(acquireBatchRunLease(localStorage, "job-1", "tab-a", 1_000, 100))
      .toBe(true);
    expect(acquireBatchRunLease(localStorage, "job-1", "tab-b", 1_050, 100))
      .toBe(false);
    expect(renewBatchRunLease(localStorage, "job-1", "tab-a", 1_050, 100))
      .toBe(true);
    expect(acquireBatchRunLease(localStorage, "job-1", "tab-b", 1_149, 100))
      .toBe(false);

    releaseBatchRunLease(localStorage, "job-1", "tab-b");
    expect(acquireBatchRunLease(localStorage, "job-1", "tab-b", 1_149, 100))
      .toBe(false);

    releaseBatchRunLease(localStorage, "job-1", "tab-a");
    expect(acquireBatchRunLease(localStorage, "job-1", "tab-b", 1_149, 100))
      .toBe(true);
  });

  it("allows takeover after expiry and refuses renewal at the expiry boundary", () => {
    expect(acquireBatchRunLease(localStorage, "job-2", "tab-a", 2_000, 100))
      .toBe(true);
    expect(renewBatchRunLease(localStorage, "job-2", "tab-a", 2_100, 100))
      .toBe(false);
    expect(acquireBatchRunLease(localStorage, "job-2", "tab-b", 2_100, 100))
      .toBe(true);
    expect(renewBatchRunLease(localStorage, "job-2", "tab-a", 2_101, 100))
      .toBe(false);
  });
});
