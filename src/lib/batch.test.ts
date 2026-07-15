import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";

import {
  BatchExecutionError,
  ERC20_TRANSFER_ABI,
  MAX_ADDRESS_INPUT_LENGTH,
  MAX_AMOUNT_INPUT_LENGTH,
  MAX_GAS_BUFFER_BPS,
  MAX_PAYMENT_ROWS,
  MAX_RECEIPT_LOGS,
  MAX_UINT256,
  MULTICALL3_AGGREGATE3_ABI,
  assertArcBatchContext,
  assertSafeTransferCalls,
  buildBatchTransaction,
  buildTransferCalls,
  calculateGasReserveNative18,
  checkBatchBalance,
  decodeUsdcTransfers,
  encodeAggregate3Calldata,
  payment6ToNative18,
  validatePaymentRows,
  verifyTransferReceipt,
  type ReceiptLogLike,
  type TransferCall,
  type ValidatedPayment,
} from "./batch";

const ARC_CHAIN_ID = 5_042_002;
const USDC = "0x3600000000000000000000000000000000000000";
const MULTICALL = "0x522fAf9A91c41c443c66765030741e4AaCe147D0";
const SENDER = "0x1000000000000000000000000000000000000001";
const ALICE = "0x2000000000000000000000000000000000000002";
const BOB = "0x3000000000000000000000000000000000000003";
const OTHER_SENDER = "0x4000000000000000000000000000000000000004";
const UNTRUSTED = "0x5000000000000000000000000000000000000005";
const SYSTEM_EMITTER = "0xfffffffffffffffffffffffffffffffffffffffe";

function validRows() {
  return [
    { recipient: ALICE, amount: "12.345678" },
    { recipient: BOB, amount: "0.000001" },
  ];
}

function makePayments(count: number): ValidatedPayment[] {
  return Array.from({ length: count }, (_, index) => ({
    rowIndex: index,
    recipient: `0x${(index + 1).toString(16).padStart(40, "0")}` as Address,
    amount: BigInt(index + 1),
  }));
}

function transferLog({
  emitter = USDC,
  from = SENDER,
  to,
  value,
  logIndex = 0,
}: {
  emitter?: Address;
  from?: Address;
  to: Address;
  value: bigint;
  logIndex?: number;
}): ReceiptLogLike {
  return {
    address: emitter,
    topics: encodeEventTopics({
      abi: [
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
      ] as const,
      eventName: "Transfer",
      args: { from, to },
    }) as readonly Hex[],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
    logIndex,
  };
}

function expectExecutionReason(
  action: () => unknown,
  reason: BatchExecutionError["reason"],
) {
  try {
    action();
    throw new Error("Expected BatchExecutionError");
  } catch (error) {
    expect(error).toBeInstanceOf(BatchExecutionError);
    expect((error as BatchExecutionError).reason).toBe(reason);
  }
}

