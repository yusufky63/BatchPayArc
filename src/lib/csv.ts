import {
  MIN_PAYMENT_ROWS,
  PAYMENT_DECIMALS,
  type BatchValidationErrorCode,
  type PaymentRow,
} from "./batch";
import {
  MAX_JOB_PAYMENT_ROWS,
  validateBatchJobRows,
} from "./batch-job";

export const RECIPIENT_CSV_HEADERS = ["recipient", "amount"] as const;
export const MAX_CSV_RECIPIENTS = MAX_JOB_PAYMENT_ROWS;
/** Bounds parser memory while leaving ample headroom for 2,000 maximal fields. */
export const MAX_CSV_CHARACTERS = 1_000_000;
export type RecipientCsvRow = PaymentRow;

const MAX_CSV_RECIPIENTS_LABEL = MAX_CSV_RECIPIENTS.toLocaleString("en-US");

type CsvField = "recipient" | "amount";
type FieldValidationErrorCode = Exclude<
  BatchValidationErrorCode,
  "too_few_rows" | "too_many_rows"
>;

export type RecipientCsvErrorCode =
  | "file_too_large"
  | "missing_header"
  | "invalid_header"
  | "invalid_column_count"
  | "malformed_csv"
  | BatchValidationErrorCode;

export interface RecipientCsvError {
  code: RecipientCsvErrorCode;
  message: string;
  /** One-based physical CSV row. File-level errors use null. */
  rowNumber: number | null;
  field?: CsvField;
}

export interface RecipientCsvWarning {
  code: "duplicate_recipient";
  message: string;
  recipient: string;
  /** One-based physical CSV rows, including the header and blank lines. */
  rowNumbers: number[];
}

export interface RecipientCsvImportResult {
  isValid: boolean;
  rows: RecipientCsvRow[];
  errors: RecipientCsvError[];
  warnings: RecipientCsvWarning[];
}

interface ParsedCsvRecord {
  values: string[];
  rowNumber: number;
}

interface CsvTokenizeResult {
  records: ParsedCsvRecord[];
  errors: RecipientCsvError[];
}

const FIELD_VALIDATION_MESSAGES: Record<
  FieldValidationErrorCode,
  string
> = {
  invalid_recipient: "Enter a valid EVM recipient address.",
  zero_recipient: "The zero address cannot be used as a recipient.",
  invalid_amount: "Enter a valid USDC amount.",
  non_positive_amount: "Amount must be greater than zero.",
  too_many_decimals: `Use no more than ${PAYMENT_DECIMALS} decimal places.`,
  amount_overflow: "Amount exceeds the uint256 limit.",
};

function tokenizeCsv(input: string): CsvTokenizeResult {
  const source = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const records: ParsedCsvRecord[] = [];
  const errors: RecipientCsvError[] = [];
  let fields: string[] = [];
  let field = "";
  let state: "unquoted" | "quoted" | "after_quote" = "unquoted";
  let lineNumber = 1;
  let recordRowNumber = 1;
  let recordHadDelimiter = false;
  let recordHadQuote = false;

  const finishField = () => {
    fields.push(field.trim());
    field = "";
    state = "unquoted";
  };

  const finishRecord = () => {
    finishField();
    const isBlankLine =
      !recordHadDelimiter &&
      !recordHadQuote &&
      fields.length === 1 &&
      fields[0] === "";

    if (!isBlankLine) {
      records.push({ values: fields, rowNumber: recordRowNumber });
    }

    fields = [];
    recordHadDelimiter = false;
    recordHadQuote = false;
  };

  const consumeNewline = (index: number) => {
    if (source[index] === "\r" && source[index + 1] === "\n") {
      return index + 1;
    }
    return index;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (state === "quoted") {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          state = "after_quote";
        }
      } else if (character === "\r" || character === "\n") {
        index = consumeNewline(index);
        field += "\n";
        lineNumber += 1;
      } else {
        field += character;
      }
      continue;
    }

    if (state === "after_quote") {
      if (character === ",") {
        recordHadDelimiter = true;
        finishField();
      } else if (character === "\r" || character === "\n") {
        index = consumeNewline(index);
        finishRecord();
        lineNumber += 1;
        recordRowNumber = lineNumber;
      } else if (character !== " " && character !== "\t") {
        errors.push({
          code: "malformed_csv",
          message: "Unexpected character after a closing quote.",
          rowNumber: lineNumber,
        });
        field += character;
        state = "unquoted";
      }
      continue;
    }

    if (character === ",") {
      recordHadDelimiter = true;
      finishField();
    } else if (character === "\r" || character === "\n") {
      index = consumeNewline(index);
      finishRecord();
      lineNumber += 1;
      recordRowNumber = lineNumber;
    } else if (character === '"') {
      if (field.trim() === "") {
        field = "";
        recordHadQuote = true;
        state = "quoted";
      } else {
        errors.push({
          code: "malformed_csv",
          message: "Unexpected quote in an unquoted field.",
          rowNumber: lineNumber,
        });
        field += character;
      }
    } else {
      field += character;
    }
  }

  if (state === "quoted") {
    errors.push({
      code: "malformed_csv",
      message: "Quoted field is not terminated.",
      rowNumber: recordRowNumber,
    });
  }

  finishRecord();
  return { records, errors };
}

