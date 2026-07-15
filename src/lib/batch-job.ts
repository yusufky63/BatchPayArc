import {
  getAddress,
  isAddress,
  keccak256,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

import {
  BatchExecutionError,
  MAX_PAYMENT_ROWS,
  MAX_UINT256,
  MAX_VALIDATION_PAYMENT_ROWS,
  MIN_PAYMENT_ROWS,
  buildBatchTransaction,
  validatePaymentRows,
  type BatchValidationResult,
  type PaymentRow,
  type ValidatedPayment,
} from "./batch";
import {
  ARC_CHAIN_ID,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
} from "./arc";

export const BATCH_JOB_SCHEMA_VERSION = 1 as const;
export const MAX_JOB_PAYMENT_ROWS = MAX_VALIDATION_PAYMENT_ROWS;
export const DEFAULT_JOB_CHUNK_SIZE = MAX_PAYMENT_ROWS;

export type BatchJobChunkStatus =
  | "pending"
  | "submitting"
  | "failed"
  | "submitted"
  | "reverted"
  | "needs_review"
  | "verified";

export type BatchJobAttemptStatus = Exclude<
  BatchJobChunkStatus,
  "pending"
>;

export interface BatchJobPayment {
  readonly rowIndex: number;
  readonly recipient: Address;
  readonly amount: bigint;
}

export interface BatchJobChunkPlan {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly totalAmount: bigint;
  readonly digest: Hex;
  readonly payments: readonly BatchJobPayment[];
}

export interface BatchJobPlan {
  readonly schemaVersion: typeof BATCH_JOB_SCHEMA_VERSION;
  readonly id: string;
  readonly createdAt: number;
  readonly chainId: typeof ARC_CHAIN_ID;
  readonly sender: Address;
  readonly usdcAddress: Address;
  readonly multicallAddress: Address;
  readonly maxChunkSize: number;
  readonly digest: Hex;
  readonly totalAmount: bigint;
  readonly payments: readonly BatchJobPayment[];
  readonly chunks: readonly BatchJobChunkPlan[];
}

export interface BatchJobReceiptRecord {
  readonly blockNumber: bigint;
  readonly gasUsed: bigint;
  readonly effectiveGasPrice: bigint;
  readonly verified: boolean;
}

export interface BatchJobAttempt {
  readonly id: string;
  readonly status: BatchJobAttemptStatus;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly hash?: Hex;
  readonly error?: string;
  readonly receipt?: BatchJobReceiptRecord;
}

export interface BatchJobChunkRun {
  readonly index: number;
  readonly digest: Hex;
  readonly status: BatchJobChunkStatus;
  readonly attempts: readonly BatchJobAttempt[];
}

export interface BatchJobRun {
  readonly schemaVersion: typeof BATCH_JOB_SCHEMA_VERSION;
  readonly id: string;
  readonly plan: BatchJobPlan;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly chunks: readonly BatchJobChunkRun[];
}

export interface CreateBatchJobPlanInput {
  id: string;
  createdAt: number;
  sender: string;
  payments: readonly Pick<
    ValidatedPayment,
    "rowIndex" | "recipient" | "amount"
  >[];
  chainId?: number;
  usdcAddress?: Address;
  multicallAddress?: Address;
  maxChunkSize?: number;
}

interface ReceiptActionFields {
  chunkIndex: number;
  attemptId: string;
  hash: Hex;
  at: number;
  receipt: BatchJobReceiptRecord;
}

export type BatchJobRunAction =
  | {
      type: "start_attempt";
      chunkIndex: number;
      attemptId: string;
      at: number;
    }
  | {
      type: "fail_attempt";
      chunkIndex: number;
      attemptId: string;
      at: number;
      error: string;
    }
  | {
      type: "submit_transaction";
      chunkIndex: number;
      attemptId: string;
      at: number;
      hash: Hex;
    }
  | ({ type: "mark_reverted" } & ReceiptActionFields)
  | ({ type: "mark_verified" } & ReceiptActionFields)
  | ({ type: "mark_needs_review"; error: string } & ReceiptActionFields);

export interface BatchJobProgress {
  totalChunks: number;
  verifiedChunks: number;
  totalRecipientCount: number;
  settledRecipientCount: number;
  remainingRecipientCount: number;
  currentChunkIndex?: number;
  currentChunkNumber?: number;
  currentRowStart?: number;
  currentRowEnd?: number;
  currentStatus?: BatchJobChunkStatus;
  isComplete: boolean;
}

function fail(message: string): never {
  throw new BatchExecutionError("invalid_batch_size", message);
}

function failTransition(message: string): never {
  throw new BatchExecutionError("invalid_receipt", message);
}

function assertTimestamp(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    failTransition(`${label} must be a non-negative safe integer.`);
  }
}