describe("validatePaymentRows", () => {
  it("enforces the 2–100 row bounds", () => {
    const tooFew = validatePaymentRows([validRows()[0]]);
    const maximum = validatePaymentRows(
      makePayments(MAX_PAYMENT_ROWS).map((payment) => ({
        recipient: payment.recipient,
        amount: "1",
      })),
    );
    const tooMany = validatePaymentRows(
      makePayments(MAX_PAYMENT_ROWS + 1).map((payment) => ({
        recipient: payment.recipient,
        amount: "1",
      })),
    );

    expect(tooFew.errors).toContainEqual({
      code: "too_few_rows",
      message: "Add at least two recipients.",
    });
    expect(maximum.isValid).toBe(true);
    expect(maximum.payments).toHaveLength(100);
    expect(tooMany.errors).toContainEqual({
      code: "too_many_rows",
      message: "You can add up to 100 recipients.",
    });
    expect(tooMany.payments).toHaveLength(100);
  });

  it("reports invalid EVM and zero addresses with row indexes", () => {
    const result = validatePaymentRows([
      { recipient: "0x123", amount: "1" },
      {
        recipient: "0x0000000000000000000000000000000000000000",
        amount: "2",
      },
    ]);

    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "invalid_recipient",
          rowIndex: 0,
          message: "Invalid recipient address.",
        }),
        expect.objectContaining({
          code: "zero_recipient",
          rowIndex: 1,
          message: "The zero address cannot be a recipient.",
        }),
      ]),
    );
  });

  it.each([
    ["0", "non_positive_amount", "Amount must be greater than zero."],
    ["-1", "non_positive_amount", "Amount must be greater than zero."],
    ["1.0000001", "too_many_decimals", "Use no more than 6 decimal places."],
    ["1e3", "invalid_amount", "Enter a valid USDC amount."],
  ])("rejects the %s amount", (amount, code, message) => {
    const result = validatePaymentRows([
      { recipient: ALICE, amount },
      { recipient: BOB, amount: "1" },
    ]);

    expect(result.errors).toContainEqual(
      expect.objectContaining({ code, rowIndex: 0, message }),
    );
  });

  it("enforces the exact 6-decimal uint256 boundary", () => {
    const whole = MAX_UINT256 / 1_000_000n;
    const fraction = (MAX_UINT256 % 1_000_000n)
      .toString()
      .padStart(6, "0");
    const maximum = `${whole}.${fraction}`;
    const overflow = `${whole + 1n}.000000`;

    const atLimit = validatePaymentRows([
      { recipient: ALICE, amount: maximum },
      { recipient: BOB, amount: "0.000001" },
    ]);
    const overLimit = validatePaymentRows([
      { recipient: ALICE, amount: overflow },
      { recipient: BOB, amount: "1" },
    ]);

    expect(atLimit.payments[0].amount).toBe(MAX_UINT256);
    expect(
      overLimit.errors.some((error) => error.code === "amount_overflow"),
    ).toBe(true);
  });

  it("rejects oversized amount strings before bigint parsing", () => {
    const result = validatePaymentRows([
      { recipient: ALICE, amount: "0".repeat(MAX_AMOUNT_INPUT_LENGTH + 1) },
      { recipient: BOB, amount: "1" },
    ]);

    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: "amount_overflow",
        rowIndex: 0,
        message: "Amount exceeds the uint256 limit.",
      }),
    );
  });

  it("rejects oversized address strings before address normalization", () => {
    const result = validatePaymentRows([
      { recipient: "a".repeat(MAX_ADDRESS_INPUT_LENGTH + 1), amount: "1" },
      { recipient: BOB, amount: "1" },
    ]);

    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: "invalid_recipient",
        rowIndex: 0,
        message: "Invalid recipient address.",
      }),
    );
  });

  it("warns about duplicate recipients case-insensitively with row indexes", () => {
    const lower = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const checksum = getAddress(lower);
    const result = validatePaymentRows([
      { recipient: lower, amount: "1" },
      { recipient: BOB, amount: "2" },
      { recipient: checksum, amount: "3" },
    ]);

    expect(result.isValid).toBe(true);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "duplicate_recipient",
        recipient: checksum,
        rowIndexes: [0, 2],
        message: "The same recipient appears in rows 1, 3.",
      }),
    ]);
  });

  it("sums 6-decimal amounts as bigint values", () => {
    const result = validatePaymentRows(validRows());

    expect(result.isValid).toBe(true);
    expect(result.totalAmount).toBe(12_345_679n);
    expect(result.payments.map((payment) => payment.amount)).toEqual([
      12_345_678n,
      1n,
    ]);
  });
});

