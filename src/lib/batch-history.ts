import {
  isAddress,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

import {
  BATCH_JOB_SCHEMA_VERSION,
  createBatchJobPlan,
  selectActiveChunk,
  type BatchJobAttempt,
  type BatchJobAttemptStatus,
  type BatchJobChunkRun,
  type BatchJobChunkStatus,
  type BatchJobPlan,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "./batch-job";
import { MAX_UINT256 } from "./batch";

export const BATCH_HISTORY_STORAGE_KEY = "arc-batchpay.history.v1";
export const BATCH_HISTORY_SCHEMA_VERSION = 1 as const;
export const MAX_HISTORY_RUNS = 20;
export const MAX_HISTORY_CHARACTERS = 3_000_000;
export const DEFAULT_LEASE_TTL_MS = 60_000;

const LEASE_PREFIX = "arc-batchpay.history.lease.v1:";
const DECIMAL_PATTERN = /^(0|[1-9]\d*)$/;
const HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9._:-]+$/;
const CHUNK_STATUSES = new Set<BatchJobChunkStatus>([
  "pending",
  "submitting",
  "failed",
  "submitted",
  "reverted",
  "needs_review",
  "verified",
]);
const ATTEMPT_STATUSES = new Set<BatchJobAttemptStatus>([
  "submitting",
  "failed",
  "submitted",
  "reverted",
  "needs_review",
  "verified",
]);

export type BatchHistoryErrorReason =
  | "unavailable"
  | "corrupt"
  | "unsupported_version"
  | "quota";

export class BatchHistoryError extends Error {
  readonly name = "BatchHistoryError";

  constructor(
    readonly reason: BatchHistoryErrorReason,
    message: string,
  ) {
    super(message);
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredPayment {
  rowIndex: number;
  recipient: string;
  amount: string;
}

interface StoredPlan {
  schemaVersion: number;
  id: string;
  createdAt: number;
  chainId: number;
  sender: string;
  usdcAddress: string;
  multicallAddress: string;
  maxChunkSize: number;
  digest: string;
  totalAmount: string;
  payments: StoredPayment[];
}

interface StoredReceipt {
  blockNumber: string;
  gasUsed: string;
  effectiveGasPrice: string;
  verified: boolean;
}

interface StoredAttempt {
  id: string;
  status: string;
  startedAt: number;
  updatedAt: number;
  hash?: string;
  error?: string;
  receipt?: StoredReceipt;
}

interface StoredChunk {
  index: number;
  digest: string;
  status: string;
  attempts: StoredAttempt[];
}

interface StoredRun {
  schemaVersion: number;
  id: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  plan: StoredPlan;
  chunks: StoredChunk[];
}

interface StoredEnvelope {
  schemaVersion: number;
  runs: StoredRun[];
}

interface StoredLease {
  ownerId: string;
  expiresAt: number;
}

function corrupt(message: string): never {
  throw new BatchHistoryError("corrupt", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
) {
  const value = record[key];
  if (typeof value !== "string" || value.length > maxLength) {
    corrupt(`History field ${key} is invalid.`);
  }
  return value;
}

function readInteger(
  record: Record<string, unknown>,
  key: string,
  minimum = 0,
) {
  const value = record[key];
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    corrupt(`History field ${key} is invalid.`);
  }
  return value as number;
}

function readBigInt(value: unknown, label: string, allowZero = true) {
  if (
    typeof value !== "string" ||
    value.length > 78 ||
    !DECIMAL_PATTERN.test(value)
  ) {
    corrupt(`${label} is not a canonical decimal integer.`);
  }
  const parsed = BigInt(value);
  if (parsed > MAX_UINT256 || (!allowZero && parsed === 0n)) {
    corrupt(`${label} is outside the supported uint256 range.`);
  }
  return parsed;
}

function readAggregateBigInt(
  value: unknown,
  label: string,
  maximum: bigint,
) {
  if (
    typeof value !== "string" ||
    value.length > maximum.toString().length ||
    !DECIMAL_PATTERN.test(value)
  ) {
    corrupt(`${label} is not a canonical aggregate decimal integer.`);
  }
  const parsed = BigInt(value);
  if (parsed <= 0n || parsed > maximum) {
    corrupt(`${label} is outside the supported aggregate range.`);
  }
  return parsed;
}

function readAddress(value: unknown, label: string): Address {
  if (
    typeof value !== "string" ||
    !isAddress(value) ||
    value.toLowerCase() === zeroAddress
  ) {
    corrupt(`${label} is not a valid nonzero address.`);
  }
  return value as Address;
}

function readHash(value: unknown, label: string): Hex {
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) {
    corrupt(`${label} is not a valid transaction hash.`);
  }
  return value as Hex;
}

function readIdentifier(value: unknown, label: string) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 128 ||
    !IDENTIFIER_PATTERN.test(value)
  ) {
    corrupt(`${label} is invalid.`);
  }
  return value;
}