function assertIdentifier(value: string, label: string) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 128 ||
    !/^[A-Za-z0-9._:-]+$/.test(value)
  ) {
    fail(`${label} is invalid.`);
  }
}

function assertHash(value: string, label: string): asserts value is Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) {
    failTransition(`${label} is invalid.`);
  }
}

function normalizeSender(value: string): Address {
  if (!isAddress(value) || value.toLowerCase() === zeroAddress) {
    fail("Batch job sender is invalid.");
  }
  return getAddress(value);
}

function hashText(value: string): Hex {
  return keccak256(toHex(value));
}

function freezePayment(payment: BatchJobPayment): BatchJobPayment {
  return Object.freeze(payment);
}

function normalizePayments(
  payments: CreateBatchJobPlanInput["payments"],
): readonly BatchJobPayment[] {
  if (
    payments.length < MIN_PAYMENT_ROWS ||
    payments.length > MAX_JOB_PAYMENT_ROWS
  ) {
    fail(
      `A batch job must contain between ${MIN_PAYMENT_ROWS} and ${MAX_JOB_PAYMENT_ROWS.toLocaleString("en-US")} recipients.`,
    );
  }

  return Object.freeze(
    payments.map((payment, index) => {
      if (payment.rowIndex !== index) {
        fail("Batch job payments must preserve contiguous source row order.");
      }
      if (
        !isAddress(payment.recipient) ||
        payment.recipient.toLowerCase() === zeroAddress
      ) {
        fail(`Recipient ${index + 1} is invalid.`);
      }
      if (
        typeof payment.amount !== "bigint" ||
        payment.amount <= 0n ||
        payment.amount > MAX_UINT256
      ) {
        fail(`Amount ${index + 1} is outside the uint256 range.`);
      }

      return freezePayment({
        rowIndex: index,
        recipient: getAddress(payment.recipient),
        amount: payment.amount,
      });
    }),
  );
}

export function validateBatchJobRows(
  rows: readonly PaymentRow[],
): BatchValidationResult {
  return validatePaymentRows(rows, { maxRows: MAX_JOB_PAYMENT_ROWS });
}

export function computeBatchJobChunkSizes(
  paymentCount: number,
  maxChunkSize = DEFAULT_JOB_CHUNK_SIZE,
): readonly number[] {
  if (
    !Number.isInteger(paymentCount) ||
    paymentCount < MIN_PAYMENT_ROWS ||
    paymentCount > MAX_JOB_PAYMENT_ROWS
  ) {
    fail(
      `Payment count must be between ${MIN_PAYMENT_ROWS} and ${MAX_JOB_PAYMENT_ROWS.toLocaleString("en-US")}.`,
    );
  }
  if (
    !Number.isInteger(maxChunkSize) ||
    maxChunkSize < MIN_PAYMENT_ROWS ||
    maxChunkSize > MAX_PAYMENT_ROWS
  ) {
    fail(
      `Chunk size must be between ${MIN_PAYMENT_ROWS} and ${MAX_PAYMENT_ROWS}.`,
    );
  }

  const sizes: number[] = [];
  let remaining = paymentCount;

  while (remaining > maxChunkSize) {
    const size = remaining - maxChunkSize === 1
      ? maxChunkSize - 1
      : maxChunkSize;
    if (size < MIN_PAYMENT_ROWS) {
      fail(
        `${paymentCount} payments cannot be split into singleton-free chunks of at most ${maxChunkSize}.`,
      );
    }
    sizes.push(size);
    remaining -= size;
  }

  if (remaining < MIN_PAYMENT_ROWS) {
    fail("Chunk planner produced an unsafe singleton batch.");
  }
  sizes.push(remaining);
  return Object.freeze(sizes);
}

