import { describe, expect, it } from "vitest";
import { getAddress, type Address, type Hex } from "viem";

import { ARC_CHAIN_ID, MULTICALL3_FROM_ADDRESS, USDC_ADDRESS } from "./arc";
import { BatchExecutionError, type PaymentRow } from "./batch";
import {
  MAX_JOB_PAYMENT_ROWS,
  computeBatchJobChunkSizes,
  createBatchJobPlan,
  createBatchJobRun,
  reduceBatchJobRun,
  selectActiveChunk,
  selectBatchJobProgress,
  selectRetryableChunk,
  validateBatchJobRows,
  type BatchJobPlan,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "./batch-job";

const SENDER = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const OTHER_SENDER = getAddress(
  "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
);
const HASH_A = `0x${"a".repeat(64)}` as Hex;
const HASH_B = `0x${"b".repeat(64)}` as Hex;

const VERIFIED_RECEIPT: BatchJobReceiptRecord = {
  blockNumber: 123n,
  gasUsed: 500_000n,
  effectiveGasPrice: 20_000_000_000n,
  verified: true,
};

const REVERTED_RECEIPT: BatchJobReceiptRecord = {
  ...VERIFIED_RECEIPT,
  verified: false,
};

function recipientAt(index: number): Address {
  return getAddress(`0x${BigInt(index + 1).toString(16).padStart(40, "0")}`);
}

function makeRows(count: number): PaymentRow[] {
  return Array.from({ length: count }, (_, index) => ({
    recipient: recipientAt(index),
    amount: `${index + 1}.000001`,
  }));
}

function makePlan(
  count = 101,
  overrides: Partial<Parameters<typeof createBatchJobPlan>[0]> = {},
): BatchJobPlan {
  const validation = validateBatchJobRows(makeRows(count));
  expect(validation.isValid).toBe(true);

  return createBatchJobPlan({
    id: "job-1",
    createdAt: 1_000,
    sender: SENDER,
    payments: validation.payments,
    ...overrides,
  });
}

function startAttempt(
  run: BatchJobRun,
  chunkIndex: number,
  attemptId: string,
  at: number,
) {
  return reduceBatchJobRun(run, {
    type: "start_attempt",
    chunkIndex,
    attemptId,
    at,
  });
}

function submitAttempt(
  run: BatchJobRun,
  chunkIndex: number,
  attemptId: string,
  hash: Hex,
  at: number,
) {
  return reduceBatchJobRun(run, {
    type: "submit_transaction",
    chunkIndex,
    attemptId,
    hash,
    at,
  });
}

function verifyAttempt(
  run: BatchJobRun,
  chunkIndex: number,
  attemptId: string,
  hash: Hex,
  at: number,
) {
  return reduceBatchJobRun(run, {
    type: "mark_verified",
    chunkIndex,
    attemptId,
    hash,
    at,
    receipt: VERIFIED_RECEIPT,
  });
}

function expectExecutionError(action: () => unknown, reason: string) {
  try {
    action();
    throw new Error("Expected BatchExecutionError");
  } catch (error) {
    expect(error).toBeInstanceOf(BatchExecutionError);
    expect((error as BatchExecutionError).reason).toBe(reason);
  }
}

describe("batch-job full-list validation", () => {
  it.each([2, 99, 100, 101, 199, 200, 201, 2_000])(
    "validates every row in a %i-recipient job",
    (count) => {
      const result = validateBatchJobRows(makeRows(count));

      expect(result.isValid).toBe(true);
      expect(result.payments).toHaveLength(count);
      expect(result.payments.at(-1)?.rowIndex).toBe(count - 1);
    },
  );

  it("rejects 2,001 rows at the bounded job limit", () => {
    const result = validateBatchJobRows(makeRows(MAX_JOB_PAYMENT_ROWS + 1));

    expect(result.isValid).toBe(false);
    expect(result.errors).toContainEqual({
      code: "too_many_rows",
      message: "You can add up to 2,000 recipients.",
    });
    expect(result.payments).toHaveLength(MAX_JOB_PAYMENT_ROWS);
  });

  it("does not truncate validation errors after the first transaction chunk", () => {
    const rows = makeRows(MAX_JOB_PAYMENT_ROWS);
    rows[1_799] = { recipient: "not-an-address", amount: "0" };

    const result = validateBatchJobRows(rows);

    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "invalid_recipient",
          rowIndex: 1_799,
        }),
        expect.objectContaining({
          code: "non_positive_amount",
          rowIndex: 1_799,
        }),
      ]),
    );
  });

  it("reports duplicate recipients across a chunk boundary", () => {
    const rows = makeRows(101);
    rows[100] = { ...rows[100], recipient: rows[0].recipient.toLowerCase() };

    const result = validateBatchJobRows(rows);

    expect(result.isValid).toBe(true);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "duplicate_recipient",
        recipient: getAddress(rows[0].recipient),
        rowIndexes: [0, 100],
      }),
    ]);
  });
});

