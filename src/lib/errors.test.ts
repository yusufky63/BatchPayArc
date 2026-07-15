import { describe, expect, it } from "vitest";

import {
  getErrorCode,
  getErrorMessage,
  isExplicitWalletRejection,
  toUserFacingError,
} from "./errors";

describe("wallet and RPC error mapping", () => {
  it("finds nested wallet rejection codes", () => {
    const error = { cause: { code: 4001, shortMessage: "User rejected" } };

    expect(getErrorCode(error)).toBe(4001);
    expect(toUserFacingError(error)).toBe(
      "The request was rejected in your wallet. No payment was sent.",
    );
    expect(isExplicitWalletRejection(error)).toBe(true);
  });

  it("does not treat a provider timeout after a wallet request as rejection", () => {
    expect(isExplicitWalletRejection(new Error("provider timeout"))).toBe(false);
    expect(isExplicitWalletRejection({ code: -32000, message: "network error" }))
      .toBe(false);
  });

  it("maps Arc RPC rate limiting instead of hiding it behind a generic error", () => {
    const error = {
      status: 429,
      details: "request limit reached",
      code: -32011,
    };

    expect(getErrorMessage(error)).toContain("request limit reached");
    expect(toUserFacingError(error)).toContain("automatic failover");
  });

  it("distinguishes network reachability and simulation reverts", () => {
    expect(toUserFacingError(new Error("HTTP request failed"))).toContain(
      "could not be reached",
    );
    expect(
      toUserFacingError(new Error("Contract function execution error")),
    ).toContain("simulation reverted");
  });

  it("returns a safe English fallback for unknown provider errors", () => {
    const message = toUserFacingError(new Error("opaque provider failure"));

    expect(message).toContain("unsupported error");
    expect(message).toContain("no transaction was submitted");
  });

  it("reports security blocks without exposing internal calldata", () => {
    const error = {
      name: "BatchExecutionError",
      reason: "unsafe_calldata",
      message: "selector mismatch",
    };

    expect(toUserFacingError(error)).toContain("blocked a transaction");
    expect(toUserFacingError(error)).toContain("allowlisted Arc contracts");
  });

  it("preserves actionable local-history quota errors", () => {
    const error = {
      name: "BatchHistoryError",
      reason: "quota",
      message: "This recipient list cannot fit in the local checkpoint budget.",
    };

    expect(toUserFacingError(error)).toBe(error.message);
  });

  it("never tells a user to retry when a transaction hash may exist", () => {
    const message = toUserFacingError(new Error("receipt decode failure"), {
      transactionSubmitted: true,
    });

    expect(message).toContain("was submitted");
    expect(message).toContain("Do not retry");
    expect(message).toContain("ArcScan");
  });
});