export function createBatchJobPlan(
  input: CreateBatchJobPlanInput,
): BatchJobPlan {
  assertIdentifier(input.id, "Batch job id");
  assertTimestamp(input.createdAt, "Batch job createdAt");

  const chainId = input.chainId ?? ARC_CHAIN_ID;
  const usdcAddress = input.usdcAddress ?? USDC_ADDRESS;
  const multicallAddress =
    input.multicallAddress ?? MULTICALL3_FROM_ADDRESS;
  const maxChunkSize = input.maxChunkSize ?? DEFAULT_JOB_CHUNK_SIZE;
  const sender = normalizeSender(input.sender);
  const payments = normalizePayments(input.payments);
  const chunkSizes = computeBatchJobChunkSizes(
    payments.length,
    maxChunkSize,
  );

  const canonical = [
    `arc-batchpay-job:v${BATCH_JOB_SCHEMA_VERSION}`,
    String(chainId),
    sender.toLowerCase(),
    usdcAddress.toLowerCase(),
    multicallAddress.toLowerCase(),
    String(maxChunkSize),
    ...payments.map(
      (payment) =>
        `${payment.rowIndex}:${payment.recipient.toLowerCase()}:${payment.amount.toString()}`,
    ),
  ].join("\n");
  const digest = hashText(canonical);
  const chunks: BatchJobChunkPlan[] = [];
  let start = 0;

  for (const [index, size] of chunkSizes.entries()) {
    const end = start + size;
    const chunkPayments = Object.freeze(payments.slice(start, end));

    // Reuse the hardened single-transaction builder as the final chunk guard.
    buildBatchTransaction({
      payments: chunkPayments,
      usdcAddress,
      multicallAddress,
      chainId,
    });

    chunks.push(
      Object.freeze({
        index,
        start,
        end,
        rowStart: start + 1,
        rowEnd: end,
        totalAmount: chunkPayments.reduce(
          (total, payment) => total + payment.amount,
          0n,
        ),
        digest: hashText(`${digest}:${index}:${start}:${end}`),
        payments: chunkPayments,
      }),
    );
    start = end;
  }

  return Object.freeze({
    schemaVersion: BATCH_JOB_SCHEMA_VERSION,
    id: input.id,
    createdAt: input.createdAt,
    chainId: ARC_CHAIN_ID,
    sender,
    usdcAddress: USDC_ADDRESS,
    multicallAddress: MULTICALL3_FROM_ADDRESS,
    maxChunkSize,
    digest,
    totalAmount: payments.reduce(
      (total, payment) => total + payment.amount,
      0n,
    ),
    payments,
    chunks: Object.freeze(chunks),
  });
}

export function createBatchJobRun(
  plan: BatchJobPlan,
): BatchJobRun {
  return Object.freeze({
    schemaVersion: BATCH_JOB_SCHEMA_VERSION,
    id: plan.id,
    plan,
    createdAt: plan.createdAt,
    updatedAt: plan.createdAt,
    revision: 0,
    chunks: Object.freeze(
      plan.chunks.map((chunk) =>
        Object.freeze({
          index: chunk.index,
          digest: chunk.digest,
          status: "pending" as const,
          attempts: Object.freeze([]) as readonly BatchJobAttempt[],
        }),
      ),
    ),
  });
}

