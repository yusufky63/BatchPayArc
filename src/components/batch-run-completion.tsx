"use client";

import {
  CircleCheckBig,
  Download,
  History,
  RefreshCw,
} from "lucide-react";
import { formatUnits } from "viem";

import type { BatchJobRun } from "@/lib/batch-job";
import { exportRecipientCsv } from "@/lib/csv";

type BatchRunCompletionProps = {
  run: BatchJobRun;
  formatUsdc6: (value: bigint) => string;
  formatNativeUsdc: (value: bigint) => string;
  onReset: () => void;
};

function totalGasCost(run: BatchJobRun) {
  return run.chunks.reduce((total, chunk) => {
    const receipt = chunk.attempts.at(-1)?.receipt;
    return receipt
      ? total + receipt.gasUsed * receipt.effectiveGasPrice
      : total;
  }, 0n);
}

function exportCompletedRun(run: BatchJobRun) {
  const csv = exportRecipientCsv(
    run.plan.payments.map((payment) => ({
      recipient: payment.recipient,
      amount: formatUnits(payment.amount, 6),
    })),
  );
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `batchpayarc-run-${run.plan.digest.slice(2, 10)}.csv`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function BatchRunCompletion({
  run,
  formatUsdc6,
  formatNativeUsdc,
  onReset,
}: BatchRunCompletionProps) {
  const batchCount = run.plan.chunks.length;

  return (
    <section
      className="receipt batch-run-receipt"
      aria-labelledby="run-receipt-title"
      tabIndex={-1}
    >
      <div className="receipt__status">
        <CircleCheckBig size={38} strokeWidth={1.35} aria-hidden="true" />
        <div>
          <span className="micro-label">RUN / COMPLETE / VERIFIED</span>
          <h2 id="run-receipt-title">
            {batchCount} batches finalized.
          </h2>
          <p>
            Every transaction receipt and USDC Transfer log matched its stored
            checkpoint. The run cannot be submitted again until you create a
            new ledger.
          </p>
        </div>
      </div>

      <div className="receipt__totals">
        <div>
          <span>Sent</span>
          <strong>{formatUsdc6(run.plan.totalAmount)} USDC</strong>
        </div>
        <div>
          <span>Recipients</span>
          <strong>{run.plan.payments.length.toLocaleString("en-US")}</strong>
        </div>
        <div>
          <span>Transactions</span>
          <strong>{batchCount}</strong>
        </div>
        <div>
          <span>Total actual gas</span>
          <strong>{formatNativeUsdc(totalGasCost(run))} USDC</strong>
        </div>
      </div>

      <div className="receipt__actions">
        <button
          className="secondary-action"
          type="button"
          onClick={() => exportCompletedRun(run)}
        >
          <Download size={17} aria-hidden="true" />
          Export completed CSV
        </button>
        <a className="secondary-action" href="#history-title">
          <History size={17} aria-hidden="true" />
          Review checkpoints
        </a>
        <button className="primary-link" type="button" onClick={onReset}>
          <RefreshCw size={17} aria-hidden="true" />
          Create another run
        </button>
      </div>
    </section>
  );
}