describe("allowlisted calldata construction", () => {
  const payments: ValidatedPayment[] = [
    { rowIndex: 0, recipient: ALICE, amount: 1_250_000n },
    { rowIndex: 1, recipient: BOB, amount: 2n },
  ];

  it("builds canonical USDC transfers with atomic failure semantics", () => {
    const calls = buildTransferCalls(payments, USDC);
    const decoded = decodeFunctionData({
      abi: ERC20_TRANSFER_ABI,
      data: calls[0].callData,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].target).toBe(getAddress(USDC));
    expect(calls.every((call) => call.allowFailure === false)).toBe(true);
    expect(Object.isFrozen(calls)).toBe(true);
    expect(Object.isFrozen(calls[0])).toBe(true);
    expect(decoded).toMatchObject({
      functionName: "transfer",
      args: [ALICE, 1_250_000n],
    });
  });

  it("builds a zero-value Arc Testnet aggregate3 transaction", () => {
    const transaction = buildBatchTransaction({
      payments,
      usdcAddress: USDC,
      multicallAddress: MULTICALL,
      chainId: ARC_CHAIN_ID,
    });
    const decoded = decodeFunctionData({
      abi: MULTICALL3_AGGREGATE3_ABI,
      data: transaction.data,
    });

    expect(transaction.chainId).toBe(ARC_CHAIN_ID);
    expect(transaction.to).toBe(getAddress(MULTICALL));
    expect(transaction.value).toBe(0n);
    expect(Object.isFrozen(transaction)).toBe(true);
    expect(MULTICALL3_AGGREGATE3_ABI[0].stateMutability).toBe("nonpayable");
    expect(transaction.data.slice(0, 10)).toBe("0x82ad56cb");
    expect(decoded.functionName).toBe("aggregate3");
    expect(decoded.args[0]).toHaveLength(2);
  });

  it("rejects unsupported chains and untrusted contracts", () => {
    expectExecutionReason(
      () =>
        assertArcBatchContext({
          chainId: 1,
          usdcAddress: USDC,
          multicallAddress: MULTICALL,
        }),
      "unsupported_chain",
    );
    expectExecutionReason(
      () => buildTransferCalls(payments, UNTRUSTED),
      "untrusted_contract",
    );
    expectExecutionReason(
      () =>
        buildBatchTransaction({
          payments,
          usdcAddress: USDC,
          multicallAddress: UNTRUSTED,
        }),
      "untrusted_contract",
    );
  });

  it("rejects approval and arbitrary calldata injection", () => {
    const approvalCall = {
      target: USDC,
      allowFailure: false,
      callData: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [UNTRUSTED, MAX_UINT256],
      }),
    } as TransferCall;

    expectExecutionReason(
      () => encodeAggregate3Calldata([approvalCall, approvalCall]),
      "unsafe_calldata",
    );
  });

  it("rejects non-atomic or untrusted transfer calls", () => {
    const safeCalls = buildTransferCalls(payments, USDC);
    const nonAtomic = {
      ...safeCalls[0],
      allowFailure: true,
    } as unknown as TransferCall;
    const wrongTarget = {
      ...safeCalls[0],
      target: UNTRUSTED,
    } as TransferCall;

    expectExecutionReason(
      () => assertSafeTransferCalls([nonAtomic, safeCalls[1]]),
      "unsafe_calldata",
    );
    expectExecutionReason(
      () => assertSafeTransferCalls([wrongTarget, safeCalls[1]]),
      "untrusted_contract",
    );
  });

  it("supports at most 100 generated subcalls", () => {
    expect(buildTransferCalls(makePayments(100), USDC)).toHaveLength(100);
    expectExecutionReason(
      () => buildTransferCalls(makePayments(101), USDC),
      "invalid_batch_size",
    );
  });
});

describe("native USDC accounting and gas reserve", () => {
  it("converts payment6 values to native18 exactly", () => {
    expect(payment6ToNative18(1_250_001n)).toBe(1_250_001_000_000_000_000n);
  });

  it("adds a basis-point gas buffer and rounds up", () => {
    expect(calculateGasReserveNative18(3n, 1n, 2_500n)).toBe(4n);
    expect(calculateGasReserveNative18(100n, 2n, 2_500n)).toBe(250n);
  });

  it("rejects zero or negative gas inputs", () => {
    expectExecutionReason(
      () => calculateGasReserveNative18(0n, 1n),
      "invalid_balance",
    );
    expectExecutionReason(
      () => calculateGasReserveNative18(1n, -1n),
      "invalid_balance",
    );
    expectExecutionReason(
      () => calculateGasReserveNative18(1n, 1n, MAX_GAS_BUFFER_BPS + 1n),
      "invalid_balance",
    );
  });

  it("converts aggregate totals larger than one uint256 without a row-count cap", () => {
    const aggregate = MAX_UINT256 * 200n;

    expect(payment6ToNative18(aggregate)).toBe(
      aggregate * 1_000_000_000_000n,
    );
  });

  it("compares payment18 plus gas18 against the shared native balance", () => {
    const exact = checkBatchBalance({
      nativeBalance18: 2_000_000_000_000n + 500n,
      paymentTotal6: 2n,
      gasReserve18: 500n,
    });
    const insufficient = checkBatchBalance({
      nativeBalance18: 2_000_000_000_499n,
      paymentTotal6: 2n,
      gasReserve18: 500n,
    });

    expect(exact).toMatchObject({
      isSufficient: true,
      requiredNative18: 2_000_000_000_500n,
      remainingNative18: 0n,
    });
    expect(insufficient).toMatchObject({
      isSufficient: false,
      remainingNative18: -1n,
      shortfallNative18: 1n,
    });
  });
});