export function selectActiveChunk(
  run: BatchJobRun,
): BatchJobChunkRun | undefined {
  return run.chunks.find((chunk) => chunk.status !== "verified");
}

export function selectRetryableChunk(
  run: BatchJobRun,
): BatchJobChunkRun | undefined {
  const active = selectActiveChunk(run);
  return active &&
    (active.status === "pending" ||
      active.status === "failed" ||
      active.status === "reverted")
    ? active
    : undefined;
}

export function selectBatchJobProgress(
  run: BatchJobRun,
): BatchJobProgress {
  const verifiedIndexes = new Set(
    run.chunks
      .filter((chunk) => chunk.status === "verified")
      .map((chunk) => chunk.index),
  );
  const settledRecipientCount = run.plan.chunks.reduce(
    (total, chunk) =>
      total + (verifiedIndexes.has(chunk.index) ? chunk.payments.length : 0),
    0,
  );
  const active = selectActiveChunk(run);
  const activePlan = active ? run.plan.chunks[active.index] : undefined;

  return {
    totalChunks: run.chunks.length,
    verifiedChunks: verifiedIndexes.size,
    totalRecipientCount: run.plan.payments.length,
    settledRecipientCount,
    remainingRecipientCount:
      run.plan.payments.length - settledRecipientCount,
    currentChunkIndex: active?.index,
    currentChunkNumber:
      active?.index === undefined ? undefined : active.index + 1,
    currentRowStart: activePlan?.rowStart,
    currentRowEnd: activePlan?.rowEnd,
    currentStatus: active?.status,
    isComplete: !active,
  };
}

function currentAttempt(chunk: BatchJobChunkRun): BatchJobAttempt | undefined {
  return chunk.attempts.at(-1);
}

function freezeAttempt(attempt: BatchJobAttempt): BatchJobAttempt {
  return Object.freeze({
    ...attempt,
    receipt: attempt.receipt ? Object.freeze(attempt.receipt) : undefined,
  });
}

function freezeChunk(chunk: BatchJobChunkRun): BatchJobChunkRun {
  return Object.freeze({
    ...chunk,
    attempts: Object.freeze(chunk.attempts.map(freezeAttempt)),
  });
}

function updateRunChunk(
  run: BatchJobRun,
  action: BatchJobRunAction,
  update: (chunk: BatchJobChunkRun) => BatchJobChunkRun,
): BatchJobRun {
  const active = selectActiveChunk(run);
  if (!active || active.index !== action.chunkIndex) {
    failTransition("Only the active batch-job chunk can change state.");
  }
  assertTimestamp(action.at, "Batch job action timestamp");
  if (action.at < run.updatedAt) {
    failTransition("Batch job actions must be ordered by timestamp.");
  }

  const chunks = run.chunks.map((chunk) =>
    chunk.index === active.index ? freezeChunk(update(chunk)) : chunk,
  );
  return Object.freeze({
    ...run,
    updatedAt: action.at,
    revision: run.revision + 1,
    chunks: Object.freeze(chunks),
  });
}

function assertCurrentAttempt(
  chunk: BatchJobChunkRun,
  attemptId: string,
  expectedStatus: BatchJobAttemptStatus,
): BatchJobAttempt {
  assertIdentifier(attemptId, "Batch attempt id");
  const attempt = currentAttempt(chunk);
  if (!attempt || attempt.id !== attemptId || attempt.status !== expectedStatus) {
    failTransition("Batch job attempt state does not match this action.");
  }
  return attempt;
}

function assertReceipt(receipt: BatchJobReceiptRecord) {
  if (
    typeof receipt.blockNumber !== "bigint" ||
    typeof receipt.gasUsed !== "bigint" ||
    typeof receipt.effectiveGasPrice !== "bigint" ||
    receipt.blockNumber < 0n ||
    receipt.gasUsed <= 0n ||
    receipt.effectiveGasPrice <= 0n ||
    receipt.blockNumber > MAX_UINT256 ||
    receipt.gasUsed > MAX_UINT256 ||
    receipt.effectiveGasPrice > MAX_UINT256
  ) {
    failTransition("Batch job receipt metadata is invalid.");
  }
}