function toStoredPlan(plan: BatchJobPlan): StoredPlan {
  return {
    schemaVersion: plan.schemaVersion,
    id: plan.id,
    createdAt: plan.createdAt,
    chainId: plan.chainId,
    sender: plan.sender,
    usdcAddress: plan.usdcAddress,
    multicallAddress: plan.multicallAddress,
    maxChunkSize: plan.maxChunkSize,
    digest: plan.digest,
    totalAmount: plan.totalAmount.toString(),
    payments: plan.payments.map((payment) => ({
      rowIndex: payment.rowIndex,
      recipient: payment.recipient,
      amount: payment.amount.toString(),
    })),
  };
}

function toStoredReceipt(
  receipt: BatchJobReceiptRecord,
): StoredReceipt {
  return {
    blockNumber: receipt.blockNumber.toString(),
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice.toString(),
    verified: receipt.verified,
  };
}

function toStoredAttempt(attempt: BatchJobAttempt): StoredAttempt {
  return {
    id: attempt.id,
    status: attempt.status,
    startedAt: attempt.startedAt,
    updatedAt: attempt.updatedAt,
    hash: attempt.hash,
    error: attempt.error,
    receipt: attempt.receipt
      ? toStoredReceipt(attempt.receipt)
      : undefined,
  };
}

function toStoredRun(run: BatchJobRun): StoredRun {
  return {
    schemaVersion: run.schemaVersion,
    id: run.id,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    revision: run.revision,
    plan: toStoredPlan(run.plan),
    chunks: run.chunks.map((chunk) => ({
      index: chunk.index,
      digest: chunk.digest,
      status: chunk.status,
      attempts: chunk.attempts.map(toStoredAttempt),
    })),
  };
}

function parsePlan(value: unknown): BatchJobPlan {
  if (!isRecord(value)) corrupt("History plan is invalid.");
  if (readInteger(value, "schemaVersion", 1) !== BATCH_JOB_SCHEMA_VERSION) {
    throw new BatchHistoryError(
      "unsupported_version",
      "This local history uses an unsupported batch-job version.",
    );
  }

  const id = readIdentifier(value.id, "History plan id");
  const createdAt = readInteger(value, "createdAt");
  const paymentsValue = value.payments;
  if (
    !Array.isArray(paymentsValue) ||
    paymentsValue.length < 2
  ) {
    corrupt("History payment list size is invalid.");
  }

  const payments = paymentsValue.map((payment, index) => {
    if (!isRecord(payment)) corrupt(`History payment ${index + 1} is invalid.`);
    const rowIndex = readInteger(payment, "rowIndex");
    if (rowIndex !== index) corrupt("History payment order is invalid.");
    return {
      rowIndex,
      recipient: readAddress(
        payment.recipient,
        `History recipient ${index + 1}`,
      ),
      amount: readBigInt(
        payment.amount,
        `History amount ${index + 1}`,
        false,
      ),
    };
  });

  const plan = (() => {
    try {
      return createBatchJobPlan({
        id,
        createdAt,
        chainId: readInteger(value, "chainId", 1),
        sender: readAddress(value.sender, "History sender"),
        usdcAddress: readAddress(value.usdcAddress, "History USDC address"),
        multicallAddress: readAddress(
          value.multicallAddress,
          "History Multicall3From address",
        ),
        maxChunkSize: readInteger(value, "maxChunkSize", 2),
        payments,
      });
    } catch (error) {
      if (error instanceof BatchHistoryError) throw error;
      corrupt("History plan fields cannot be reconstructed safely.");
    }
  })();
  const storedDigest = readHash(value.digest, "History plan digest");
  const storedTotal = readAggregateBigInt(
    value.totalAmount,
    "History plan total",
    MAX_UINT256 * BigInt(payments.length),
  );

  if (
    plan.digest.toLowerCase() !== storedDigest.toLowerCase() ||
    plan.totalAmount !== storedTotal
  ) {
    corrupt("History plan integrity check failed.");
  }
  return plan;
}