function hasExpectedHeader(record: ParsedCsvRecord) {
  if (record.values.length !== RECIPIENT_CSV_HEADERS.length) return false;

  const [recipientHeader, amountHeader] = record.values.map((value) =>
    value.toLowerCase(),
  );
  return (
    (recipientHeader === "recipient" || recipientHeader === "address") &&
    amountHeader === "amount"
  );
}

function rowCountErrors(
  rowNumbers: readonly number[],
): RecipientCsvError[] {
  if (rowNumbers.length < MIN_PAYMENT_ROWS) {
    return [
      {
        code: "too_few_rows",
        message: `At least ${MIN_PAYMENT_ROWS} recipients are required.`,
        rowNumber: null,
      },
    ];
  }

  if (rowNumbers.length > MAX_CSV_RECIPIENTS) {
    return [
      {
        code: "too_many_rows",
        message: `A maximum of ${MAX_CSV_RECIPIENTS_LABEL} recipients is allowed.`,
        rowNumber: rowNumbers[MAX_CSV_RECIPIENTS] ?? null,
      },
    ];
  }

  return [];
}

export function importRecipientCsv(input: string): RecipientCsvImportResult {
  if (input.length > MAX_CSV_CHARACTERS) {
    return {
      isValid: false,
      rows: [],
      warnings: [],
      errors: [
        {
          code: "file_too_large",
          message: "CSV content must be 1,000,000 characters or smaller.",
          rowNumber: null,
        },
      ],
    };
  }

  const tokenized = tokenizeCsv(input);
  const [header, ...dataRecords] = tokenized.records;

  if (!header) {
    const errors = [
      ...tokenized.errors,
      {
        code: "missing_header" as const,
        message: `Expected CSV header: ${RECIPIENT_CSV_HEADERS.join(",")}.`,
        rowNumber: 1,
      },
    ];
    return { isValid: false, rows: [], errors, warnings: [] };
  }

  if (!hasExpectedHeader(header)) {
    const errors = [
      ...tokenized.errors,
      {
        code: "invalid_header" as const,
        message: `Expected CSV header: ${RECIPIENT_CSV_HEADERS.join(",")}.`,
        rowNumber: header.rowNumber,
      },
    ];
    return { isValid: false, rows: [], errors, warnings: [] };
  }

  const errors = [...tokenized.errors];
  const rows: RecipientCsvRow[] = [];
  const rowNumbers: number[] = [];

  for (const record of dataRecords) {
    if (record.values.length !== RECIPIENT_CSV_HEADERS.length) {
      errors.push({
        code: "invalid_column_count",
        message: "Expected exactly 2 columns: recipient and amount.",
        rowNumber: record.rowNumber,
      });
      continue;
    }

    rows.push({ recipient: record.values[0], amount: record.values[1] });
    rowNumbers.push(record.rowNumber);
  }

  errors.push(...rowCountErrors(rowNumbers));

  const validation = validateBatchJobRows(rows);
  for (const error of validation.errors) {
    if (error.code === "too_few_rows" || error.code === "too_many_rows") {
      continue;
    }

    errors.push({
      code: error.code,
      message: FIELD_VALIDATION_MESSAGES[error.code],
      rowNumber:
        error.rowIndex === undefined
          ? null
          : (rowNumbers[error.rowIndex] ?? null),
      field: error.field,
    });
  }

  const warnings = validation.warnings.map((warning) => {
    const warningRowNumbers = warning.rowIndexes
      .map((index) => rowNumbers[index])
      .filter((rowNumber): rowNumber is number => rowNumber !== undefined);

    return {
      code: warning.code,
      recipient: warning.recipient,
      rowNumbers: warningRowNumbers,
      message: `Recipient ${warning.recipient} is duplicated on CSV rows ${warningRowNumbers.join(", ")}.`,
    };
  });

  return {
    isValid: errors.length === 0,
    rows,
    errors,
    warnings,
  };
}

export const parseRecipientCsv = importRecipientCsv;

function escapeCsvField(value: string) {
  const trimmed = value.trim();
  const safe = /^[=+\-@]/.test(trimmed) ? `'${trimmed}` : trimmed;
  if (!/[",\r\n]/.test(safe)) return safe;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportRecipientCsv(rows: readonly RecipientCsvRow[]) {
  if (rows.length > MAX_CSV_RECIPIENTS) {
    throw new RangeError(
      `Cannot export more than ${MAX_CSV_RECIPIENTS_LABEL} recipients.`,
    );
  }

  return [
    RECIPIENT_CSV_HEADERS.join(","),
    ...rows.map((row) =>
      [row.recipient, row.amount].map(escapeCsvField).join(","),
    ),
  ].join("\n");
}