function replaceCurrentAttempt(
  chunk: BatchJobChunkRun,
  attempt: BatchJobAttempt,
): readonly BatchJobAttempt[] {
  return Object.freeze([
    ...chunk.attempts.slice(0, -1),
    freezeAttempt(attempt),
  ]);
}

export function reduceBatchJobRun(
  run: BatchJobRun,
  action: BatchJobRunAction,
): BatchJobRun {
  return updateRunChunk(run, action, (chunk) => {
    if (action.type === "start_attempt") {
      if (
        chunk.status !== "pending" &&
        chunk.status !== "failed" &&
        chunk.status !== "reverted"
      ) {
        failTransition("This batch-job chunk is not retryable.");
      }
      assertIdentifier(action.attemptId, "Batch attempt id");
      if (chunk.attempts.some((attempt) => attempt.id === action.attemptId)) {
        failTransition("Batch attempt ids must be unique within a chunk.");
      }
      return {
        ...chunk,
        status: "submitting",
        attempts: Object.freeze([
          ...chunk.attempts,
          freezeAttempt({
            id: action.attemptId,
            status: "submitting",
            startedAt: action.at,
            updatedAt: action.at,
          }),
        ]),
      };
    }

    if (action.type === "fail_attempt") {
      const attempt = assertCurrentAttempt(
        chunk,
        action.attemptId,
        "submitting",
      );
      const error = action.error.trim().slice(0, 500);
      if (!error) failTransition("A failed attempt requires an error message.");
      return {
        ...chunk,
        status: "failed",
        attempts: replaceCurrentAttempt(chunk, {
          ...attempt,
          status: "failed",
          updatedAt: action.at,
          error,
        }),
      };
    }

    if (action.type === "submit_transaction") {
      const attempt = assertCurrentAttempt(
        chunk,
        action.attemptId,
        "submitting",
      );
      assertHash(action.hash, "Transaction hash");
      return {
        ...chunk,
        status: "submitted",
        attempts: replaceCurrentAttempt(chunk, {
          ...attempt,
          status: "submitted",
          updatedAt: action.at,
          hash: action.hash,
        }),
      };
    }

    const attempt = assertCurrentAttempt(
      chunk,
      action.attemptId,
      "submitted",
    );
    assertHash(action.hash, "Transaction hash");
    if (attempt.hash?.toLowerCase() !== action.hash.toLowerCase()) {
      failTransition("Receipt hash does not match the submitted attempt.");
    }
    assertReceipt(action.receipt);

    if (action.type === "mark_reverted") {
      return {
        ...chunk,
        status: "reverted",
        attempts: replaceCurrentAttempt(chunk, {
          ...attempt,
          status: "reverted",
          updatedAt: action.at,
          receipt: { ...action.receipt, verified: false },
        }),
      };
    }

    if (action.type === "mark_needs_review") {
      const error = action.error.trim().slice(0, 500);
      if (!error) {
        failTransition("A review-required attempt needs an explanation.");
      }
      return {
        ...chunk,
        status: "needs_review",
        attempts: replaceCurrentAttempt(chunk, {
          ...attempt,
          status: "needs_review",
          updatedAt: action.at,
          error,
          receipt: { ...action.receipt, verified: false },
        }),
      };
    }

    if (!action.receipt.verified) {
      failTransition("A verified attempt requires verified receipt evidence.");
    }
    return {
      ...chunk,
      status: "verified",
      attempts: replaceCurrentAttempt(chunk, {
        ...attempt,
        status: "verified",
        updatedAt: action.at,
        receipt: action.receipt,
      }),
    };
  });
}