function parseReceipt(value: unknown): BatchJobReceiptRecord {
  if (!isRecord(value)) corrupt("History receipt is invalid.");
  if (typeof value.verified !== "boolean") {
    corrupt("History receipt verification flag is invalid.");
  }
  return Object.freeze({
    blockNumber: readBigInt(value.blockNumber, "History block number"),
    gasUsed: readBigInt(value.gasUsed, "History gas used", false),
    effectiveGasPrice: readBigInt(
      value.effectiveGasPrice,
      "History gas price",
      false,
    ),
    verified: value.verified,
  });
}

function parseAttempt(
  value: unknown,
  chunkStatus: BatchJobChunkStatus,
  index: number,
): BatchJobAttempt {
  if (!isRecord(value)) corrupt(`History attempt ${index + 1} is invalid.`);
  const statusValue = readString(value, "status", 32);
  if (!ATTEMPT_STATUSES.has(statusValue as BatchJobAttemptStatus)) {
    corrupt(`History attempt ${index + 1} status is invalid.`);
  }
  const status = statusValue as BatchJobAttemptStatus;
  const hash = value.hash === undefined
    ? undefined
    : readHash(value.hash, `History attempt ${index + 1} hash`);
  const receipt = value.receipt === undefined
    ? undefined
    : parseReceipt(value.receipt);
  const error = value.error === undefined
    ? undefined
    : readString(value, "error", 500);
  const startedAt = readInteger(value, "startedAt");
  const updatedAt = readInteger(value, "updatedAt");

  if (updatedAt < startedAt) {
    corrupt("History attempt timestamps are out of order.");
  }

  if (
    (status === "submitted" ||
      status === "reverted" ||
      status === "needs_review" ||
      status === "verified") &&
    !hash
  ) {
    corrupt("A hash-bearing history attempt is missing its hash.");
  }
  if (
    (status === "reverted" ||
      status === "needs_review" ||
      status === "verified") &&
    !receipt
  ) {
    corrupt("A finalized history attempt is missing receipt metadata.");
  }
  if (status === "verified" && receipt?.verified !== true) {
    corrupt("A verified history attempt lacks verified receipt evidence.");
  }
  if (
    (status === "reverted" || status === "needs_review") &&
    receipt?.verified !== false
  ) {
    corrupt("A non-success history attempt has inconsistent receipt evidence.");
  }
  if (
    (status === "submitting" || status === "failed") &&
    (hash || receipt)
  ) {
    corrupt("A pre-hash history attempt contains transaction evidence.");
  }
  if (status === "submitted" && (receipt || error !== undefined)) {
    corrupt("A submitted history attempt contains premature final evidence.");
  }
  if (
    status === "failed" &&
    (!error || !error.trim())
  ) {
    corrupt("A failed history attempt lacks canonical error evidence.");
  }
  if (
    status === "needs_review" &&
    (!error || !error.trim())
  ) {
    corrupt("A review-required attempt lacks canonical error evidence.");
  }
  if (
    (status === "submitting" ||
      status === "reverted" ||
      status === "verified") &&
    error !== undefined
  ) {
    corrupt("A history attempt contains evidence that does not match its state.");
  }
  if (index === 0 && chunkStatus === "pending") {
    corrupt("A pending history chunk cannot contain attempts.");
  }

  return Object.freeze({
    id: readIdentifier(value.id, "History attempt id"),
    status,
    startedAt,
    updatedAt,
    hash,
    error,
    receipt,
  });
}

