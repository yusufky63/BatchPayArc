import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getAddress, type Address, type Hex } from "viem";

import {
  createBatchJobPlan,
  createBatchJobRun,
  reduceBatchJobRun,
  selectActiveChunk,
  validateBatchJobRows,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "@/lib/batch-job";

import { BatchRunCompletion } from "./batch-run-completion";

const SENDER = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const HASH_A = `0x${"a".repeat(64)}` as Hex;
const HASH_B = `0x${"b".repeat(64)}` as Hex;

function recipientAt(index: number): Address {
  return getAddress(`0x${BigInt(index + 1).toString(16).padStart(40, "0")}`);
}

function makeRun(count: number): BatchJobRun {
  const validation = validateBatchJobRows(
    Array.from({ length: count }, (_, index) => ({
      recipient: recipientAt(index),
      amount: "1",
    })),
  );
  expect(validation.isValid).toBe(true);

  return createBatchJobRun(
    createBatchJobPlan({
      id: "job-complete",
      createdAt: 1_000,
      sender: SENDER,
      payments: validation.payments,
    }),
  );
}

function verifyActiveChunk(
  run: BatchJobRun,
  attemptId: string,
  hash: Hex,
  receipt: BatchJobReceiptRecord,
) {
  const active = selectActiveChunk(run);
  expect(active).toBeDefined();
  const submitting = reduceBatchJobRun(run, {
    type: "start_attempt",
    chunkIndex: active!.index,
    attemptId,
    at: run.updatedAt + 1,
  });
  const submitted = reduceBatchJobRun(submitting, {
    type: "submit_transaction",
    chunkIndex: active!.index,
    attemptId,
    hash,
    at: submitting.updatedAt + 1,
  });
  return reduceBatchJobRun(submitted, {
    type: "mark_verified",
    chunkIndex: active!.index,
    attemptId,
    hash,
    at: submitted.updatedAt + 1,
    receipt,
  });
}

function completedRun() {
  const firstReceipt: BatchJobReceiptRecord = {
    blockNumber: 10n,
    gasUsed: 10n,
    effectiveGasPrice: 2n,
    verified: true,
  };
  const secondReceipt: BatchJobReceiptRecord = {
    blockNumber: 11n,
    gasUsed: 20n,
    effectiveGasPrice: 3n,
    verified: true,
  };
  const firstVerified = verifyActiveChunk(
    makeRun(101),
    "attempt-1",
    HASH_A,
    firstReceipt,
  );
  return verifyActiveChunk(
    firstVerified,
    "attempt-2",
    HASH_B,
    secondReceipt,
  );
}

describe("BatchRunCompletion", () => {
  it("renders aggregate verified totals and requires an explicit reset for another run", () => {
    const run = completedRun();
    const onReset = vi.fn();
    const formatUsdc6 = vi.fn((value: bigint) => `usdc:${value}`);
    const formatNativeUsdc = vi.fn((value: bigint) => `native:${value}`);

    render(
      <BatchRunCompletion
        run={run}
        formatUsdc6={formatUsdc6}
        formatNativeUsdc={formatNativeUsdc}
        onReset={onReset}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "2 batches finalized." }),
    ).toBeVisible();
    expect(
      screen.getByText(/The run cannot be submitted again until you create a new ledger/i),
    ).toBeVisible();

    const sent = screen.getByText("Sent").parentElement!;
    const recipients = screen.getByText("Recipients").parentElement!;
    const transactions = screen.getByText("Transactions").parentElement!;
    const gas = screen.getByText("Total actual gas").parentElement!;

    expect(within(sent).getByText(`usdc:${run.plan.totalAmount} USDC`)).toBeVisible();
    expect(within(recipients).getByText("101")).toBeVisible();
    expect(within(transactions).getByText("2")).toBeVisible();
    expect(within(gas).getByText("native:80 USDC")).toBeVisible();
    expect(formatUsdc6).toHaveBeenCalledWith(run.plan.totalAmount);
    expect(formatNativeUsdc).toHaveBeenCalledWith(80n);
    expect(
      screen.getByRole("link", { name: "Review checkpoints" }),
    ).toHaveAttribute("href", "#history-title");

    fireEvent.click(
      screen.getByRole("button", { name: "Create another run" }),
    );
    expect(onReset).toHaveBeenCalledOnce();
  });
});