describe("receipt Transfer verification", () => {
  const duplicatePayments = [
    { recipient: ALICE, amount: 5_000_000n },
    { recipient: ALICE, amount: 5_000_000n },
  ] as const;

  it("counts only the allowlisted USDC emitter and expected sender", () => {
    const logs: ReceiptLogLike[] = [
      transferLog({ to: ALICE, value: 5_000_000n, logIndex: 0 }),
      transferLog({ to: ALICE, value: 5_000_000n, logIndex: 1 }),
      transferLog({
        emitter: SYSTEM_EMITTER,
        to: ALICE,
        value: 5_000_000n * 10n ** 12n,
        logIndex: 2,
      }),
      transferLog({
        from: OTHER_SENDER,
        to: ALICE,
        value: 5_000_000n,
        logIndex: 3,
      }),
      {
        address: USDC,
        topics: ["0xdeadbeef" as Hex],
        data: "0x",
        logIndex: 4,
      },
    ];

    const result = verifyTransferReceipt({
      logs,
      usdcAddress: USDC,
      sender: SENDER,
      payments: duplicatePayments,
      chainId: ARC_CHAIN_ID,
      transactionTo: MULTICALL,
    });

    expect(result).toMatchObject({
      isValid: true,
      reason: "verified",
      message: "All USDC transfers were verified.",
      expectedCount: 2,
      actualCount: 2,
      matchedCount: 2,
      missing: [],
      unexpected: [],
    });
    expect(result.transfers.map((transfer) => transfer.logIndex)).toEqual([
      0, 1,
    ]);
  });

  it("verifies duplicate payments as an exact multiset", () => {
    const missingDuplicate = verifyTransferReceipt({
      logs: [transferLog({ to: ALICE, value: 5_000_000n })],
      usdcAddress: USDC,
      sender: SENDER,
      payments: duplicatePayments,
    });
    const extraDuplicate = verifyTransferReceipt({
      logs: [
        transferLog({ to: ALICE, value: 5_000_000n }),
        transferLog({ to: ALICE, value: 5_000_000n }),
        transferLog({ to: ALICE, value: 5_000_000n }),
      ],
      usdcAddress: USDC,
      sender: SENDER,
      payments: duplicatePayments,
    });

    expect(missingDuplicate.isValid).toBe(false);
    expect(missingDuplicate.reason).toBe("transfer_mismatch");
    expect(missingDuplicate.message).toBe(
      "Transfer logs do not match the payment list.",
    );
    expect(missingDuplicate.missing).toEqual([
      { recipient: ALICE, amount: 5_000_000n, count: 1 },
    ]);
    expect(extraDuplicate.isValid).toBe(false);
    expect(extraDuplicate.unexpected).toEqual([
      { recipient: ALICE, amount: 5_000_000n, count: 1 },
    ]);
  });

  it("rejects the wrong chain, emitter, target, receipt sender, or zero sender", () => {
    const logs = [
      transferLog({ to: ALICE, value: 5_000_000n }),
      transferLog({ to: ALICE, value: 5_000_000n }),
    ];

    expectExecutionReason(
      () =>
        verifyTransferReceipt({
          logs,
          usdcAddress: USDC,
          sender: SENDER,
          payments: duplicatePayments,
          chainId: 1,
        }),
      "unsupported_chain",
    );
    expectExecutionReason(
      () =>
        verifyTransferReceipt({
          logs,
          usdcAddress: UNTRUSTED,
          sender: SENDER,
          payments: duplicatePayments,
        }),
      "untrusted_contract",
    );
    expectExecutionReason(
      () =>
        verifyTransferReceipt({
          logs,
          usdcAddress: USDC,
          sender: SENDER,
          payments: duplicatePayments,
          transactionSender: OTHER_SENDER,
        }),
      "invalid_receipt",
    );
    expectExecutionReason(
      () =>
        verifyTransferReceipt({
          logs,
          usdcAddress: USDC,
          sender: SENDER,
          payments: duplicatePayments,
          transactionTo: UNTRUSTED,
        }),
      "untrusted_contract",
    );
    expectExecutionReason(
      () =>
        verifyTransferReceipt({
          logs,
          usdcAddress: USDC,
          sender: "0x0000000000000000000000000000000000000000",
          payments: duplicatePayments,
        }),
      "invalid_address",
    );
  });

  it("bounds receipt processing and returns an unverified result safely", () => {
    const logs = Array.from(
      { length: MAX_RECEIPT_LOGS + 1 },
      (_, logIndex) => transferLog({ to: ALICE, value: 5_000_000n, logIndex }),
    );

    const result = verifyTransferReceipt({
      logs,
      usdcAddress: USDC,
      sender: SENDER,
      payments: duplicatePayments,
    });

    expect(result).toMatchObject({
      isValid: false,
      reason: "receipt_log_limit",
      expectedCount: 2,
      actualCount: 0,
      matchedCount: 0,
    });
    expect(result.missing).toEqual([
      { recipient: ALICE, amount: 5_000_000n, count: 2 },
    ]);
    expectExecutionReason(
      () => decodeUsdcTransfers({ logs, usdcAddress: USDC, sender: SENDER }),
      "receipt_too_large",
    );
  });
});
