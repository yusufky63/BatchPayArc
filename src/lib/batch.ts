import {
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  isAddress,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

import {
  ARC_CHAIN_ID,
  ERC20_TO_NATIVE_SCALE,
  MULTICALL3_FROM_ABI,
  MULTICALL3_FROM_ADDRESS,
  NATIVE_USDC_DECIMALS,
  USDC_ADDRESS,
  USDC_DECIMALS,
} from "./arc";

export const PAYMENT_DECIMALS = USDC_DECIMALS;
export const NATIVE_DECIMALS = NATIVE_USDC_DECIMALS;
export const MIN_PAYMENT_ROWS = 2;
export const MAX_PAYMENT_ROWS = 100;
export const MAX_VALIDATION_PAYMENT_ROWS = 2_000;
export const MAX_UINT256 = (1n << 256n) - 1n;
export const MAX_BATCH_PAYMENT_TOTAL =
  MAX_UINT256 * BigInt(MAX_PAYMENT_ROWS);
export const PAYMENT6_TO_NATIVE18_FACTOR = ERC20_TO_NATIVE_SCALE;
export const DEFAULT_GAS_BUFFER_BPS = 2_000n;
export const MAX_GAS_BUFFER_BPS = 100_000n;
export const MAX_AMOUNT_INPUT_LENGTH = 96;
export const MAX_ADDRESS_INPUT_LENGTH = 128;
export const MAX_RECEIPT_LOGS = 512;

const BASIS_POINTS = 10_000n;

export const ERC20_TRANSFER_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export const ERC20_TRANSFER_EVENT_ABI = [
  {
    type: "event",
    name: "Transfer",
    anonymous: false,
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ],
  },
] as const;

export const MULTICALL3_AGGREGATE3_ABI = MULTICALL3_FROM_ABI;

export interface PaymentRow {
  recipient: string;
  amount: string;
}

export interface ValidatedPayment {
  rowIndex: number;
  recipient: Address;
  amount: bigint;
}

export type BatchValidationErrorCode =
  | "too_few_rows"
  | "too_many_rows"
  | "invalid_recipient"
  | "zero_recipient"
  | "invalid_amount"
  | "non_positive_amount"
  | "too_many_decimals"
  | "amount_overflow";

export interface BatchValidationError {
  code: BatchValidationErrorCode;
  message: string;
  rowIndex?: number;
  field?: "recipient" | "amount";
}

export interface DuplicateRecipientWarning {
  code: "duplicate_recipient";
  message: string;
  recipient: Address;
  rowIndexes: number[];
}

export interface BatchValidationResult {
  isValid: boolean;
  payments: ValidatedPayment[];
  errors: BatchValidationError[];
  warnings: DuplicateRecipientWarning[];
  /** Sum of valid amount fields, including rows whose recipient is invalid. */
  totalAmount: bigint;
}

export interface ValidatePaymentRowsOptions {
  maxRows?: number;
}

export interface TransferCall {
  readonly target: Address;
  readonly allowFailure: false;
  readonly callData: Hex;
}

export interface BatchTransaction {
  readonly chainId: typeof ARC_CHAIN_ID;
  readonly to: Address;
  readonly data: Hex;
  readonly value: 0n;
  readonly calls: readonly TransferCall[];
}

export interface BatchBalanceInput {
  nativeBalance18: bigint;
  paymentTotal6: bigint;
  gasReserve18: bigint;
}

export interface BatchBalanceResult {
  isSufficient: boolean;
  paymentTotal18: bigint;
  requiredNative18: bigint;
  remainingNative18: bigint;
  shortfallNative18: bigint;
}

export interface ReceiptLogLike {
  address?: string | null;
  data?: Hex;
  topics?: readonly Hex[];
  logIndex?: number | null;
}

export interface DecodedUsdcTransfer {
  from: Address;
  to: Address;
  amount: bigint;
  logIndex: number | null;
}

export interface TransferMultiplicity {
  recipient: Address;
  amount: bigint;
  count: number;
}

