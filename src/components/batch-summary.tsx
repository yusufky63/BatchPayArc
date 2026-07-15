"use client";

import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Gauge,
  Layers3,
  LockKeyhole,
  LoaderCircle,
} from "lucide-react";

import { MAX_PAYMENT_ROWS } from "@/lib/batch";

type BatchSummaryProps = {
  recipientCount: number;
  batchCount: number;
  total: string;
  gasEstimate?: string;
  balance?: string;
  remaining?: string;
  isEstimating?: boolean;
  previewError?: string;
  duplicateMessage?: string;
  duplicateConfirmed: boolean;
  actionLabel: string;
  actionDisabled?: boolean;
  actionBusy?: boolean;
  onDuplicateConfirmed: (checked: boolean) => void;
  onAction: () => void;
};

export function BatchSummary({
  recipientCount,
  batchCount,
  total,
  gasEstimate,
  balance,
  remaining,
  isEstimating,
  previewError,
  duplicateMessage,
  duplicateConfirmed,
  actionLabel,
  actionDisabled,
  actionBusy,
  onDuplicateConfirmed,
  onAction,
}: BatchSummaryProps) {
  const safeRecipientCount =
    typeof recipientCount === "number" &&
    Number.isSafeInteger(recipientCount) &&
    recipientCount >= 0
      ? recipientCount
      : 0;
  const derivedBatchCount = Math.max(
    1,
    Math.ceil(safeRecipientCount / MAX_PAYMENT_ROWS),
  );
  const safeBatchCount =
    typeof batchCount === "number" &&
    Number.isSafeInteger(batchCount) &&
    batchCount > 0
      ? batchCount
      : derivedBatchCount;

  return (
    <aside className="summary-card" aria-label="Batch summary">
      <div className="summary-card__index" aria-hidden="true">
        02
      </div>
      <div className="summary-card__head">
        <span className="micro-label micro-label--mint">BATCH / SUMMARY</span>
        <Layers3 size={20} strokeWidth={1.6} aria-hidden="true" />
      </div>

      <div className="summary-total">
        <span>Payment total</span>
        <div>
          <strong>{total}</strong>
          <small>USDC</small>
        </div>
      </div>

      <dl className="summary-ledger">
        <div>
          <dt>Recipients</dt>
          <dd>{safeRecipientCount.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Transactions</dt>
          <dd>{String(safeBatchCount).padStart(2, "0")}</dd>
        </div>
        <div>
          <dt>
            {safeBatchCount > 1 ? "Next batch gas" : "Estimated gas"}
            <span title="Arc gas fees are paid in USDC">
              <Gauge size={13} aria-hidden="true" />
            </span>
          </dt>
          <dd className={isEstimating ? "is-loading" : undefined}>
            {isEstimating ? (
              <LoaderCircle className="spin" size={16} aria-label="Estimating" />
            ) : gasEstimate ? (
              `${gasEstimate} USDC`
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt>Wallet balance</dt>
          <dd>{balance ? `${balance} USDC` : "—"}</dd>
        </div>
        <div>
          <dt>
            {safeBatchCount > 1
              ? "After payments + next gas"
              : "After transaction"}
          </dt>
          <dd>{remaining ? `≈ ${remaining} USDC` : "—"}</dd>
        </div>
      </dl>

      {previewError ? (
        <div className="summary-alert summary-alert--error" role="alert">
          <CircleAlert size={17} aria-hidden="true" />
          <span>{previewError}</span>
        </div>
      ) : null}

      {duplicateMessage ? (
        <label className="duplicate-confirm">
          <input
            type="checkbox"
            checked={duplicateConfirmed}
            onChange={(event) => onDuplicateConfirmed(event.target.checked)}
          />
          <span className="duplicate-confirm__box" aria-hidden="true">
            <Check size={13} />
          </span>
          <span>
            <strong>The same address appears more than once.</strong>
            {duplicateMessage} I understand that each row is a separate transfer.
          </span>
        </label>
      ) : null}

      <div className="atomic-note">
        <LockKeyhole size={17} strokeWidth={1.7} aria-hidden="true" />
        <p>
          <strong>
            {safeBatchCount > 1 ? "Per-batch atomicity" : "Atomic execution"}
          </strong>
          {safeBatchCount > 1
            ? " Each transaction is atomic. Earlier settled batches are not rolled back if a later batch stops."
            : " If one transfer fails, the entire batch reverts."}
        </p>
      </div>

      <button
        className="submit-batch"
        type="button"
        disabled={actionDisabled || actionBusy}
        onClick={onAction}
      >
        <span>{actionLabel}</span>
        {actionBusy ? (
          <LoaderCircle className="spin" size={19} aria-hidden="true" />
        ) : (
          <ArrowUpRight size={20} aria-hidden="true" />
        )}
      </button>

      <p className="summary-footnote">
        {safeBatchCount.toLocaleString("en-US")} wallet {safeBatchCount === 1 ? "approval" : "approvals"} · {safeBatchCount.toLocaleString("en-US")} onchain {safeBatchCount === 1 ? "transaction" : "transactions"} · Local checkpoints
        {safeBatchCount > 1
          ? " · Gas and balance are rechecked before every transaction"
          : ""}
      </p>
    </aside>
  );
}