function parseRun(value: unknown): BatchJobRun {
  if (!isRecord(value)) corrupt("History run is invalid.");
  if (readInteger(value, "schemaVersion", 1) !== BATCH_JOB_SCHEMA_VERSION) {
    throw new BatchHistoryError(
      "unsupported_version",
      "This local history uses an unsupported run version.",
    );
  }
  const plan = parsePlan(value.plan);
  const id = readIdentifier(value.id, "History run id");
  const createdAt = readInteger(value, "createdAt");
  const updatedAt = readInteger(value, "updatedAt");
  const revision = readInteger(value, "revision");
  if (id !== plan.id || createdAt !== plan.createdAt || updatedAt < createdAt) {
    corrupt("History run identity or timestamps are inconsistent.");
  }

  const chunksValue = value.chunks;
  if (
    !Array.isArray(chunksValue) ||
    chunksValue.length !== plan.chunks.length
  ) {
    corrupt("History chunk count does not match its plan.");
  }

  let foundUnverified = false;
  let latestRecordedAt = createdAt;
  let expectedRevision = 0;
  const chunks = chunksValue.map((chunk, index): BatchJobChunkRun => {
    if (!isRecord(chunk)) corrupt(`History chunk ${index + 1} is invalid.`);
    const storedIndex = readInteger(chunk, "index");
    const statusValue = readString(chunk, "status", 32);
    if (
      storedIndex !== index ||
      !CHUNK_STATUSES.has(statusValue as BatchJobChunkStatus)
    ) {
      corrupt(`History chunk ${index + 1} metadata is invalid.`);
    }
    const status = statusValue as BatchJobChunkStatus;
    if (foundUnverified && status !== "pending") {
      corrupt("Only the first unverified history chunk may contain work.");
    }
    if (status !== "verified") foundUnverified = true;

    const digest = readHash(chunk.digest, `History chunk ${index + 1} digest`);
    if (digest.toLowerCase() !== plan.chunks[index].digest.toLowerCase()) {
      corrupt(`History chunk ${index + 1} integrity check failed.`);
    }
    if (!Array.isArray(chunk.attempts) || chunk.attempts.length > 50) {
      corrupt(`History chunk ${index + 1} attempts are invalid.`);
    }
    const attempts = chunk.attempts.map((attempt, attemptIndex) =>
      parseAttempt(attempt, status, attemptIndex),
    );
    const attemptIds = new Set<string>();
    for (const [attemptIndex, attempt] of attempts.entries()) {
      if (attemptIds.has(attempt.id)) {
        corrupt(`History chunk ${index + 1} has duplicate attempt ids.`);
      }
      attemptIds.add(attempt.id);
      if (
        attempt.startedAt < createdAt ||
        attempt.startedAt < latestRecordedAt
      ) {
        corrupt("History attempt timestamps do not preserve action order.");
      }
      if (
        attemptIndex < attempts.length - 1 &&
        attempt.status !== "failed" &&
        attempt.status !== "reverted"
      ) {
        corrupt("History contains a retry after a non-retryable attempt.");
      }
      expectedRevision +=
        attempt.status === "submitting"
          ? 1
          : attempt.status === "failed" || attempt.status === "submitted"
            ? 2
            : 3;
      latestRecordedAt = attempt.updatedAt;
    }
    const latestStatus = attempts.at(-1)?.status;
    if (
      (status === "pending" && attempts.length !== 0) ||
      (status !== "pending" && latestStatus !== status)
    ) {
      corrupt(`History chunk ${index + 1} state does not match its attempts.`);
    }
    return Object.freeze({
      index,
      digest,
      status,
      attempts: Object.freeze(attempts),
    });
  });

  if (updatedAt !== latestRecordedAt || revision !== expectedRevision) {
    corrupt("History run revision or timestamps do not match its attempts.");
  }

  return Object.freeze({
    schemaVersion: BATCH_JOB_SCHEMA_VERSION,
    id,
    plan,
    createdAt,
    updatedAt,
    revision,
    chunks: Object.freeze(chunks),
  });
}

export function serializeBatchHistory(runs: readonly BatchJobRun[]) {
  const envelope: StoredEnvelope = {
    schemaVersion: BATCH_HISTORY_SCHEMA_VERSION,
    runs: runs.map(toStoredRun),
  };
  return JSON.stringify(envelope);
}