export interface VerifyTransferReceiptInput {
  logs: readonly ReceiptLogLike[];
  usdcAddress: Address;
  sender: Address;
  payments: readonly Pick<ValidatedPayment, "recipient" | "amount">[];
  chainId?: number;
  transactionTo?: Address;
  transactionSender?: Address;
}

export interface TransferReceiptVerification {
  isValid: boolean;
  reason: "verified" | "transfer_mismatch" | "receipt_log_limit";
  message: string;
  expectedCount: number;
  actualCount: number;
  matchedCount: number;
  transfers: DecodedUsdcTransfer[];
  missing: TransferMultiplicity[];
  unexpected: TransferMultiplicity[];
}

export type BatchExecutionErrorReason =
  | "unsupported_chain"
  | "untrusted_contract"
  | "invalid_address"
  | "invalid_amount"
  | "invalid_batch_size"
  | "unsafe_calldata"
  | "invalid_balance"
  | "invalid_receipt"
  | "receipt_too_large";

export class BatchExecutionError extends Error {
  readonly name = "BatchExecutionError";

  constructor(
    readonly reason: BatchExecutionErrorReason,
    message: string,
  ) {
    super(message);
  }
}

type AmountParseResult =
  | { ok: true; amount: bigint }
  | {
      ok: false;
      code:
        | "invalid_amount"
        | "non_positive_amount"
        | "too_many_decimals"
        | "amount_overflow";
      message: string;
    };

function parsePaymentAmount(value: string): AmountParseResult {
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "invalid_amount",
      message: "Enter a valid USDC amount.",
    };
  }

  if (value.length > MAX_AMOUNT_INPUT_LENGTH) {
    return {
      ok: false,
      code: "amount_overflow",
      message: "Amount exceeds the uint256 limit.",
    };
  }

  const input = value.trim();

  if (/^-/.test(input)) {
    return {
      ok: false,
      code: "non_positive_amount",
      message: "Amount must be greater than zero.",
    };
  }

  const decimalMatch = /^(\d+)\.(\d+)$/.exec(input);
  if (decimalMatch && decimalMatch[2].length > PAYMENT_DECIMALS) {
    return {
      ok: false,
      code: "too_many_decimals",
      message: "Use no more than 6 decimal places.",
    };
  }

  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(input);
  if (!match) {
    return {
      ok: false,
      code: "invalid_amount",
      message: "Enter a valid USDC amount.",
    };
  }

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(PAYMENT_DECIMALS, "0"));

  if (whole > MAX_UINT256 / 1_000_000n) {
    return {
      ok: false,
      code: "amount_overflow",
      message: "Amount exceeds the uint256 limit.",
    };
  }

  const amount = whole * 1_000_000n + fraction;
  if (amount > MAX_UINT256) {
    return {
      ok: false,
      code: "amount_overflow",
      message: "Amount exceeds the uint256 limit.",
    };
  }
  if (amount === 0n) {
    return {
      ok: false,
      code: "non_positive_amount",
      message: "Amount must be greater than zero.",
    };
  }

  return { ok: true, amount };
}

function normalizeAddress(value: string): Address | null {
  if (
    typeof value !== "string" ||
    value.length > MAX_ADDRESS_INPUT_LENGTH
  ) {
    return null;
  }
  const address = value.trim();
  return isAddress(address) ? getAddress(address) : null;
}

function fail(
  reason: BatchExecutionErrorReason,
  message: string,
): never {
  throw new BatchExecutionError(reason, message);
}

function assertAddress(value: string, message: string): asserts value is Address {
  if (!isAddress(value)) fail("invalid_address", message);
}

function assertNonZeroAddress(value: string, message: string) {
  assertAddress(value, message);
  if (value.toLowerCase() === zeroAddress) fail("invalid_address", message);
}

function assertUint256(value: bigint, message: string) {
  if (typeof value !== "bigint" || value < 0n || value > MAX_UINT256) {
    fail("invalid_amount", message);
  }
}

function assertBatchSize(size: number) {
  if (size < MIN_PAYMENT_ROWS) {
    fail("invalid_batch_size", "Add at least two recipients.");
  }
  if (size > MAX_PAYMENT_ROWS) {
    fail("invalid_batch_size", "You can add up to 100 recipients.");
  }
}

