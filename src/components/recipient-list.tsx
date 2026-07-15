"use client";

import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import {
  MAX_ADDRESS_INPUT_LENGTH,
  MAX_AMOUNT_INPUT_LENGTH,
  MIN_PAYMENT_ROWS,
} from "@/lib/batch";
import { MAX_JOB_PAYMENT_ROWS } from "@/lib/batch-job";

export const RECIPIENT_PAGE_SIZE = 100;

export type RecipientDraft = {
  id: string;
  recipient: string;
  amount: string;
};

export type RecipientFieldErrors = {
  recipient?: string;
  amount?: string;
};

type RecipientListProps = {
  rows: RecipientDraft[];
  errors: Record<string, RecipientFieldErrors | undefined>;
  disabled?: boolean;
  revealRowIndex?: number;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onChange: (
    id: string,
    field: "recipient" | "amount",
    value: string,
  ) => void;
  onBlur: (id: string, field: "recipient" | "amount") => void;
};

export function RecipientList({
  rows,
  errors,
  disabled,
  revealRowIndex,
  onAdd,
  onRemove,
  onChange,
  onBlur,
}: RecipientListProps) {
  const originRowId = rows[0]?.id;
  const [pagination, setPagination] = useState(() => ({
    originRowId,
    requestedPage: 0,
  }));
  const pageCount = Math.max(
    1,
    Math.ceil(rows.length / RECIPIENT_PAGE_SIZE),
  );
  const requestedPage =
    pagination.originRowId === originRowId
      ? pagination.requestedPage
      : 0;
  const currentPage = Math.min(requestedPage, pageCount - 1);
  const pageStart = currentPage * RECIPIENT_PAGE_SIZE;
  const visibleRows = rows.slice(
    pageStart,
    pageStart + RECIPIENT_PAGE_SIZE,
  );
  const visibleEnd = Math.min(pageStart + visibleRows.length, rows.length);
  const rowNumberWidth = Math.max(2, String(rows.length).length);
  const rowCountLabel = rows.length.toLocaleString("en-US");
  const maxRowCountLabel = MAX_JOB_PAYMENT_ROWS.toLocaleString("en-US");

  useEffect(() => {
    if (
      revealRowIndex === undefined ||
      !Number.isInteger(revealRowIndex) ||
      revealRowIndex < 0 ||
      revealRowIndex >= rows.length
    ) {
      return;
    }

    const revealPage = Math.floor(revealRowIndex / RECIPIENT_PAGE_SIZE);
    queueMicrotask(() => {
      setPagination((current) => {
        if (
          current.originRowId === originRowId &&
          current.requestedPage === revealPage
        ) {
          return current;
        }
        return { originRowId, requestedPage: revealPage };
      });
    });
  }, [originRowId, revealRowIndex, rows.length]);

  function goToPage(page: number) {
    setPagination({
      originRowId,
      requestedPage: Math.max(0, Math.min(page, pageCount - 1)),
    });
  }

  function addRecipient() {
    if (rows.length >= MAX_JOB_PAYMENT_ROWS) return;
    onAdd();
    setPagination({
      originRowId,
      requestedPage: Math.floor(rows.length / RECIPIENT_PAGE_SIZE),
    });
  }

  return (
    <div className="recipient-editor">
      <div className="recipient-editor__labels" aria-hidden="true">
        <span>RECIPIENT / EVM ADDRESS</span>
        <span>AMOUNT / TEST USDC</span>
      </div>

      <div className="recipient-rows">
        {visibleRows.map((row, index) => {
          const globalIndex = pageStart + index;
          const rowError = errors[row.id];
          const addressErrorId = `${row.id}-address-error`;
          const amountErrorId = `${row.id}-amount-error`;

          return (
            <div className="recipient-row" key={row.id}>
              <div className="recipient-row__number" aria-hidden="true">
                {String(globalIndex + 1).padStart(rowNumberWidth, "0")}
              </div>

              <div className="field-group field-group--address">
                <label htmlFor={`${row.id}-address`}>
                  <span>Recipient {globalIndex + 1} address</span>
                </label>
                <input
                  id={`${row.id}-address`}
                  className={rowError?.recipient ? "field-input is-invalid" : "field-input"}
                  type="text"
                  value={row.recipient}
                  placeholder="0x..."
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={MAX_ADDRESS_INPUT_LENGTH}
                  disabled={disabled}
                  aria-invalid={Boolean(rowError?.recipient)}
                  aria-describedby={rowError?.recipient ? addressErrorId : undefined}
                  onChange={(event) => onChange(row.id, "recipient", event.target.value)}
                  onBlur={() => onBlur(row.id, "recipient")}
                />
                {rowError?.recipient ? (
                  <span className="field-error" id={addressErrorId} role="alert">
                    {rowError.recipient}
                  </span>
                ) : null}
              </div>

              <div className="field-group field-group--amount">
                <label htmlFor={`${row.id}-amount`}>
                  <span>Recipient {globalIndex + 1} amount</span>
                </label>
                <div className="amount-input-wrap">
                  <input
                    id={`${row.id}-amount`}
                    className={rowError?.amount ? "field-input is-invalid" : "field-input"}
                    type="text"
                    value={row.amount}
                    placeholder="0.00"
                    inputMode="decimal"
                    maxLength={MAX_AMOUNT_INPUT_LENGTH}
                    autoComplete="off"
                    disabled={disabled}
                    aria-invalid={Boolean(rowError?.amount)}
                    aria-describedby={rowError?.amount ? amountErrorId : undefined}
                    onChange={(event) => onChange(row.id, "amount", event.target.value)}
                    onBlur={() => onBlur(row.id, "amount")}
                  />
                  <span className="amount-input-wrap__suffix" aria-hidden="true">
                    USDC
                  </span>
                </div>
                {rowError?.amount ? (
                  <span className="field-error" id={amountErrorId} role="alert">
                    {rowError.amount}
                  </span>
                ) : null}
              </div>

              <button
                className="remove-recipient"
                type="button"
                disabled={disabled || rows.length <= MIN_PAYMENT_ROWS}
                aria-label={`Remove recipient ${globalIndex + 1}`}
                title={
                  rows.length <= MIN_PAYMENT_ROWS
                    ? `At least ${MIN_PAYMENT_ROWS} recipients are required`
                    : "Remove recipient"
                }
                onClick={() => onRemove(row.id)}
              >
                <Trash2 size={17} strokeWidth={1.7} />
              </button>
            </div>
          );
        })}
      </div>

      {pageCount > 1 ? (
        <nav
          className="recipient-pagination"
          aria-label="Recipient rows pagination"
        >
          <button
            className="recipient-pagination__button"
            type="button"
            aria-label="Previous recipient page"
            disabled={currentPage === 0}
            onClick={() => goToPage(currentPage - 1)}
          >
            <ChevronLeft size={17} aria-hidden="true" />
            <span>Previous</span>
          </button>
          <p className="recipient-pagination__status" aria-live="polite">
            <span>
              Page {currentPage + 1} of {pageCount}
            </span>
            <span className="recipient-pagination__range">
              Rows {pageStart + 1}&ndash;{visibleEnd} of {rowCountLabel}
            </span>
          </p>
          <button
            className="recipient-pagination__button"
            type="button"
            aria-label="Next recipient page"
            disabled={currentPage === pageCount - 1}
            onClick={() => goToPage(currentPage + 1)}
          >
            <span>Next</span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </nav>
      ) : null}

      <button
        className="add-recipient"
        type="button"
        onClick={addRecipient}
        disabled={disabled || rows.length >= MAX_JOB_PAYMENT_ROWS}
      >
        <Plus size={18} />
        <span>Add another recipient</span>
        <small>
          {rowCountLabel} / {maxRowCountLabel}
        </small>
      </button>
    </div>
  );
}
