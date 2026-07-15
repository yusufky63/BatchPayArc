"use client";

import { Download, FileUp } from "lucide-react";
import { useRef, useState } from "react";

import type { RecipientDraft } from "@/components/recipient-list";
import {
  exportRecipientCsv,
  importRecipientCsv,
  MAX_CSV_CHARACTERS,
  type RecipientCsvRow,
} from "@/lib/csv";

const MAX_CSV_FILE_BYTES = MAX_CSV_CHARACTERS;

type CsvFeedback = {
  kind: "success" | "error";
  message: string;
};

type CsvControlsProps = {
  rows: RecipientDraft[];
  disabled?: boolean;
  onImport: (rows: RecipientCsvRow[]) => void;
};

function describeImportErrors(
  errors: ReturnType<typeof importRecipientCsv>["errors"],
) {
  const visible = errors.slice(0, 3).map((error) => {
    const location = error.rowNumber ? "CSV row " + error.rowNumber + ": " : "";
    return location + error.message;
  });
  const remaining = errors.length - visible.length;
  if (remaining > 0) {
    visible.push("Plus " + remaining + " more error" + (remaining === 1 ? "" : "s") + ".");
  }
  return visible.join(" ");
}

function downloadCsv(csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "batchpayarc-recipients.csv";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function CsvControls({ rows, disabled, onImport }: CsvControlsProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState<CsvFeedback>();

  async function importFile(file?: File) {
    if (!file) return;

    if (file.size > MAX_CSV_FILE_BYTES) {
      setFeedback({
        kind: "error",
        message: "CSV files must be 1.25 MB or smaller.",
      });
      return;
    }

    try {
      const result = importRecipientCsv(await file.text());
      if (!result.isValid) {
        setFeedback({
          kind: "error",
          message: describeImportErrors(result.errors),
        });
        return;
      }

      onImport(result.rows);
      setFeedback({
        kind: "success",
        message:
          "Imported " +
          result.rows.length +
          " recipient" +
          (result.rows.length === 1 ? "" : "s") +
          "." +
          (result.warnings.length > 0
            ? " Duplicate addresses are highlighted for confirmation."
            : ""),
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "The CSV file could not be read. Save it as UTF-8 and try again.",
      });
    }
  }

  function exportRows() {
    try {
      downloadCsv(exportRecipientCsv(rows));
      setFeedback({
        kind: "success",
        message:
          "Exported " +
          rows.length +
          " recipient row" +
          (rows.length === 1 ? "" : "s") +
          ".",
      });
    } catch {
      setFeedback({
        kind: "error",
        message: "The recipient list could not be exported.",
      });
    }
  }

  return (
    <div className="csv-tools">
      <div className="csv-tools__actions">
        <input
          ref={inputRef}
          className="csv-tools__input"
          hidden
          tabIndex={-1}
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose recipient CSV"
          disabled={disabled}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void importFile(file);
          }}
        />
        <button
          type="button"
          className="csv-tool-button"
          disabled={disabled}
          aria-describedby="csv-schema"
          onClick={() => inputRef.current?.click()}
        >
          <FileUp size={16} aria-hidden="true" />
          Import CSV
        </button>
        <button
          type="button"
          className="csv-tool-button"
          disabled={disabled}
          aria-describedby="csv-schema"
          onClick={exportRows}
        >
          <Download size={16} aria-hidden="true" />
          Export CSV
        </button>
      </div>
      <span className="csv-tools__schema" id="csv-schema">
        UTF-8 / recipient,amount / 2+ rows / up to 1.25 MB
      </span>
      {feedback ? (
        <p
          className={"csv-feedback csv-feedback--" + feedback.kind}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.message}
        </p>
      ) : null}
    </div>
  );
}