export function parseBatchHistory(value: string): BatchJobRun[] {
  if (value.length > MAX_HISTORY_CHARACTERS) {
    throw new BatchHistoryError(
      "quota",
      "Local history exceeds the supported 3 MB application limit.",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    corrupt("Local history is not valid JSON.");
  }
  if (!isRecord(parsed)) corrupt("Local history envelope is invalid.");
  const version = readInteger(parsed, "schemaVersion", 1);
  if (version !== BATCH_HISTORY_SCHEMA_VERSION) {
    throw new BatchHistoryError(
      "unsupported_version",
      "This local history was written by an unsupported app version.",
    );
  }
  if (!Array.isArray(parsed.runs) || parsed.runs.length > 100) {
    corrupt("Local history run list is invalid.");
  }
  return parsed.runs.map(parseRun);
}

function retainedRuns(runs: readonly BatchJobRun[]) {
  const ordered = [...runs].sort((left, right) => right.updatedAt - left.updatedAt);
  const unfinished = ordered.filter((run) => selectActiveChunk(run));
  const completed = ordered.filter((run) => !selectActiveChunk(run));
  return [...unfinished, ...completed.slice(0, MAX_HISTORY_RUNS)]
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

export function saveBatchHistory(
  storage: StorageLike,
  runs: readonly BatchJobRun[],
): BatchJobRun[] {
  const retained = retainedRuns(runs);
  let serialized = serializeBatchHistory(retained);
  const mutable = [...retained];

  while (serialized.length > MAX_HISTORY_CHARACTERS) {
    const oldestCompletedIndex = mutable.findLastIndex(
      (run) => !selectActiveChunk(run),
    );
    if (oldestCompletedIndex < 0) {
      throw new BatchHistoryError(
        "quota",
        "Unfinished local runs exceed the 3 MB history budget. Export or resolve them before starting another run.",
      );
    }
    mutable.splice(oldestCompletedIndex, 1);
    serialized = serializeBatchHistory(mutable);
  }

  try {
    storage.setItem(BATCH_HISTORY_STORAGE_KEY, serialized);
  } catch {
    throw new BatchHistoryError(
      "quota",
      "The browser could not persist this checkpoint. No later batch was started.",
    );
  }
  return mutable;
}

export function loadBatchHistory(storage: StorageLike): BatchJobRun[] {
  let raw: string | null;
  try {
    raw = storage.getItem(BATCH_HISTORY_STORAGE_KEY);
  } catch {
    throw new BatchHistoryError(
      "unavailable",
      "Local history is unavailable in this browser context.",
    );
  }
  return raw ? parseBatchHistory(raw) : [];
}

export function clearBatchHistory(storage: StorageLike) {
  try {
    storage.removeItem(BATCH_HISTORY_STORAGE_KEY);
  } catch {
    throw new BatchHistoryError(
      "unavailable",
      "The browser could not clear local history.",
    );
  }
}

function leaseKey(runId: string) {
  if (
    runId.length < 1 ||
    runId.length > 128 ||
    !IDENTIFIER_PATTERN.test(runId)
  ) {
    throw new BatchHistoryError("corrupt", "Batch lease id is invalid.");
  }
  return LEASE_PREFIX + runId;
}

function readLease(storage: StorageLike, runId: string): StoredLease | null {
  const raw = storage.getItem(leaseKey(runId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.ownerId !== "string" ||
      !Number.isSafeInteger(parsed.expiresAt)
    ) {
      return null;
    }
    return {
      ownerId: parsed.ownerId,
      expiresAt: parsed.expiresAt as number,
    };
  } catch {
    return null;
  }
}

export function acquireBatchRunLease(
  storage: StorageLike,
  runId: string,
  ownerId: string,
  now = Date.now(),
  ttlMs = DEFAULT_LEASE_TTL_MS,
) {
  const key = leaseKey(runId);
  const current = readLease(storage, runId);
  if (current && current.ownerId !== ownerId && current.expiresAt > now) {
    return false;
  }
  const lease: StoredLease = { ownerId, expiresAt: now + ttlMs };
  storage.setItem(key, JSON.stringify(lease));
  const confirmed = readLease(storage, runId);
  return confirmed?.ownerId === ownerId && confirmed.expiresAt === lease.expiresAt;
}

export function renewBatchRunLease(
  storage: StorageLike,
  runId: string,
  ownerId: string,
  now = Date.now(),
  ttlMs = DEFAULT_LEASE_TTL_MS,
) {
  const current = readLease(storage, runId);
  if (!current || current.ownerId !== ownerId || current.expiresAt <= now) {
    return false;
  }
  storage.setItem(
    leaseKey(runId),
    JSON.stringify({ ownerId, expiresAt: now + ttlMs } satisfies StoredLease),
  );
  return true;
}

export function releaseBatchRunLease(
  storage: StorageLike,
  runId: string,
  ownerId: string,
) {
  const current = readLease(storage, runId);
  if (current?.ownerId === ownerId) {
    storage.removeItem(leaseKey(runId));
  }
}