function assertTrustedContract(
  actual: Address,
  expected: Address,
  label: string,
) {
  assertNonZeroAddress(actual, `Invalid ${label} address.`);
  if (!sameAddress(actual, expected)) {
    fail(
      "untrusted_contract",
      `${label} is not allowlisted for Arc Testnet.`,
    );
  }
}

export function assertArcBatchContext(input: {
  chainId: number;
  usdcAddress: Address;
  multicallAddress: Address;
}) {
  if (input.chainId !== ARC_CHAIN_ID) {
    fail("unsupported_chain", "Only Arc Testnet is supported.");
  }
  assertTrustedContract(input.usdcAddress, USDC_ADDRESS, "USDC contract");
  assertTrustedContract(
    input.multicallAddress,
    MULTICALL3_FROM_ADDRESS,
    "Multicall3From contract",
  );
}

function assertPayments(
  payments: readonly Pick<ValidatedPayment, "recipient" | "amount">[],
) {
  assertBatchSize(payments.length);
  for (const payment of payments) {
    assertNonZeroAddress(payment.recipient, "Invalid recipient address.");
    if (typeof payment.amount !== "bigint" || payment.amount <= 0n) {
      fail("invalid_amount", "Amount must be greater than zero.");
    }
    assertUint256(payment.amount, "Amount exceeds the uint256 limit.");
  }
}

export function validatePaymentRows(
  rows: readonly PaymentRow[],
  options: ValidatePaymentRowsOptions = {},
): BatchValidationResult {
  const maxRows = options.maxRows ?? MAX_PAYMENT_ROWS;
  if (
    !Number.isInteger(maxRows) ||
    maxRows < MIN_PAYMENT_ROWS ||
    maxRows > MAX_VALIDATION_PAYMENT_ROWS
  ) {
    fail(
      "invalid_batch_size",
      `Validation maxRows must be between ${MIN_PAYMENT_ROWS} and ${MAX_VALIDATION_PAYMENT_ROWS}.`,
    );
  }
  const errors: BatchValidationError[] = [];
  const payments: ValidatedPayment[] = [];
  const recipientsByAddress = new Map<
    string,
    { recipient: Address; rowIndexes: number[] }
  >();
  let totalAmount = 0n;

  if (rows.length < MIN_PAYMENT_ROWS) {
    errors.push({
      code: "too_few_rows",
      message: "Add at least two recipients.",
    });
  }
  if (rows.length > maxRows) {
    errors.push({
      code: "too_many_rows",
      message: `You can add up to ${maxRows.toLocaleString("en-US")} recipients.`,
    });
  }

  rows.slice(0, maxRows).forEach((row, rowIndex) => {
    const recipient = normalizeAddress(row.recipient);
    const amountResult = parsePaymentAmount(row.amount);

    if (!recipient) {
      errors.push({
        code: "invalid_recipient",
        field: "recipient",
        rowIndex,
        message: "Invalid recipient address.",
      });
    } else if (recipient.toLowerCase() === zeroAddress) {
      errors.push({
        code: "zero_recipient",
        field: "recipient",
        rowIndex,
        message: "The zero address cannot be a recipient.",
      });
    } else {
      const key = recipient.toLowerCase();
      const duplicate = recipientsByAddress.get(key);
      if (duplicate) duplicate.rowIndexes.push(rowIndex);
      else recipientsByAddress.set(key, { recipient, rowIndexes: [rowIndex] });
    }

    if (!amountResult.ok) {
      errors.push({
        code: amountResult.code,
        field: "amount",
        rowIndex,
        message: amountResult.message,
      });
    } else {
      totalAmount += amountResult.amount;
    }

    if (
      recipient &&
      recipient.toLowerCase() !== zeroAddress &&
      amountResult.ok
    ) {
      payments.push({
        rowIndex,
        recipient,
        amount: amountResult.amount,
      });
    }
  });

  const warnings = [...recipientsByAddress.values()]
    .filter(({ rowIndexes }) => rowIndexes.length > 1)
    .map(({ recipient, rowIndexes }) => ({
      code: "duplicate_recipient" as const,
      recipient,
      rowIndexes,
      message: `The same recipient appears in rows ${rowIndexes.map((index) => index + 1).join(", ")}.`,
    }));

  return {
    isValid: errors.length === 0,
    payments,
    errors,
    warnings,
    totalAmount,
  };
}

