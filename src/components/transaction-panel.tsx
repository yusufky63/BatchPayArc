"use client";

import {
  ArrowUpRight,
  Check,
  CircleAlert,
  CircleCheckBig,
  CircleX,
  Copy,
  Download,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { formatUnits, type Hex } from "viem";

import { getTransactionUrl } from "@/lib/arc";
import { exportRecipientCsv } from "@/lib/csv";

export type TransactionStage =
  | "idle"
  | "preparing"
  | "signature"
  | "pending"
  | "verifying"
  | "success"
  | "error";

export type BatchResult = {
  hash: Hex;
  blockNumber: bigint;
  gasCost: bigint;
  totalAmount: bigint;
  verified: boolean;
  verificationMessage?: string;
  payments: Array<{
    recipient: string;
    amount: bigint;
  }>;
};

type TransactionPanelProps = {
  stage: TransactionStage;
  hash?: Hex;
  error?: string;
  result?: BatchResult;
  formatUsdc6: (value: bigint) => string;
  formatNativeUsdc: (value: bigint) => string;
  onReset: () => void;
  onRetry?: () => void;
};

const STEPS = [
  { key: "signature", label: "Wallet approval" },
  { key: "pending", label: "Onchain finality" },
  { key: "verifying", label: "Transfer proof" },
] as const;

function stepState(stage: TransactionStage, key: (typeof STEPS)[number]["key"]) {
  const order = { signature: 0, pending: 1, verifying: 2 };
  if (stage === "success") return "done";
  if (stage === "error") return "idle";
  if (!(stage in order)) return "idle";
  const active = order[stage as keyof typeof order];
  const current = order[key];
  if (current < active) return "done";
  if (current === active) return "active";
  return "idle";
}

function shortValue(value: string, head = 8, tail = 6) {
  return value.slice(0, head) + "…" + value.slice(-tail);
}

function exportBatchResult(result: BatchResult) {
  const csv = exportRecipientCsv(
    result.payments.map((payment) => ({
      recipient: payment.recipient,
      amount: formatUnits(payment.amount, 6),
    })),
  );
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "batchpayarc-" + result.hash.slice(2, 10) + ".csv";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function TransactionPanel({
  stage,
  hash,
  error,
  result,
  formatUsdc6,
  formatNativeUsdc,
  onReset,
  onRetry,
}: TransactionPanelProps) {
  const [copied, setCopied] = useState(false);

  async function copyHash() {
    if (!hash) return;
    await navigator.clipboard.writeText(hash);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  }

  if (stage === "idle" || stage === "preparing") return null;

  if (stage === "success" && result) {
    return (
      <section className="receipt" aria-labelledby="receipt-title" tabIndex={-1}>
        <div className="receipt__status">
          {result.verified ? (
            <CircleCheckBig size={38} strokeWidth={1.35} aria-hidden="true" />
          ) : (
            <CircleAlert size={38} strokeWidth={1.35} aria-hidden="true" />
          )}
          <div>
            <span className="micro-label">
              {result.verified
                ? "COMPLETE / VERIFIED"
                : "COMPLETE / REVIEW REQUIRED"}
            </span>
            <h2 id="receipt-title">
              {result.verified
                ? "Batch finalized onchain."
                : "Transaction succeeded; transfer proof is incomplete."}
            </h2>
          </div>
        </div>

        {!result.verified ? (
          <div className="receipt__warning" role="alert">
            <ShieldCheck size={18} aria-hidden="true" />
            <p>
              {result.verificationMessage ??
                "The receipt succeeded, but not every ERC-20 Transfer log matched."}{" "}
              Do not resend. Review the transaction in ArcScan first.
            </p>
          </div>
        ) : null}

        <div className="receipt__totals">
          <div>
            <span>Sent</span>
            <strong>{formatUsdc6(result.totalAmount)} USDC</strong>
          </div>
          <div>
            <span>Recipients</span>
            <strong>{result.payments.length}</strong>
          </div>
          <div>
            <span>Actual gas</span>
            <strong>{formatNativeUsdc(result.gasCost)} USDC</strong>
          </div>
          <div>
            <span>Block</span>
            <strong>#{result.blockNumber.toString()}</strong>
          </div>
        </div>

        <div className="receipt__ledger">
          {result.payments.map((payment, index) => (
            <div key={payment.recipient + "-" + index}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <code title={payment.recipient}>{shortValue(payment.recipient)}</code>
              <strong>{formatUsdc6(payment.amount)} USDC</strong>
              <Check size={15} aria-label="Transfer verified" />
            </div>
          ))}
        </div>

        <div className="receipt__hash">
          <span>Transaction hash</span>
          <button type="button" onClick={copyHash} title="Copy transaction hash">
            <code>{shortValue(result.hash, 14, 10)}</code>
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
        </div>

        <div className="receipt__actions">
          <button
            className="secondary-action"
            type="button"
            onClick={() => exportBatchResult(result)}
          >
            <Download size={17} />
            Export result CSV
          </button>
          <button className="secondary-action" type="button" onClick={onReset}>
            <RefreshCw size={17} />
            Create another batch
          </button>
          <a
            className="primary-link"
            href={getTransactionUrl(result.hash)}
            target="_blank"
            rel="noreferrer"
          >
            Open in ArcScan
            <ArrowUpRight size={18} />
          </a>
        </div>
      </section>
    );
  }

  if (stage === "error") {
    return (
      <section className="transaction-error" role="alert">
        <CircleX size={30} strokeWidth={1.5} aria-hidden="true" />
        <div>
          <span className="micro-label">TRANSACTION / STOPPED</span>
          <h2>The batch was not completed.</h2>
          <p>{error}</p>
          {hash ? (
            <a href={getTransactionUrl(hash)} target="_blank" rel="noreferrer">
              Review the hash in ArcScan <ArrowUpRight size={15} />
            </a>
          ) : onRetry ? (
            <button type="button" onClick={onRetry}>
              <RefreshCw size={15} /> Try again
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section
      className="transaction-progress"
      aria-live="polite"
      aria-label="Transaction status"
    >
      <div className="transaction-progress__lead">
        <LoaderCircle className="spin" size={28} aria-hidden="true" />
        <div>
          <span className="micro-label">TRANSACTION / LIVE</span>
          <h2>
            {stage === "signature"
              ? "Approve the request in your wallet."
              : stage === "pending"
                ? "Arc is finalizing the transaction."
                : "Verifying Transfer events."}
          </h2>
        </div>
      </div>

      <ol className="transaction-steps">
        {STEPS.map((step, index) => {
          const state = stepState(stage, step.key);
          return (
            <li className={"is-" + state} key={step.key}>
              <span>{state === "done" ? <Check size={14} /> : index + 1}</span>
              <small>{step.label}</small>
            </li>
          );
        })}
      </ol>

      {hash ? (
        <a
          className="transaction-progress__hash"
          href={getTransactionUrl(hash)}
          target="_blank"
          rel="noreferrer"
        >
          <code>{shortValue(hash, 14, 10)}</code>
          <ArrowUpRight size={16} />
        </a>
      ) : (
        <p className="transaction-progress__hint">
          If the wallet prompt is hidden, open your browser wallet extension.
        </p>
      )}
    </section>
  );
}
