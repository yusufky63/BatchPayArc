"use client";

import {
  ArrowUpRight,
  CircleAlert,
  Clock3,
  Database,
  Download,
  History,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import {
  selectActiveChunk,
  selectBatchJobProgress,
  type BatchJobChunkStatus,
  type BatchJobRun,
} from "@/lib/batch-job";
import { getTransactionUrl } from "@/lib/arc";
import { formatUsdc6 } from "@/lib/format";

type BatchHistoryPanelProps = {
  runs: readonly BatchJobRun[];
  connectedAddress?: string;
  chainId?: number;
  activeRunId?: string;
  protectedRunId?: string;
  pauseRequested?: boolean;
  storageReady: boolean;
  storageError?: string;
  onResume: (runId: string) => void;
  onPause: () => void;
  onRemove: (runId: string) => void;
  onClear: () => void;
  onExport: () => void;
};

const RETRYABLE_STATUSES = new Set<BatchJobChunkStatus>([
  "pending",
  "failed",
  "reverted",
]);

function shortValue(value: string, head = 6, tail = 4) {
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function formatHistoryDate(timestamp: number) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(timestamp);
}

function latestHash(run: BatchJobRun, chunkIndex: number) {
  return run.chunks[chunkIndex]?.attempts
    .slice()
    .reverse()
    .find((attempt) => attempt.hash)?.hash;
}

function statusLabel(status: BatchJobChunkStatus) {
  switch (status) {
    case "pending":
      return "Queued";
    case "submitting":
      return "Preparing";
    case "failed":
      return "Stopped";
    case "submitted":
      return "Pending";
    case "reverted":
      return "Reverted";
    case "needs_review":
      return "Review";
    case "verified":
      return "Settled";
  }
}

function runMessage(run: BatchJobRun) {
  const progress = selectBatchJobProgress(run);
  const active = selectActiveChunk(run);

  if (progress.isComplete) {
    return `${progress.totalChunks}/${progress.totalChunks} batches settled. All ${progress.totalRecipientCount.toLocaleString("en-US")} transfers were verified.`;
  }
  if (!active) return "No active batch.";

  const chunk = run.plan.chunks[active.index];
  const before = progress.verifiedChunks;
  const remainingAfterCurrent = Math.max(
    0,
    progress.remainingRecipientCount - chunk.payments.length,
  );

  if (active.status === "submitted") {
    return `Batch ${active.index + 1}/${progress.totalChunks} has a transaction hash but no reconciled receipt. Check it before any retry.`;
  }
  if (active.status === "needs_review") {
    return `Batch ${active.index + 1}/${progress.totalChunks} is final, but its transfer proof needs review. Do not resend it.`;
  }
  if (active.status === "submitting") {
    return `Batch ${active.index + 1}/${progress.totalChunks} stopped before its transaction hash was checkpointed. Do not retry until the wallet activity is reviewed.`;
  }
  if (active.status === "failed" || active.status === "reverted") {
    return `Batch ${active.index + 1}/${progress.totalChunks} stopped. ${before} ${before === 1 ? "batch is" : "batches are"} settled. Rows ${chunk.rowStart}–${chunk.rowEnd} were not sent; ${remainingAfterCurrent.toLocaleString("en-US")} later recipients were not attempted.`;
  }
  if (before > 0) {
    return `${before}/${progress.totalChunks} batches are settled. Resume at batch ${active.index + 1}, rows ${chunk.rowStart}–${chunk.rowEnd}.`;
  }
  return `${progress.totalChunks} sequential wallet approvals are planned; each batch is independently atomic.`;
}

function actionLabel(status: BatchJobChunkStatus) {
  if (status === "submitted") return "Reconcile receipt";
  if (status === "reverted") return "Retry reverted batch";
  if (status === "failed") return "Retry stopped batch";
  return "Resume run";
}

export function BatchHistoryPanel({
  runs,
  connectedAddress,
  chainId,
  activeRunId,
  protectedRunId,
  pauseRequested,
  storageReady,
  storageError,
  onResume,
  onPause,
  onRemove,
  onClear,
  onExport,
}: BatchHistoryPanelProps) {
  const [reviewedRunIds, setReviewedRunIds] = useState<Set<string>>(
    () => new Set(),
  );
  const orderedRuns = [...runs].sort((left, right) =>
    right.updatedAt - left.updatedAt,
  );
  return (
    <section className="history-panel" aria-labelledby="history-title">
      <div className="history-panel__head">
        <div>
          <span className="micro-label micro-label--mint">
            LOCAL / PAYMENT LEDGER
          </span>
          <h2 id="history-title">Transaction history</h2>
          <p>
            Runs are stored only in this browser and origin. Recipient addresses
            and amounts are local, but they are not encrypted.
          </p>
        </div>
        <History size={28} strokeWidth={1.35} aria-hidden="true" />
      </div>

      <div className="history-panel__tools">
        <span>
          <Database size={15} aria-hidden="true" />
          {storageReady ? "Local history active" : "Loading local history…"}
        </span>
        <div>
          <button
            type="button"
            onClick={onExport}
            disabled={!storageReady || Boolean(storageError) || runs.length === 0}
          >
            <Download size={15} aria-hidden="true" />
            Export history
          </button>
          <button
            type="button"
            onClick={onClear}
            disabled={!storageReady || (runs.length === 0 && !storageError)}
            title="Clear completed local history; unfinished checkpoints are kept"
          >
            <Trash2 size={15} aria-hidden="true" />
            {storageError ? "Clear local data" : "Clear completed"}
          </button>
        </div>
      </div>

      {storageError ? (
        <div className="history-panel__error" role="alert">
          <ShieldAlert size={18} aria-hidden="true" />
          <p>{storageError}</p>
        </div>
      ) : null}

      {orderedRuns.length === 0 ? (
        <div className="history-empty">
          <Clock3 size={24} strokeWidth={1.4} aria-hidden="true" />
          <div>
            <strong>No local runs yet.</strong>
            <p>Your first submitted batch will appear here with its progress.</p>
          </div>
        </div>
      ) : (
        <div className="history-runs">
          {orderedRuns.map((run) => {
            const progress = selectBatchJobProgress(run);
            const active = selectActiveChunk(run);
            const accountMatches = Boolean(
              connectedAddress &&
              connectedAddress.toLowerCase() === run.plan.sender.toLowerCase(),
            );
            const chainMatches = chainId === run.plan.chainId;
            const requiresPaymentReview = Boolean(
              active && RETRYABLE_STATUSES.has(active.status),
            );
            const paymentReviewed = reviewedRunIds.has(run.id);
            const canAct = Boolean(
              active &&
              accountMatches &&
              chainMatches &&
              storageReady &&
              !storageError &&
              (RETRYABLE_STATUSES.has(active.status) ||
                active.status === "submitted") &&
              (!requiresPaymentReview || paymentReviewed) &&
              !activeRunId,
            );
            const progressPercent = Math.round(
              (progress.verifiedChunks / progress.totalChunks) * 100,
            );

            return (
              <article
                className={
                  "history-run" +
                  (activeRunId === run.id ? " is-active" : "")
                }
                key={run.id}
              >
                <div className="history-run__summary">
                  <div>
                    <span className="history-run__status">
                      {progress.isComplete
                        ? "COMPLETE"
                        : statusLabel(active?.status ?? "pending").toUpperCase()}
                    </span>
                    <h3>
                      {progress.totalRecipientCount.toLocaleString("en-US")} recipients
                      <span> / {progress.totalChunks} batches</span>
                    </h3>
                    <p>{runMessage(run)}</p>
                  </div>
                  <div className="history-run__meta">
                    <time dateTime={new Date(run.createdAt).toISOString()}>
                      {formatHistoryDate(run.createdAt)}
                    </time>
                    <code title={run.plan.sender}>
                      {shortValue(run.plan.sender)}
                    </code>
                  </div>
                </div>

                <div className="history-run__progress">
                  <div
                    role="progressbar"
                    aria-label={`Run ${shortValue(run.plan.digest)} progress`}
                    aria-valuemin={0}
                    aria-valuemax={progress.totalChunks}
                    aria-valuenow={progress.verifiedChunks}
                    aria-valuetext={`${progress.verifiedChunks} of ${progress.totalChunks} batches settled`}
                  >
                    <span style={{ width: `${progressPercent}%` }} />
                  </div>
                  <p>
                    <strong>{progress.verifiedChunks}/{progress.totalChunks}</strong>
                    batches settled
                    <span>
                      {progress.settledRecipientCount.toLocaleString("en-US")} / {progress.totalRecipientCount.toLocaleString("en-US")} recipients
                    </span>
                  </p>
                </div>

                {!progress.isComplete && !accountMatches ? (
                  <div className="history-run__context" role="note">
                    <CircleAlert size={16} aria-hidden="true" />
                    Connect {shortValue(run.plan.sender)} to resume this run.
                  </div>
                ) : null}

                {!progress.isComplete && accountMatches && !chainMatches ? (
                  <div className="history-run__context" role="note">
                    <CircleAlert size={16} aria-hidden="true" />
                    Switch this wallet to Arc Testnet to resume the stored run.
                  </div>
                ) : null}

                {active?.status === "submitting" ? (
                  <div className="history-run__context" role="note">
                    <ShieldAlert size={16} aria-hidden="true" />
                    A wallet request may have been interrupted before its hash
                    was saved. Review wallet activity and ArcScan; this state is
                    intentionally not auto-retryable.
                  </div>
                ) : null}

                <details
                  className="history-run__details"
                  open={activeRunId === run.id ? true : undefined}
                >
                  <summary>View batch checkpoints</summary>
                  <ol className="history-chunks">
                    {run.chunks.map((chunkRun) => {
                      const chunkPlan = run.plan.chunks[chunkRun.index];
                      const hash = latestHash(run, chunkRun.index);
                      return (
                        <li className={`is-${chunkRun.status}`} key={chunkRun.digest}>
                          <span>{String(chunkRun.index + 1).padStart(2, "0")}</span>
                          <div>
                            <strong>Rows {chunkPlan.rowStart}–{chunkPlan.rowEnd}</strong>
                            <small>
                              {chunkPlan.payments.length} recipients · {formatUsdc6(chunkPlan.totalAmount)} USDC · {chunkRun.attempts.length} attempts
                            </small>
                          </div>
                          <em>{statusLabel(chunkRun.status)}</em>
                          {hash ? (
                            <a
                              href={getTransactionUrl(hash)}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open batch ${chunkRun.index + 1} in ArcScan`}
                            >
                              {shortValue(hash, 8, 5)}
                              <ArrowUpRight size={13} aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="history-chunks__empty">—</span>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </details>

                {active && requiresPaymentReview ? (
                  <div className="history-payment-review">
                    <details>
                      <summary>
                        Review batch {active.index + 1} payment snapshot · {formatUsdc6(run.plan.chunks[active.index].totalAmount)} USDC
                      </summary>
                      <div className="history-payment-review__identity">
                        <span>Immutable plan</span>
                        <code title={run.plan.digest}>{shortValue(run.plan.digest, 12, 8)}</code>
                      </div>
                      <ol>
                        {run.plan.chunks[active.index].payments.map((payment) => (
                          <li key={`${payment.rowIndex}-${payment.recipient}`}>
                            <span>{String(payment.rowIndex + 1).padStart(4, "0")}</span>
                            <code title={payment.recipient}>
                              {shortValue(payment.recipient, 10, 7)}
                            </code>
                            <strong>{formatUsdc6(payment.amount)} USDC</strong>
                          </li>
                        ))}
                      </ol>
                    </details>
                    <label>
                      <input
                        type="checkbox"
                        checked={paymentReviewed}
                        disabled={
                          !storageReady ||
                          Boolean(storageError) ||
                          !accountMatches ||
                          !chainMatches ||
                          Boolean(activeRunId)
                        }
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setReviewedRunIds((current) => {
                            const next = new Set(current);
                            if (checked) next.add(run.id);
                            else next.delete(run.id);
                            return next;
                          });
                        }}
                      />
                      <span>
                        I reviewed the stored recipients, amounts, and total for
                        this exact batch.
                      </span>
                    </label>
                  </div>
                ) : null}

                <div className="history-run__actions">
                  {activeRunId === run.id ? (
                    <button
                      className="history-run__resume"
                      type="button"
                      disabled={pauseRequested}
                      onClick={onPause}
                    >
                      <Pause size={16} aria-hidden="true" />
                      {pauseRequested
                        ? "Pausing after this batch…"
                        : "Pause after this batch"}
                    </button>
                  ) : null}
                  {active &&
                  (RETRYABLE_STATUSES.has(active.status) ||
                    active.status === "submitted") &&
                  activeRunId !== run.id ? (
                    <button
                      className="history-run__resume"
                      type="button"
                      disabled={!canAct}
                      onClick={() => {
                        setReviewedRunIds((current) => {
                          const next = new Set(current);
                          next.delete(run.id);
                          return next;
                        });
                        onResume(run.id);
                      }}
                    >
                      {active.status === "submitted" ? (
                        <RefreshCw size={16} aria-hidden="true" />
                      ) : (
                        <Play size={16} aria-hidden="true" />
                      )}
                      {actionLabel(active.status)}
                    </button>
                  ) : null}
                  {progress.isComplete ? (
                    <button
                      className="history-run__remove"
                      type="button"
                      disabled={protectedRunId === run.id}
                      title={
                        protectedRunId === run.id
                          ? "Create another run before removing this completion checkpoint."
                          : "Remove this completed local record"
                      }
                      onClick={() => onRemove(run.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                      Remove local record
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