export function sumPaymentAmounts(
  payments: readonly Pick<ValidatedPayment, "amount">[],
): bigint {
  assertBatchSize(payments.length);
  return payments.reduce((total, payment) => {
    if (typeof payment.amount !== "bigint" || payment.amount <= 0n) {
      fail("invalid_amount", "Amount must be greater than zero.");
    }
    assertUint256(payment.amount, "Amount exceeds the uint256 limit.");
    return total + payment.amount;
  }, 0n);
}

export function encodeTransferCalldata(
  recipient: Address,
  amount: bigint,
): Hex {
  assertNonZeroAddress(recipient, "Invalid recipient address.");
  if (typeof amount !== "bigint" || amount <= 0n) {
    fail("invalid_amount", "Amount must be greater than zero.");
  }
  assertUint256(amount, "Amount exceeds the uint256 limit.");

  return encodeFunctionData({
    abi: ERC20_TRANSFER_ABI,
    functionName: "transfer",
    args: [recipient, amount],
  });
}

export function buildTransferCalls(
  payments: readonly Pick<ValidatedPayment, "recipient" | "amount">[],
  usdcAddress: Address,
): readonly TransferCall[] {
  assertTrustedContract(usdcAddress, USDC_ADDRESS, "USDC contract");
  assertPayments(payments);

  return Object.freeze(
    payments.map((payment) =>
      Object.freeze({
        target: USDC_ADDRESS,
        allowFailure: false as const,
        callData: encodeTransferCalldata(payment.recipient, payment.amount),
      }),
    ),
  );
}

export function assertSafeTransferCalls(
  calls: readonly TransferCall[],
): void {
  assertBatchSize(calls.length);

  for (const call of calls) {
    assertTrustedContract(call.target, USDC_ADDRESS, "USDC call target");
    if (call.allowFailure !== false) {
      fail("unsafe_calldata", "Every transfer must use allowFailure=false.");
    }

    if (
      typeof call.callData !== "string" ||
      !call.callData.startsWith("0x") ||
      call.callData.length !== 138
    ) {
      fail("unsafe_calldata", "Batch contains non-canonical transfer calldata.");
    }

    try {
      const decoded = decodeFunctionData({
        abi: ERC20_TRANSFER_ABI,
        data: call.callData,
      });
      const [recipient, amount] = decoded.args;
      const canonical = encodeTransferCalldata(recipient, amount);
      if (canonical.toLowerCase() !== call.callData.toLowerCase()) {
        fail(
          "unsafe_calldata",
          "Batch contains non-canonical transfer calldata.",
        );
      }
    } catch (error) {
      if (error instanceof BatchExecutionError) throw error;
      fail(
        "unsafe_calldata",
        "Only canonical USDC transfer(address,uint256) calls are allowed.",
      );
    }
  }
}

export function encodeAggregate3Calldata(
  calls: readonly TransferCall[],
): Hex {
  assertSafeTransferCalls(calls);
  return encodeFunctionData({
    abi: MULTICALL3_AGGREGATE3_ABI,
    functionName: "aggregate3",
    args: [calls],
  });
}

export function buildBatchTransaction(input: {
  payments: readonly Pick<ValidatedPayment, "recipient" | "amount">[];
  usdcAddress: Address;
  multicallAddress: Address;
  chainId?: number;
}): BatchTransaction {
  const chainId = input.chainId ?? ARC_CHAIN_ID;
  assertArcBatchContext({
    chainId,
    usdcAddress: input.usdcAddress,
    multicallAddress: input.multicallAddress,
  });

  const calls = buildTransferCalls(input.payments, input.usdcAddress);
  return Object.freeze({
    chainId: ARC_CHAIN_ID,
    to: MULTICALL3_FROM_ADDRESS,
    data: encodeAggregate3Calldata(calls),
    value: 0n,
    calls,
  });
}

