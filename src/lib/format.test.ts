import { describe, expect, it } from "vitest";

import {
  formatNativeUsdc,
  formatTokenAmount,
  formatUsdc6,
  formatWalletBalance,
} from "./format";

describe("formatTokenAmount", () => {
  it("preserves the smallest unit for a 6-decimal value", () => {
    expect(formatUsdc6(1n)).toBe("0.000001");
    expect(formatUsdc6(1_234_567n)).toBe("1.234567");
  });

  it("formats an 18-decimal value from the correct base unit", () => {
    expect(
      formatTokenAmount(1n, 18, { maximumFractionDigits: 18 }),
    ).toBe("0.000000000000000001");
    expect(formatNativeUsdc(1_234_567_890_123_456_789n)).toBe(
      "1.234567",
    );
  });

  it("uses English comma grouping and a decimal point", () => {
    expect(formatUsdc6(12_345_678_900_000n)).toBe("12,345,678.90");
    expect(
      formatTokenAmount(-1_234_567_890n, 6, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      }),
    ).toBe("-1,234.56789");
  });

  it("keeps trailing zeroes within the configured precision bounds", () => {
    expect(formatTokenAmount(1_000_000n, 6)).toBe("1");
    expect(
      formatTokenAmount(1_230_000n, 6, {
        minimumFractionDigits: 4,
        maximumFractionDigits: 6,
      }),
    ).toBe("1.2300");
    expect(
      formatTokenAmount(1_234_567n, 6, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      }),
    ).toBe("1.2345");
    expect(formatNativeUsdc(2_000_000_000_000_000_000n)).toBe("2.0000");
    expect(formatWalletBalance(1_239_999n)).toBe("1.23");
  });
});
