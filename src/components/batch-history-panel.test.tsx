import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { getAddress, type Address, type Hex } from "viem";

import { ARC_CHAIN_ID } from "@/lib/arc";
import {
  createBatchJobPlan,
  createBatchJobRun,
  reduceBatchJobRun,
  selectActiveChunk,
  validateBatchJobRows,
  type BatchJobChunkStatus,
  type BatchJobReceiptRecord,
  type BatchJobRun,
} from "@/lib/batch-job";

import { BatchHistoryPanel } from "./batch-history-panel";

const SENDER = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const HASH_A = `0x${"a".repeat(64)}` as Hex;

const VERIFIED_RECEIPT: BatchJobReceiptRecord = {
  blockNumber: 123n,
  gasUsed: 10n,
  effectiveGasPrice: 2n,
  verified: true,
};

function recipientAt(index: number): Address {
  return getAddress(`0x${BigInt(index + 1).toString(16).padStart(40, "0")}`);
}

function makeRun(count = 2, id = "job-history"): BatchJobRun {
  const validation = validateBatchJobRows(
    Array.from({ length: count }, (_, index) => ({
      recipient: recipientAt(index),
      amount: "1",
    })),
  );
  expect(validation.isValid).toBe(true);

  return createBatchJobRun(
    createBatchJobPlan({
      id,
      createdAt: 1_000,
      sender: SENDER,
      payments: validation.payments,
    }),
  );
}

function startAttempt(run: BatchJobRun, attemptId = "attempt-1") {
  const active = selectActiveChunk(run);
  expect(active).toBeDefined();
  return reduceBatchJobRun(run, {
    type: "start_attempt",
    chunkIndex: active!.index,
    attemptId,
    at: run.updatedAt + 1,
  });
}

function submitAttempt(
  run: BatchJobRun,
  attemptId = "attempt-1",
  hash = HASH_A,
) {
  const active = selectActiveChunk(run);
  expect(active).toBeDefined();
  return reduceBatchJobRun(run, {
    type: "submit_transaction",
    chunkIndex: active!.index,
    attemptId,
    hash,
    at: run.updatedAt + 1,
  });
}

function runAtStatus(
  status: Extract<
    BatchJobChunkStatus,
    "pending" | "submitting" | "failed" | "submitted" | "needs_review" | "verified"
  >,
) {
  const initial = makeRun();
  if (status === "pending") return initial;

  const submitting = startAttempt(initial);
  if (status === "submitting") return submitting;
  if (status === "failed") {
    return reduceBatchJobRun(submitting, {
      type: "fail_attempt",
      chunkIndex: 0,
      attemptId: "attempt-1",
      at: submitting.updatedAt + 1,
      error: "Wallet request was rejected.",
    });
  }

  const submitted = submitAttempt(submitting);
  if (status === "submitted") return submitted;
  if (status === "needs_review") {
    return reduceBatchJobRun(submitted, {
      type: "mark_needs_review",
      chunkIndex: 0,
      attemptId: "attempt-1",
      hash: HASH_A,
      at: submitted.updatedAt + 1,
      error: "Transfer proof requires review.",
      receipt: { ...VERIFIED_RECEIPT, verified: false },
    });
  }

  return reduceBatchJobRun(submitted, {
    type: "mark_verified",
    chunkIndex: 0,
    attemptId: "attempt-1",
    hash: HASH_A,
    at: submitted.updatedAt + 1,
    receipt: VERIFIED_RECEIPT,
  });
}

function verifyActiveChunk(
  run: BatchJobRun,
  attemptId: string,
  hash: Hex,
): BatchJobRun {
  const submitting = startAttempt(run, attemptId);
  const submitted = submitAttempt(submitting, attemptId, hash);
  const active = selectActiveChunk(submitted);
  expect(active).toBeDefined();
  return reduceBatchJobRun(submitted, {
    type: "mark_verified",
    chunkIndex: active!.index,
    attemptId,
    hash,
    at: submitted.updatedAt + 1,
    receipt: VERIFIED_RECEIPT,
  });
}