export function payment6ToNative18(paymentAmount6: bigint): bigint {
  if (
    typeof paymentAmount6 !== "bigint" ||
    paymentAmount6 < 0n ||
    paymentAmount6 > MAX_BATCH_PAYMENT_TOTAL
  ) {
    fail("invalid_amount", "Payment total is outside the supported batch range.");
  }
  return paymentAmount6 * PAYMENT6_TO_NATIVE18_FACTOR;
}

export function calculateGasReserveNative18(
  gasLimit: bigint,
  feePerGas: bigint,
  bufferBps: bigint = DEFAULT_GAS_BUFFER_BPS,
): bigint {
  if (
    typeof gasLimit !== "bigint" ||
    typeof feePerGas !== "bigint" ||
    typeof bufferBps !== "bigint" ||
    gasLimit <= 0n ||
    feePerGas <= 0n ||
    gasLimit > MAX_UINT256 ||
    feePerGas > MAX_UINT256 ||
    bufferBps < 0n ||
    bufferBps > MAX_GAS_BUFFER_BPS
  ) {
    fail(
      "invalid_balance",
      `Gas inputs are outside the supported range; bufferBps must be between 0 and ${MAX_GAS_BUFFER_BPS}.`,
    );
  }

  const baseCost = gasLimit * feePerGas;
  const bufferedCost = baseCost * (BASIS_POINTS + bufferBps);
  const reserve = (bufferedCost + BASIS_POINTS - 1n) / BASIS_POINTS;
  if (reserve > MAX_UINT256) {
    fail("invalid_balance", "Gas reserve exceeds the uint256 limit.");
  }
  return reserve;
}

export function checkBatchBalance({
  nativeBalance18,
  paymentTotal6,
  gasReserve18,
}: BatchBalanceInput): BatchBalanceResult {
  if (
    typeof nativeBalance18 !== "bigint" ||
    typeof paymentTotal6 !== "bigint" ||
    typeof gasReserve18 !== "bigint" ||
    nativeBalance18 < 0n ||
    paymentTotal6 < 0n ||
    gasReserve18 < 0n ||
    nativeBalance18 > MAX_UINT256 ||
    gasReserve18 > MAX_UINT256 ||
    paymentTotal6 > MAX_BATCH_PAYMENT_TOTAL
  ) {
    fail(
      "invalid_balance",
      "Balance and reserve values must be valid unsigned uint256 values.",
    );
  }

  const paymentTotal18 = payment6ToNative18(paymentTotal6);
  const requiredNative18 = paymentTotal18 + gasReserve18;
  const remainingNative18 = nativeBalance18 - requiredNative18;

  return {
    isSufficient: remainingNative18 >= 0n,
    paymentTotal18,
    requiredNative18,
    remainingNative18,
    shortfallNative18: remainingNative18 < 0n ? -remainingNative18 : 0n,
  };
}

function sameAddress(left: string, right: string): boolean {
  return (
    typeof left === "string" &&
    typeof right === "string" &&
    left.toLowerCase() === right.toLowerCase()
  );
}

export function decodeUsdcTransfers(input: {
  logs: readonly ReceiptLogLike[];
  usdcAddress: Address;
  sender: Address;
  chainId?: number;
}): DecodedUsdcTransfer[] {
  if ((input.chainId ?? ARC_CHAIN_ID) !== ARC_CHAIN_ID) {
    fail("unsupported_chain", "Only Arc Testnet receipts are supported.");
  }
  assertTrustedContract(input.usdcAddress, USDC_ADDRESS, "USDC log emitter");
  assertNonZeroAddress(input.sender, "Invalid sender address.");
  if (input.logs.length > MAX_RECEIPT_LOGS) {
    fail(
      "receipt_too_large",
      `Receipt exceeds the ${MAX_RECEIPT_LOGS}-log verification limit.`,
    );
  }

  const transfers: DecodedUsdcTransfer[] = [];

  for (const log of input.logs) {
    if (
      !log.address ||
      !sameAddress(log.address, input.usdcAddress) ||
      !log.data ||
      log.data.length !== 66 ||
      log.topics?.length !== 3
    ) {
      continue;
    }

    try {
      const decoded = decodeEventLog({
        abi: ERC20_TRANSFER_EVENT_ABI,
        eventName: "Transfer",
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
        strict: true,
      });
      const { from, to, value } = decoded.args;

      if (!sameAddress(from, input.sender)) continue;

      transfers.push({
        from: getAddress(from),
        to: getAddress(to),
        amount: value,
        logIndex: log.logIndex ?? null,
      });
    } catch {
      // Ignore malformed logs and USDC events other than Transfer.
    }
  }

  return transfers;
}

