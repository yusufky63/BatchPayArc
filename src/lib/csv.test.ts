import { describe, expect, it } from "vitest";

import {
  MAX_CSV_CHARACTERS,
  MAX_CSV_RECIPIENTS,
  exportRecipientCsv,
  importRecipientCsv,
  parseRecipientCsv,
} from "./csv";

const ALICE = "0x1000000000000000000000000000000000000001";
const BOB = "0x2000000000000000000000000000000000000002";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function recipientAddress(index: number) {
  return `0x${index.toString(16).padStart(40, "0")}`;
}

describe("recipient CSV utilities", () => {
  it("imports trimmed English headers, quoted fields, BOM, and blank lines", () => {
    const csv = [
      "\uFEFF  Recipient , Amount  ",
      "",
      `  " ${ALICE} " , " 1.250000 "  `,
      `"${BOB}","2"`,
      "",
    ].join("\r\n");

    const result = importRecipientCsv(csv);

    expect(result.isValid).toBe(true);
    expect(result.rows).toEqual([
      { recipient: ALICE, amount: "1.250000" },
      { recipient: BOB, amount: "2" },
    ]);
    expect(result.errors).toEqual([]);
  });

  it("accepts address as an English alias for the recipient header", () => {
    const result = parseRecipientCsv(
      `address,amount\n${ALICE},1\n${BOB},2`,
    );

    expect(result.isValid).toBe(true);
    expect(result.rows).toHaveLength(2);
  });

  it("requires the canonical two-column header", () => {
    const missing = importRecipientCsv("");
    const invalid = importRecipientCsv(
      `wallet,value\n${ALICE},1\n${BOB},2`,
    );

    expect(missing.errors).toContainEqual({
      code: "missing_header",
      message: "Expected CSV header: recipient,amount.",
      rowNumber: 1,
    });
    expect(invalid.errors).toContainEqual({
      code: "invalid_header",
      message: "Expected CSV header: recipient,amount.",
      rowNumber: 1,
    });
    expect(invalid.rows).toEqual([]);
  });

  it("rejects oversized CSV content before tokenizing rows", () => {
    const result = importRecipientCsv("x".repeat(MAX_CSV_CHARACTERS + 1));

    expect(MAX_CSV_CHARACTERS).toBe(1_000_000);
    expect(result).toEqual({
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
    });
  });

  it("maps domain validation errors to physical CSV row numbers", () => {
    const result = importRecipientCsv(
      ["recipient,amount", "", "not-an-address,1", `${BOB},0`].join(
        "\n",
      ),
    );

    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        {
          code: "invalid_recipient",
          field: "recipient",
          message: "Enter a valid EVM recipient address.",
          rowNumber: 3,
        },
        {
          code: "non_positive_amount",
          field: "amount",
          message: "Amount must be greater than zero.",
          rowNumber: 4,
        },
      ]),
    );
  });

  it.each([
    [
      ZERO_ADDRESS,
      "1",
      "zero_recipient",
      "recipient",
      "The zero address cannot be used as a recipient.",
    ],
    [
      ALICE,
      "1.0000001",
      "too_many_decimals",
      "amount",
      "Use no more than 6 decimal places.",
    ],
    [
      ALICE,
      "1e3",
      "invalid_amount",
      "amount",
      "Enter a valid USDC amount.",
    ],
  ] as const)(
    "maps %s / %s validation to an English CSV error",
    (recipient, amount, code, field, message) => {
      const result = importRecipientCsv(
        `recipient,amount\n${recipient},${amount}\n${BOB},2`,
      );

      expect(result.errors).toContainEqual({
        code,
        field,
        message,
        rowNumber: 2,
      });
    },
  );

  it("reports the minimum recipient requirement as a file-level error", () => {
    const result = importRecipientCsv(`recipient,amount\n${ALICE},1`);

    expect(result.errors).toContainEqual({
      code: "too_few_rows",
      message: "At least 2 recipients are required.",
      rowNumber: null,
    });
  });

  it("reports malformed quotes and incorrect data column counts", () => {
    const malformed = importRecipientCsv(
      `recipient,amount\n"${ALICE},1\n${BOB},2`,
    );
    const extraColumn = importRecipientCsv(
      `recipient,amount\n${ALICE},1,extra\n${BOB},2`,
    );

    expect(malformed.errors).toContainEqual({
      code: "malformed_csv",
      message: "Quoted field is not terminated.",
      rowNumber: 2,
    });
    expect(extraColumn.errors).toContainEqual({
      code: "invalid_column_count",
      message: "Expected exactly 2 columns: recipient and amount.",
      rowNumber: 2,
    });
  });

  it("maps duplicate warnings to CSV rows after blank lines", () => {
    const result = importRecipientCsv(
      ["recipient,amount", `${ALICE},1`, "", `${ALICE},2`].join("\n"),
    );

    expect(result.isValid).toBe(true);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: "duplicate_recipient",
        rowNumbers: [2, 4],
      }),
    ]);
    expect(result.warnings[0].message).toContain("CSV rows 2, 4");
  });

  it("detects duplicate recipients across 100-row execution boundaries", () => {
    const rows = Array.from({ length: 101 }, (_, index) =>
      `${recipientAddress(index + 1)},1`,
    );
    rows[100] = `${recipientAddress(1)},2`;

    const result = importRecipientCsv(
      ["recipient,amount", ...rows].join("\n"),
    );

    expect(result.isValid).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: "duplicate_recipient",
        rowNumbers: [2, 102],
      }),
    );
  });

  it("allows 2,000 recipients and identifies the first excess CSV row", () => {
    const rows = Array.from({ length: MAX_CSV_RECIPIENTS }, (_, index) =>
      `${recipientAddress(index + 1)},1`,
    );
    const atLimit = importRecipientCsv(
      ["recipient,amount", ...rows].join("\n"),
    );
    const overLimit = importRecipientCsv(
      [
        "recipient,amount",
        ...rows,
        `${recipientAddress(MAX_CSV_RECIPIENTS + 1)},1`,
      ].join(
        "\n",
      ),
    );

    expect(MAX_CSV_RECIPIENTS).toBe(2_000);
    expect(atLimit.isValid).toBe(true);
    expect(atLimit.rows).toHaveLength(2_000);
    expect(overLimit.errors).toContainEqual({
      code: "too_many_rows",
      message: "A maximum of 2,000 recipients is allowed.",
      rowNumber: 2_002,
    });
  });

  it("validates the 2,000th recipient instead of truncating at one batch", () => {
    const rows = Array.from({ length: MAX_CSV_RECIPIENTS }, (_, index) =>
      `${recipientAddress(index + 1)},1`,
    );
    rows[MAX_CSV_RECIPIENTS - 1] = "not-an-address,1";

    const result = importRecipientCsv(
      ["recipient,amount", ...rows].join("\n"),
    );

    expect(result.rows).toHaveLength(2_000);
    expect(result.errors).toContainEqual({
      code: "invalid_recipient",
      field: "recipient",
      message: "Enter a valid EVM recipient address.",
      rowNumber: 2_001,
    });
  });

  it("exports canonical headers, trimmed values, and escaped CSV fields", () => {
    expect(
      exportRecipientCsv([
        { recipient: ` ${ALICE} `, amount: " 1.25 " },
        { recipient: 'wallet, "operations"', amount: "line 1\nline 2" },
      ]),
    ).toBe(
      [
        "recipient,amount",
        `${ALICE},1.25`,
        '"wallet, ""operations""","line 1\nline 2"',
      ].join("\n"),
    );
  });

  it("neutralizes spreadsheet formulas during export", () => {
    expect(
      exportRecipientCsv([
        { recipient: "=HYPERLINK(\"https://example.test\")", amount: "+1" },
        { recipient: ALICE, amount: "@SUM(A1:A2)" },
      ]),
    ).toBe(
      [
        "recipient,amount",
        "\"'=HYPERLINK(\"\"https://example.test\"\")\",'+1",
        `${ALICE},'@SUM(A1:A2)`,
      ].join("\n"),
    );
  });

  it("refuses to export more than 2,000 recipients", () => {
    const rows = Array.from({ length: MAX_CSV_RECIPIENTS + 1 }, (_, index) => ({
      recipient: recipientAddress(index + 1),
      amount: "1",
    }));

    expect(() => exportRecipientCsv(rows)).toThrow(
      "Cannot export more than 2,000 recipients.",
    );
  });
});
