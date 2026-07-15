"use client";

import {
  ArrowUpRight,
  CircleAlert,
  CircleDot,
  Globe2,
  Shield,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { erc20Abi } from "viem";
import {
  useConnect,
  useConnection,
  useReadContract,
  useSwitchChain,
} from "wagmi";

import { BatchHistoryPanel } from "@/components/batch-history-panel";
import { BatchRunCompletion } from "@/components/batch-run-completion";
import { BatchSummary } from "@/components/batch-summary";
import { CsvControls } from "@/components/csv-controls";
import {
  RecipientList,
  type RecipientDraft,
  type RecipientFieldErrors,
} from "@/components/recipient-list";
import { TransactionPanel } from "@/components/transaction-panel";
import { WalletControl } from "@/components/wallet-control";
import { useBatchJobRunner } from "@/hooks/use-batch-job-runner";
import { useBatchPreview } from "@/hooks/use-batch-preview";
import { buildTransferCalls, MAX_PAYMENT_ROWS } from "@/lib/batch";
import {
  computeBatchJobChunkSizes,
  createBatchJobPlan,
  selectActiveChunk,
  selectBatchJobProgress,
  selectRetryableChunk,
  validateBatchJobRows,
} from "@/lib/batch-job";
import {
  ARC_CHAIN_ID,
  ARC_EXPLORER_URL,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
} from "@/lib/arc";
import type { RecipientCsvRow } from "@/lib/csv";
import { toUserFacingError } from "@/lib/errors";
import {
  formatNativeUsdc,
  formatTokenAmount,
  formatUsdc6,
  formatWalletBalance,
} from "@/lib/format";

const INITIAL_ROWS: RecipientDraft[] = [
  { id: "recipient-1", recipient: "", amount: "" },
  { id: "recipient-2", recipient: "", amount: "" },
];

function createJobId() {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `job-${id}`;
}

function describeDuplicateWarnings(
  warnings: ReturnType<typeof validateBatchJobRows>["warnings"],
) {
  const visible = warnings.slice(0, 3).map((warning) => {
    const rowNumbers = warning.rowIndexes
      .slice(0, 6)
      .map((index) => index + 1)
      .join(", ");
    const remainingRows = warning.rowIndexes.length - 6;
    return `Rows ${rowNumbers}${remainingRows > 0 ? ` (+${remainingRows} more)` : ""} share one address.`;
  });
  const remainingWarnings = warnings.length - visible.length;
  if (remainingWarnings > 0) {
    visible.push(`Plus ${remainingWarnings} more duplicate address groups.`);
  }
  return visible.join(" ");
}

export function BatchPayApp() {
  const connection = useConnection();
  const connect = useConnect();
  const switchChain = useSwitchChain();
  const runner = useBatchJobRunner();
  const nextRowId = useRef(2);

  const [rows, setRows] = useState<RecipientDraft[]>(INITIAL_ROWS);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [revealRowIndex, setRevealRowIndex] = useState<number>();
  const [walletActionError, setWalletActionError] = useState<string>();

  const isRightNetwork =
    connection.isConnected && connection.chainId === ARC_CHAIN_ID;
  const deferredRows = useDeferredValue(rows);
  const validationPending = deferredRows !== rows;
  const validation = useMemo(
    () => validateBatchJobRows(deferredRows),
    [deferredRows],
  );
  const chunkSizes = useMemo(
    () => computeBatchJobChunkSizes(rows.length, MAX_PAYMENT_ROWS),
    [rows.length],
  );
  const batchCount = chunkSizes.length;
  const nextBatchPreview = useMemo(() => {
    if (validationPending || !validation.isValid) {
      return { calls: [], totalAmount: 0n };
    }
    const payments = validation.payments.slice(0, chunkSizes[0]);
    return {
      calls: buildTransferCalls(payments, USDC_ADDRESS),
      totalAmount: payments.reduce(
        (total, payment) => total + payment.amount,
        0n,
      ),
    };
  }, [chunkSizes, validation, validationPending]);

  const preview = useBatchPreview({
    account: connection.address,
    calls: nextBatchPreview.calls,
    // Reserve every payment plus the next transaction's estimated gas.
    // Every later transaction receives the same live check before signing.
    totalAmount: validation.isValid ? validation.totalAmount : 0n,
    enabled:
      connection.isConnected &&
      isRightNetwork &&
      !validationPending &&
      validation.isValid &&
      !runner.isBusy &&
      runner.stage !== "success",
  });

  const usdcBalance = useReadContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [connection.address ?? USDC_ADDRESS],
    chainId: ARC_CHAIN_ID,
    query: {
      enabled: connection.isConnected && isRightNetwork,
      refetchInterval: 12_000,
    },
  });

  const visibleErrors = useMemo(() => {
    const mapped: Record<string, RecipientFieldErrors> = {};
    if (validationPending) return mapped;

    for (const error of validation.errors) {
      if (error.rowIndex === undefined || !error.field) continue;
      const row = rows[error.rowIndex];
      if (!row) continue;
      const touchKey = `${row.id}:${error.field}`;
      if (!submitAttempted && !touched.has(touchKey)) continue;
      mapped[row.id] = { ...mapped[row.id], [error.field]: error.message };
    }

    return mapped;
  }, [rows, submitAttempted, touched, validation.errors, validationPending]);

  const duplicateMessage = validationPending
    ? ""
    : describeDuplicateWarnings(validation.warnings);
  const walletBalance =
    typeof usdcBalance.data === "bigint"
      ? formatWalletBalance(usdcBalance.data)
      : undefined;
  const lastRun = runner.lastRunId
    ? runner.runs.find((run) => run.id === runner.lastRunId)
    : undefined;
  const lastRunActive = lastRun ? selectActiveChunk(lastRun) : undefined;
  const lastRunProgress = lastRun
    ? selectBatchJobProgress(lastRun)
    : undefined;
  const retryableLastRun =
    lastRun && selectRetryableChunk(lastRun) ? lastRun : undefined;
  const sessionRunLocked = Boolean(lastRunActive && !runner.activeRunId);
  const completedMultiRun =
    runner.completedRun && runner.completedRun.plan.chunks.length > 1
      ? runner.completedRun
      : undefined;

  useEffect(() => {
    if (
      (runner.stage !== "success" || !runner.result) &&
      !completedMultiRun
    ) {
      return;
    }
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".receipt")?.focus();
    });
  }, [completedMultiRun, runner.result, runner.stage]);

  function clearRecoverableError() {
    setWalletActionError(undefined);
    if (runner.stage === "error" && !runner.transactionHash) {
      runner.resetStatus();
    }
  }

  function updateRow(
    id: string,
    field: "recipient" | "amount",
    value: string,
  ) {
    clearRecoverableError();
    setDuplicateConfirmed(false);
    setSubmitAttempted(false);
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  }

  function markTouched(id: string, field: "recipient" | "amount") {
    setTouched((current) => {
      const next = new Set(current);
      next.add(`${id}:${field}`);
      return next;
    });
  }

  function addRecipient() {
    nextRowId.current += 1;
    setRows((current) => [
      ...current,
      {
        id: `recipient-${nextRowId.current}`,
        recipient: "",
        amount: "",
      },
    ]);
  }

  function removeRecipient(id: string) {
    if (rows.length <= 2) return;
    setDuplicateConfirmed(false);
    setRows((current) => current.filter((row) => row.id !== id));
    setTouched((current) => {
      const next = new Set(current);
      next.delete(`${id}:recipient`);
      next.delete(`${id}:amount`);
      return next;
    });
  }

  function importRecipients(importedRows: RecipientCsvRow[]) {
    clearRecoverableError();
    const startId = nextRowId.current;
    setRows(
      importedRows.map((row, index) => ({
        id: `recipient-${startId + index + 1}`,
        recipient: row.recipient,
        amount: row.amount,
      })),
    );
    nextRowId.current = startId + importedRows.length;
    setTouched(new Set());
    setSubmitAttempted(false);
    setDuplicateConfirmed(false);
    setRevealRowIndex(undefined);
  }

  function focusFirstInvalidField(
    checkedValidation: ReturnType<typeof validateBatchJobRows>,
  ) {
    const first = checkedValidation.errors.find(
      (error) => error.rowIndex !== undefined && error.field,
    );
    if (!first || first.rowIndex === undefined || !first.field) return;
    const row = rows[first.rowIndex];
    if (!row) return;
    const suffix = first.field === "recipient" ? "address" : "amount";
    setRevealRowIndex(first.rowIndex);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById(`${row.id}-${suffix}`)?.focus();
      });
    });
  }

  function submitBatch() {
    const snapshotValidation = validateBatchJobRows(rows);
    if (!snapshotValidation.isValid) {
      setSubmitAttempted(true);
      focusFirstInvalidField(snapshotValidation);
      return;
    }
    if (snapshotValidation.warnings.length > 0 && !duplicateConfirmed) return;
    if (!connection.isConnected || !connection.address || !isRightNetwork) return;

    try {
      const plan = createBatchJobPlan({
        id: createJobId(),
        createdAt: Date.now(),
        sender: connection.address,
        payments: snapshotValidation.payments,
        chainId: ARC_CHAIN_ID,
        usdcAddress: USDC_ADDRESS,
        multicallAddress: MULTICALL3_FROM_ADDRESS,
        maxChunkSize: MAX_PAYMENT_ROWS,
      });
      setWalletActionError(undefined);
      runner.startRun(plan);
    } catch (error) {
      setWalletActionError(toUserFacingError(error));
    }
  }

  function resetBatch() {
    if (runner.isBusy) return;
    nextRowId.current = 2;
    setRows(INITIAL_ROWS);
    setTouched(new Set());
    setSubmitAttempted(false);
    setDuplicateConfirmed(false);
    setRevealRowIndex(undefined);
    setWalletActionError(undefined);
    runner.resetStatus();
  }

  function handlePrimaryAction() {
    setWalletActionError(undefined);

    if (!connection.isConnected) {
      const connector = connect.connectors[0];
      if (!connector) {
        setWalletActionError(
          "No compatible browser wallet was found. Install MetaMask or Rabby.",
        );
        return;
      }
      connect.mutate(
        { connector },
        {
          onError: (error) => setWalletActionError(toUserFacingError(error)),
        },
      );
      return;
    }

    if (!isRightNetwork) {
      switchChain.mutate(
        { chainId: ARC_CHAIN_ID },
        {
          onError: (error) => setWalletActionError(toUserFacingError(error)),
        },
      );
      return;
    }

    submitBatch();
  }

  function retryLastStoppedRun() {
    if (retryableLastRun) runner.resumeRun(retryableLastRun.id);
  }

  function exportLocalHistory() {
    try {
      const blob = new Blob([runner.exportHistory()], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `batchpayarc-history-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      setWalletActionError(toUserFacingError(error));
    }
  }

  function clearLocalHistory() {
    const message = runner.error
      ? "This removes the unreadable local history for this browser. Continue?"
      : "Remove completed local history? Unfinished runs and safety checkpoints will be kept.";
    if (window.confirm(message)) runner.clearSettledHistory();
  }

  function actionLabel() {
    if (!connection.isConnected) return "Connect wallet";
    if (!isRightNetwork) return "Switch to Arc Testnet";
    if (!runner.ready) return "Loading local history…";
    if (runner.error) return "Resolve local history";
    if (runner.stage === "preparing") return "Running final checks…";
    if (runner.stage === "signature") return "Approve in wallet";
    if (runner.stage === "pending") return "Finalizing transaction…";
    if (runner.stage === "verifying") return "Verifying transfers…";
    if (validationPending) return "Validating recipients…";
    if (!validation.isValid) return "Complete recipient details";
    if (validation.warnings.length > 0 && !duplicateConfirmed) {
      return "Confirm duplicate recipients";
    }
    if (preview.status === "loading") return "Checking the first batch…";
    if (preview.status === "error") return "Checks failed";
    if (preview.status === "ready" && !preview.isSufficient) {
      return "Insufficient USDC";
    }
    if (preview.status !== "ready") return "Waiting for gas estimate…";
    const transactionLabel = batchCount === 1 ? "transaction" : "transactions";
    return `${rows.length.toLocaleString("en-US")} recipients · ${batchCount} ${transactionLabel} · Start`;
  }

  const primaryActionDisabled =
    connection.isConnected &&
    isRightNetwork &&
    (runner.isBusy ||
      !runner.ready ||
      Boolean(runner.error) ||
      validationPending ||
      !validation.isValid ||
      (validation.warnings.length > 0 && !duplicateConfirmed) ||
      preview.status !== "ready" ||
      !preview.isSufficient);
  const actionBusy =
    connect.isPending ||
    switchChain.isPending ||
    validationPending ||
    preview.status === "loading" ||
    runner.isBusy;
  const summaryError =
    walletActionError ??
    runner.error ??
    (connection.isConnected &&
      isRightNetwork &&
      !validationPending &&
      validation.isValid
      ? preview.error
      : undefined);

  return (
    <div className="batchpay-app">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="BatchPayArc home">
          <span className="brand__mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="brand__type">
            <strong>BatchPay</strong>
            <small>Arc</small>
          </span>
        </Link>

        <div className="site-header__meta">
          <Link className="header-link" href="/how-it-works">
            HOW IT WORKS
          </Link>
          <span className="testnet-pill">
            <CircleDot size={12} aria-hidden="true" />
            Arc Testnet
          </span>
          <span className="chain-code">5042002</span>
        </div>

        <WalletControl balance={walletBalance} />
      </header>

      <main className="page-main">
        <section className="hero" aria-labelledby="page-title">
          <div className="hero__arc" aria-hidden="true">
            <span>01</span>
            <span>BATCH</span>
          </div>
          <div className="hero__copy">
            <span className="eyebrow">
              <Sparkles size={14} aria-hidden="true" />
              SEQUENTIAL USDC DISTRIBUTION
            </span>
            <h1 id="page-title">
              Many payouts,
              <span>one motion.</span>
            </h1>
          </div>
          <div className="hero__manifesto">
            <span className="micro-label">Arc / PAYMENT RAIL</span>
            <p>
              Recipient lists are divided into atomic Arc transactions of up to
              100 transfers. Local checkpoints keep every run visible and
              resumable.
            </p>
          </div>
          <div className="hero__metrics" aria-label="Product features">
            <div>
              <strong>≤100</strong>
              <span>PER TX</span>
            </div>
            <div>
              <strong>AUTO</strong>
              <span>BATCH</span>
            </div>
            <div>
              <strong>LOCAL</strong>
              <span>RESUME</span>
            </div>
          </div>
        </section>

        {connection.isConnected && !isRightNetwork ? (
          <section className="network-banner" role="alert">
            <Globe2 size={22} aria-hidden="true" />
            <div>
              <span className="micro-label">NETWORK / MISMATCH</span>
              <strong>This payment can only run on Arc Testnet.</strong>
              <p>Your recipient list is preserved; only the wallet network changes.</p>
            </div>
            <button
              type="button"
              onClick={() => switchChain.mutate({ chainId: ARC_CHAIN_ID })}
              disabled={switchChain.isPending}
            >
              Switch to Arc Testnet <ArrowUpRight size={16} />
            </button>
          </section>
        ) : null}

        <TransactionPanel
          stage={runner.stage}
          hash={runner.transactionHash}
          error={runner.transactionError}
          result={runner.result}
          formatUsdc6={formatUsdc6}
          formatNativeUsdc={formatNativeUsdc}
          onReset={resetBatch}
          onRetry={retryableLastRun ? retryLastStoppedRun : undefined}
        />

        {completedMultiRun ? (
          <BatchRunCompletion
            run={completedMultiRun}
            formatUsdc6={formatUsdc6}
            formatNativeUsdc={formatNativeUsdc}
            onReset={resetBatch}
          />
        ) : null}

        {sessionRunLocked && lastRun && lastRunActive && lastRunProgress ? (
          <section className="session-run-lock" aria-labelledby="run-lock-title">
            <CircleAlert size={25} strokeWidth={1.45} aria-hidden="true" />
            <div>
              <span className="micro-label">RUN / CHECKPOINT PRESERVED</span>
              <h2 id="run-lock-title">
                Continue from batch {lastRunActive.index + 1} of {lastRun.plan.chunks.length}.
              </h2>
              <p>
                {lastRunProgress.verifiedChunks > 0
                  ? `${lastRunProgress.verifiedChunks} earlier ${lastRunProgress.verifiedChunks === 1 ? "batch is" : "batches are"} already final. `
                  : "No batch is verified yet. "}
                {lastRunActive.status === "submitting"
                  ? "The last wallet request has no saved hash, so its broadcast status must be reviewed before any retry."
                  : `The stored checkpoint identifies rows ${lastRun.plan.chunks[lastRunActive.index].rowStart}–${lastRun.plan.chunks[lastRunActive.index].rowEnd}.`}
              </p>
              <div>
                <a href="#history-title">Review stored run</a>
                <button type="button" onClick={resetBatch}>
                  Start a separate blank ledger
                </button>
              </div>
            </div>
          </section>
        ) : null}

        {!runner.completedRun && !sessionRunLocked ? (
          <div className="workspace">
            <section className="composer-panel" aria-labelledby="composer-title">
              <div className="composer-panel__index" aria-hidden="true">
                01
              </div>
              <div className="composer-panel__head">
                <div>
                  <span className="micro-label">RUN / COMPOSE</span>
                  <h2 id="composer-title">Payment ledger</h2>
                </div>
                <div className="composer-panel__network">
                  <span className={isRightNetwork ? "is-online" : undefined} />
                  {isRightNetwork
                    ? "Arc connection active"
                    : "Waiting for wallet connection"}
                </div>
              </div>
              <p className="composer-panel__intro">
                Enter at least two Arc addresses and test USDC amounts. The run
                is split into sequential transactions of at most 100 recipients;
                each transaction is independently atomic.
              </p>

              <CsvControls
                rows={rows}
                disabled={runner.isBusy}
                onImport={importRecipients}
              />

              <RecipientList
                rows={rows}
                errors={visibleErrors}
                disabled={runner.isBusy}
                revealRowIndex={revealRowIndex}
                onAdd={addRecipient}
                onRemove={removeRecipient}
                onChange={updateRow}
                onBlur={markTouched}
              />
            </section>

            <BatchSummary
              recipientCount={rows.length}
              batchCount={batchCount}
              total={formatUsdc6(validation.totalAmount)}
              gasEstimate={
                preview.gasReserve !== undefined
                  ? formatNativeUsdc(preview.gasReserve)
                  : undefined
              }
              balance={walletBalance}
              remaining={
                preview.remainingNative !== undefined &&
                preview.remainingNative >= 0n
                  ? formatTokenAmount(preview.remainingNative, 18, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                  : undefined
              }
              isEstimating={preview.status === "loading"}
              previewError={summaryError}
              duplicateMessage={duplicateMessage || undefined}
              duplicateConfirmed={duplicateConfirmed}
              actionLabel={actionLabel()}
              actionDisabled={primaryActionDisabled}
              actionBusy={actionBusy}
              onDuplicateConfirmed={setDuplicateConfirmed}
              onAction={handlePrimaryAction}
            />
          </div>
        ) : null}

        <BatchHistoryPanel
          runs={runner.runs}
          connectedAddress={connection.address}
          chainId={connection.chainId}
          activeRunId={runner.activeRunId}
          protectedRunId={runner.completedRun?.id}
          pauseRequested={runner.pauseRequested}
          storageReady={runner.ready}
          storageError={runner.error}
          onResume={runner.resumeRun}
          onPause={runner.requestPause}
          onRemove={runner.removeRun}
          onClear={clearLocalHistory}
          onExport={exportLocalHistory}
        />

        <section className="how-preview" aria-labelledby="how-preview-title">
          <div className="how-preview__lead">
            <span className="micro-label micro-label--mint">
              PROTOCOL / HOW IT WORKS
            </span>
            <h2 id="how-preview-title">
              One list becomes a sequence of verified moves.
            </h2>
            <p>
              BatchPayArc plans the full list locally, simulates every chunk,
              and asks your wallet to sign one transaction at a time. Each
              finalized receipt is checked against the expected USDC Transfer
              events before the next chunk can start.
            </p>
            <Link className="how-preview__link" href="/how-it-works">
              Read the full flow <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </div>

          <div className="how-preview__contracts" aria-label="Contracts used">
            <article>
              <span>01 / ENTRY CONTRACT</span>
              <h3>Multicall3From</h3>
              <code>{MULTICALL3_FROM_ADDRESS}</code>
              <p>
                Receives <code>aggregate3</code> and preserves the connected EOA
                as the sender of every USDC subcall.
              </p>
            </article>
            <article>
              <span>02 / PAYMENT ASSET</span>
              <h3>USDC ERC-20</h3>
              <code>{USDC_ADDRESS}</code>
              <p>
                Executes each 6-decimal <code>transfer</code>. The same underlying
                USDC balance also pays Arc gas through its native interface.
              </p>
            </article>
          </div>
        </section>

        <section className="trust-strip" aria-label="Security information">
          <div>
            <Shield size={19} aria-hidden="true" />
            <p>
              <span className="micro-label">NON-CUSTODIAL</span>
              Your private key and recovery phrase never leave the wallet.
            </p>
          </div>
          <div>
            <CircleDot size={19} aria-hidden="true" />
            <p>
              <span className="micro-label">SAFE CHECKPOINTS</span>
              A submitted hash is reconciled before any retry is considered.
            </p>
          </div>
          <a href={ARC_EXPLORER_URL} target="_blank" rel="noreferrer">
            ArcScan Explorer <ArrowUpRight size={16} />
          </a>
        </section>
      </main>

      <footer className="site-footer">
        <span>BatchPayArc / Built on Arc</span>
        <span>NO BACKEND · LOCAL HISTORY · SAFE RESUME</span>
        <span>2026</span>
      </footer>
    </div>
  );
}