interface MutableMultiplicity extends TransferMultiplicity {
  key: string;
}

function toMultiplicityMap(
  transfers: readonly { recipient: Address; amount: bigint }[],
): Map<string, MutableMultiplicity> {
  const map = new Map<string, MutableMultiplicity>();

  for (const transfer of transfers) {
    const recipient = getAddress(transfer.recipient);
    const key = `${recipient.toLowerCase()}:${transfer.amount}`;
    const current = map.get(key);
    if (current) current.count += 1;
    else map.set(key, { key, recipient, amount: transfer.amount, count: 1 });
  }

  return map;
}

export function verifyTransferReceipt({
  logs,
  usdcAddress,
  sender,
  payments,
  chainId = ARC_CHAIN_ID,
  transactionTo,
  transactionSender,
}: VerifyTransferReceiptInput): TransferReceiptVerification {
  if (transactionTo !== undefined) {
    assertTrustedContract(
      transactionTo,
      MULTICALL3_FROM_ADDRESS,
      "Receipt transaction target",
    );
  }
  if (transactionSender !== undefined) {
    assertNonZeroAddress(transactionSender, "Invalid receipt sender address.");
    if (!sameAddress(transactionSender, sender)) {
      fail(
        "invalid_receipt",
        "Receipt sender does not match the submitted wallet.",
      );
    }
  }
  assertPayments(payments);
  if (logs.length > MAX_RECEIPT_LOGS) {
    return {
      isValid: false,
      reason: "receipt_log_limit",
      message: `Receipt exceeds the ${MAX_RECEIPT_LOGS}-log verification limit. Inspect the transaction before retrying.`,
      expectedCount: payments.length,
      actualCount: 0,
      matchedCount: 0,
      transfers: [],
      missing: [...toMultiplicityMap(payments).values()].map(
        ({ recipient, amount, count }) => ({ recipient, amount, count }),
      ),
      unexpected: [],
    };
  }
  const transfers = decodeUsdcTransfers({
    logs,
    usdcAddress,
    sender,
    chainId,
  });
  const expected = toMultiplicityMap(payments);
  const actual = toMultiplicityMap(
    transfers.map((transfer) => ({
      recipient: transfer.to,
      amount: transfer.amount,
    })),
  );
  const missing: TransferMultiplicity[] = [];
  const unexpected: TransferMultiplicity[] = [];
  let matchedCount = 0;

  for (const [key, expectedEntry] of expected) {
    const actualCount = actual.get(key)?.count ?? 0;
    matchedCount += Math.min(expectedEntry.count, actualCount);
    if (expectedEntry.count > actualCount) {
      missing.push({
        recipient: expectedEntry.recipient,
        amount: expectedEntry.amount,
        count: expectedEntry.count - actualCount,
      });
    }
  }

  for (const [key, actualEntry] of actual) {
    const expectedCount = expected.get(key)?.count ?? 0;
    if (actualEntry.count > expectedCount) {
      unexpected.push({
        recipient: actualEntry.recipient,
        amount: actualEntry.amount,
        count: actualEntry.count - expectedCount,
      });
    }
  }

  const isValid = missing.length === 0 && unexpected.length === 0;
  return {
    isValid,
    reason: isValid ? "verified" : "transfer_mismatch",
    message: isValid
      ? "All USDC transfers were verified."
      : "Transfer logs do not match the payment list.",
    expectedCount: payments.length,
    actualCount: transfers.length,
    matchedCount,
    transfers,
    missing,
    unexpected,
  };
}