describe("deterministic singleton-free chunk planning", () => {
  it.each([
    [2, [2]],
    [99, [99]],
    [100, [100]],
    [101, [99, 2]],
    [199, [100, 99]],
    [200, [100, 100]],
    [201, [100, 99, 2]],
  ] as const)("partitions %i payments as %j", (count, expected) => {
    expect(computeBatchJobChunkSizes(count)).toEqual(expected);
  });

  it("partitions 2,000 recipients into twenty 100-recipient chunks", () => {
    const sizes = computeBatchJobChunkSizes(MAX_JOB_PAYMENT_ROWS);

    expect(sizes).toHaveLength(20);
    expect(sizes).toEqual(Array.from({ length: 20 }, () => 100));
    expect(sizes.every((size) => size >= 2 && size <= 100)).toBe(true);
    expect(Object.isFrozen(sizes)).toBe(true);
  });

  it("rejects an oversized 2,001-recipient plan", () => {
    expectExecutionError(
      () => computeBatchJobChunkSizes(MAX_JOB_PAYMENT_ROWS + 1),
      "invalid_batch_size",
    );
  });

  it("rejects chunk limits that cannot represent an odd list without a singleton", () => {
    expectExecutionError(
      () => computeBatchJobChunkSizes(3, 2),
      "invalid_batch_size",
    );
  });

  it("creates immutable chunks with contiguous source ranges", () => {
    const plan = makePlan(201);

    expect(plan.chunks.map((chunk) => chunk.payments.length)).toEqual([
      100, 99, 2,
    ]);
    expect(plan.chunks.map(({ rowStart, rowEnd }) => [rowStart, rowEnd])).toEqual([
      [1, 100],
      [101, 199],
      [200, 201],
    ]);
    expect(plan.totalAmount).toBe(
      plan.payments.reduce((total, payment) => total + payment.amount, 0n),
    );
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.payments)).toBe(true);
    expect(Object.isFrozen(plan.chunks)).toBe(true);
    expect(plan.chunks.every(Object.isFrozen)).toBe(true);
    expect(plan.chunks.every((chunk) => Object.isFrozen(chunk.payments))).toBe(
      true,
    );
  });
});