function renderHistory(
  run: BatchJobRun,
  overrides: Partial<ComponentProps<typeof BatchHistoryPanel>> = {},
) {
  const props: ComponentProps<typeof BatchHistoryPanel> = {
    runs: [run],
    connectedAddress: SENDER,
    chainId: ARC_CHAIN_ID,
    storageReady: true,
    onResume: vi.fn(),
    onPause: vi.fn(),
    onRemove: vi.fn(),
    onClear: vi.fn(),
    onExport: vi.fn(),
    ...overrides,
  };

  return { props, ...render(<BatchHistoryPanel {...props} />) };
}

describe("BatchHistoryPanel payment safety", () => {
  it("requires review of the immutable payment snapshot before a retryable batch resumes", () => {
    const run = runAtStatus("pending");
    const { props } = renderHistory(run);
    const resume = screen.getByRole("button", { name: "Resume run" });
    const review = screen.getByRole("checkbox", {
      name: /I reviewed the stored recipients, amounts, and total/i,
    });

    expect(resume).toBeDisabled();
    expect(review).not.toBeChecked();
    expect(
      screen.getByText(/Review batch 1 payment snapshot/i),
    ).toBeVisible();
    expect(screen.getByTitle(run.plan.digest)).toBeInTheDocument();
    expect(screen.getByTitle(run.plan.payments[0].recipient)).toBeInTheDocument();

    fireEvent.click(review);
    expect(resume).toBeEnabled();
    fireEvent.click(resume);

    expect(props.onResume).toHaveBeenCalledOnce();
    expect(props.onResume).toHaveBeenCalledWith(run.id);
  });

  it("allows submitted-hash receipt reconciliation without payment review", () => {
    const run = runAtStatus("submitted");
    const { props } = renderHistory(run);
    const reconcile = screen.getByRole("button", {
      name: "Reconcile receipt",
    });

    expect(reconcile).toBeEnabled();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(reconcile);

    expect(props.onResume).toHaveBeenCalledWith(run.id);
  });

  it.each(["submitting", "needs_review"] as const)(
    "does not offer a resend action for a %s checkpoint",
    (status) => {
      renderHistory(runAtStatus(status));

      expect(
        screen.queryByRole("button", {
          name: /resume|retry|reconcile/i,
        }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    },
  );

  it("disables resume and payment confirmation when local storage is unsafe", () => {
    const run = runAtStatus("pending");
    renderHistory(run, { storageError: "Local history is unreadable." });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Local history is unreadable.",
    );
    expect(screen.getByRole("button", { name: "Resume run" })).toBeDisabled();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });

  it("explains a wrong-chain resume block and keeps its controls disabled", () => {
    renderHistory(runAtStatus("pending"), { chainId: 1 });

    expect(
      screen.getByText("Switch this wallet to Arc Testnet to resume the stored run."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Resume run" })).toBeDisabled();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });

  it("exposes chunk-based progress with an accessible settled-recipient equivalent", () => {
    const run = verifyActiveChunk(makeRun(101), "attempt-1", HASH_A);
    renderHistory(run);
    const progressbar = screen.getByRole("progressbar");

    expect(progressbar).toHaveAttribute("aria-valuemin", "0");
    expect(progressbar).toHaveAttribute("aria-valuemax", "2");
    expect(progressbar).toHaveAttribute("aria-valuenow", "1");
    expect(progressbar).toHaveAttribute(
      "aria-valuetext",
      "1 of 2 batches settled",
    );
    expect(within(progressbar).getByText("", { selector: "span" })).toHaveStyle({
      width: "50%",
    });
    expect(screen.getByText("99 / 101 recipients")).toBeVisible();
  });

  it("does not allow the currently displayed completion checkpoint to be removed", () => {
    const run = runAtStatus("verified");
    const { props } = renderHistory(run, { protectedRunId: run.id });
    const remove = screen.getByRole("button", {
      name: "Remove local record",
    });

    expect(remove).toBeDisabled();
    expect(remove).toHaveAttribute(
      "title",
      "Create another run before removing this completion checkpoint.",
    );
    fireEvent.click(remove);
    expect(props.onRemove).not.toHaveBeenCalled();
  });
});
