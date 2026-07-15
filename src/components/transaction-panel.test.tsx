import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TransactionPanel, type BatchResult } from "./transaction-panel";

const result: BatchResult = {
  hash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  blockNumber: 123n,
  gasCost: 50_000n,
  totalAmount: 3_000_000n,
  verified: true,
  payments: [
    {
      recipient: "0x1000000000000000000000000000000000000001",
      amount: 1_000_000n,
    },
    {
      recipient: "0x2000000000000000000000000000000000000002",
      amount: 2_000_000n,
    },
  ],
};

const props = {
  formatUsdc6: (value: bigint) => String(value),
  formatNativeUsdc: (value: bigint) => String(value),
  onReset: vi.fn(),
  onRetry: vi.fn(),
};

describe("TransactionPanel", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:result"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it("renders a verified receipt and exports its recipient CSV", () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    render(
      <TransactionPanel
        {...props}
        stage="success"
        hash={result.hash}
        result={result}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Batch finalized onchain." }),
    ).toBeVisible();
    expect(screen.getAllByLabelText("Transfer verified")).toHaveLength(2);

    fireEvent.click(
      screen.getByRole("button", { name: "Export result CSV" }),
    );

    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
  });

  it("shows ArcScan instead of a retry action when a hash exists", () => {
    render(
      <TransactionPanel
        {...props}
        stage="error"
        hash={result.hash}
        error="The transaction was submitted, but verification failed."
      />,
    );

    expect(
      screen.getByRole("link", { name: /review the hash in arcscan/i }),
    ).toHaveAttribute("href", expect.stringContaining(result.hash));
    expect(
      screen.queryByRole("button", { name: "Try again" }),
    ).not.toBeInTheDocument();
  });
});