describe("batch-job plan digest", () => {
  it("is stable across non-payment ids and timestamps", () => {
    const first = makePlan(101);
    const second = makePlan(101, { id: "job-2", createdAt: 9_999 });

    expect(second.digest).toBe(first.digest);
    expect(second.chunks.map((chunk) => chunk.digest)).toEqual(
      first.chunks.map((chunk) => chunk.digest),
    );
  });

  it("changes for sender, payment order, amount, or configured chunk size", () => {
    const baseline = makePlan(101);
    const senderChanged = makePlan(101, { sender: OTHER_SENDER });
    const sizeChanged = makePlan(101, { maxChunkSize: 99 });
    const reorderedPayments = [
      { ...baseline.payments[1], rowIndex: 0 },
      { ...baseline.payments[0], rowIndex: 1 },
      ...baseline.payments.slice(2),
    ].map((payment, rowIndex) => ({ ...payment, rowIndex }));
    const orderChanged = createBatchJobPlan({
      id: "order-changed",
      createdAt: 2_000,
      sender: SENDER,
      payments: reorderedPayments,
    });
    const amountChanged = createBatchJobPlan({
      id: "amount-changed",
      createdAt: 2_000,
      sender: SENDER,
      payments: baseline.payments.map((payment, rowIndex) =>
        rowIndex === 0
          ? { ...payment, amount: payment.amount + 1n }
          : payment,
      ),
    });

    expect(new Set([
      baseline.digest,
      senderChanged.digest,
      sizeChanged.digest,
      orderChanged.digest,
      amountChanged.digest,
    ]).size).toBe(5);
  });

  it("binds plans to the allowlisted Arc chain and contracts", () => {
    const plan = makePlan(2);

    expect(plan).toMatchObject({
      chainId: ARC_CHAIN_ID,
      usdcAddress: USDC_ADDRESS,
      multicallAddress: MULTICALL3_FROM_ADDRESS,
    });
    expectExecutionError(
      () => makePlan(2, { chainId: 1 }),
      "unsupported_chain",
    );
    expectExecutionError(
      () => makePlan(2, { usdcAddress: OTHER_SENDER }),
      "untrusted_contract",
    );
    expectExecutionError(
      () => makePlan(2, { multicallAddress: OTHER_SENDER }),
      "untrusted_contract",
    );
  });
});

