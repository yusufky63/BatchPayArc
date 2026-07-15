import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { isAddress, parseUnits } from "viem";
import { describe, expect, it } from "vitest";

import {
  MAX_CSV_CHARACTERS,
  RECIPIENT_CSV_HEADERS,
  importRecipientCsv,
} from "./csv";

const FIXTURE_PATH = resolve(
  process.cwd(),
  "test-data",
  "batchpayarc-1000-test-recipients.csv",
);

describe("1,000-recipient CSV fixture", () => {
  it("passes the production CSV importer and fixture integrity checks", () => {
    const csv = readFileSync(FIXTURE_PATH, "utf8");
    const [header] = csv.split(/\r?\n/, 1);
    const result = importRecipientCsv(csv);

    expect(header).toBe(RECIPIENT_CSV_HEADERS.join(","));
    expect(Buffer.byteLength(csv, "utf8")).toBeLessThanOrEqual(1_000_000);
    expect(csv.length).toBeLessThanOrEqual(MAX_CSV_CHARACTERS);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.isValid).toBe(true);
    expect(result.rows).toHaveLength(1_000);

    const addresses = result.rows.map((row) => row.recipient);
    expect(new Set(addresses)).toHaveProperty("size", 1_000);
    expect(addresses.every((address) => isAddress(address))).toBe(true);
    expect(
      result.rows.every((row) => parseUnits(row.amount, 6) > 0n),
    ).toBe(true);
  });
});
