import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { BatchSummary } from "./batch-summary";

const REQUIRED_PROPS = {
  total: "0.001",
  duplicateConfirmed: false,
  actionLabel: "Start",
  onDuplicateConfirmed: vi.fn(),
  onAction: vi.fn(),
};

describe("BatchSummary", () => {
  it("derives a safe transaction count when a stale runtime omits batchCount", () => {
    render(
      <BatchSummary
        {...REQUIRED_PROPS}
        recipientCount={1_000}
        batchCount={undefined as unknown as number}
      />,
    );

    expect(screen.getByText("1,000")).toBeVisible();
    expect(screen.getByText("10", { selector: "dd" })).toBeVisible();
    expect(
      screen.getByText(/10 wallet approvals · 10 onchain transactions/),
    ).toBeVisible();
  });

  it("falls back to safe zero and one-batch values for invalid runtime counts", () => {
    render(
      <BatchSummary
        {...REQUIRED_PROPS}
        recipientCount={Number.NaN}
        batchCount={Number.NaN}
      />,
    );

    expect(screen.getByText("0", { selector: "dd" })).toBeVisible();
    expect(screen.getByText("01", { selector: "dd" })).toBeVisible();
    expect(
      screen.getByText(/1 wallet approval · 1 onchain transaction/),
    ).toBeVisible();
  });
});