describe("immutable batch-job run reducer", () => {
  it("advances only after receipt verification and reports progress", () => {
    const plan = makePlan(101);
    const initial = createBatchJobRun(plan);
    const submitting = startAttempt(initial, 0, "attempt-1", 1_001);
    const submitted = submitAttempt(
      submitting,
      0,
      "attempt-1",
      HASH_A,
      1_002,
    );

    expect(selectActiveChunk(submitted)?.index).toBe(0);
    expect(selectRetryableChunk(submitted)).toBeUndefined();
    expect(selectBatchJobProgress(submitted)).toMatchObject({
      totalChunks: 2,
      verifiedChunks: 0,
      totalRecipientCount: 101,
      settledRecipientCount: 0,
      remainingRecipientCount: 101,
      currentChunkIndex: 0,
      currentRowStart: 1,
      currentRowEnd: 99,
      currentStatus: "submitted",
      isComplete: false,
    });
    expectExecutionError(
      () => startAttempt(submitted, 1, "too-early", 1_003),
      "invalid_receipt",
    );

    const firstVerified = verifyAttempt(
      submitted,
      0,
      "attempt-1",
      HASH_A,
      1_003,
    );

    expect(selectActiveChunk(firstVerified)?.index).toBe(1);
    expect(selectBatchJobProgress(firstVerified)).toMatchObject({
      verifiedChunks: 1,
      settledRecipientCount: 99,
      remainingRecipientCount: 2,
      currentChunkIndex: 1,
      currentRowStart: 100,
      currentRowEnd: 101,
      currentStatus: "pending",
    });

    const secondVerified = verifyAttempt(
      submitAttempt(
        startAttempt(firstVerified, 1, "attempt-2", 1_004),
        1,
        "attempt-2",
        HASH_B,
        1_005,
      ),
      1,
      "attempt-2",
      HASH_B,
      1_006,
    );

    expect(selectActiveChunk(secondVerified)).toBeUndefined();
    expect(selectBatchJobProgress(secondVerified)).toMatchObject({
      verifiedChunks: 2,
      settledRecipientCount: 101,
      remainingRecipientCount: 0,
      isComplete: true,
    });
    expect(Object.isFrozen(secondVerified)).toBe(true);
    expect(Object.isFrozen(secondVerified.chunks)).toBe(true);
    expect(initial.chunks[0].status).toBe("pending");
  });

  it("preserves failed pre-hash attempts when retrying", () => {
    const initial = createBatchJobRun(makePlan(2));
    const submitting = startAttempt(initial, 0, "attempt-1", 1_001);
    const failed = reduceBatchJobRun(submitting, {
      type: "fail_attempt",
      chunkIndex: 0,
      attemptId: "attempt-1",
      at: 1_002,
      error: "Wallet signature failed",
    });

    expect(selectRetryableChunk(failed)?.status).toBe("failed");
    const retried = startAttempt(failed, 0, "attempt-2", 1_003);

    expect(retried.chunks[0].attempts).toHaveLength(2);
    expect(retried.chunks[0].attempts[0]).toMatchObject({
      id: "attempt-1",
      status: "failed",
      error: "Wallet signature failed",
    });
    expect(retried.chunks[0].attempts[1]).toMatchObject({
      id: "attempt-2",
      status: "submitting",
    });
  });

  it("allows an explicit retry only after a submitted hash is proven reverted", () => {
    const submitted = submitAttempt(
      startAttempt(createBatchJobRun(makePlan(2)), 0, "attempt-1", 1_001),
      0,
      "attempt-1",
      HASH_A,
      1_002,
    );
    const reverted = reduceBatchJobRun(submitted, {
      type: "mark_reverted",
      chunkIndex: 0,
      attemptId: "attempt-1",
      hash: HASH_A,
      at: 1_003,
      receipt: REVERTED_RECEIPT,
    });

    expect(selectRetryableChunk(reverted)?.status).toBe("reverted");
    const retried = startAttempt(reverted, 0, "attempt-2", 1_004);

    expect(retried.chunks[0].attempts).toHaveLength(2);
    expect(retried.chunks[0].attempts[0]).toMatchObject({
      status: "reverted",
      hash: HASH_A,
      receipt: expect.objectContaining({ verified: false }),
    });
    expect(retried.chunks[0].attempts[1].status).toBe("submitting");
  });

  it("keeps submitted and needs-review attempts non-retryable", () => {
    const submitted = submitAttempt(
      startAttempt(createBatchJobRun(makePlan(2)), 0, "attempt-1", 1_001),
      0,
      "attempt-1",
      HASH_A,
      1_002,
    );

    expect(selectRetryableChunk(submitted)).toBeUndefined();
    expectExecutionError(
      () => startAttempt(submitted, 0, "attempt-2", 1_003),
      "invalid_receipt",
    );

    const needsReview = reduceBatchJobRun(submitted, {
      type: "mark_needs_review",
      chunkIndex: 0,
      attemptId: "attempt-1",
      hash: HASH_A,
      at: 1_003,
      error: "Transfer logs could not be matched safely",
      receipt: REVERTED_RECEIPT,
    });

    expect(selectActiveChunk(needsReview)?.status).toBe("needs_review");
    expect(selectRetryableChunk(needsReview)).toBeUndefined();
    expectExecutionError(
      () => startAttempt(needsReview, 0, "attempt-2", 1_004),
      "invalid_receipt",
    );
  });

  it("rejects hash mismatches, unverified success, and post-hash failure", () => {
    const submitted = submitAttempt(
      startAttempt(createBatchJobRun(makePlan(2)), 0, "attempt-1", 1_001),
      0,
      "attempt-1",
      HASH_A,
      1_002,
    );

    expectExecutionError(
      () =>
        verifyAttempt(submitted, 0, "attempt-1", HASH_B, 1_003),
      "invalid_receipt",
    );
    expectExecutionError(
      () =>
        reduceBatchJobRun(submitted, {
          type: "mark_verified",
          chunkIndex: 0,
          attemptId: "attempt-1",
          hash: HASH_A,
          at: 1_003,
          receipt: REVERTED_RECEIPT,
        }),
      "invalid_receipt",
    );
    expectExecutionError(
      () =>
        reduceBatchJobRun(submitted, {
          type: "fail_attempt",
          chunkIndex: 0,
          attemptId: "attempt-1",
          at: 1_003,
          error: "Too late to call this a pre-hash failure",
        }),
      "invalid_receipt",
    );
    expect(submitted.chunks[0]).toMatchObject({
      status: "submitted",
      attempts: [expect.objectContaining({ hash: HASH_A })],
    });
  });
});
