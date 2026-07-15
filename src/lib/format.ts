import { formatUnits } from "viem";

function groupInteger(value: string) {
  const negative = value.startsWith("-");
  const digits = negative ? value.slice(1) : value;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `-${grouped}` : grouped;
}

export function formatTokenAmount(
  value: bigint,
  decimals: number,
  options: { minimumFractionDigits?: number; maximumFractionDigits?: number } = {},
) {
  const minimum = options.minimumFractionDigits ?? 0;
  const maximum = options.maximumFractionDigits ?? decimals;
  const [whole, rawFraction = ""] = formatUnits(value, decimals).split(".");
  const limited = rawFraction.slice(0, maximum);
  const trimmed = limited.replace(/0+$/, "");
  const fraction = trimmed.padEnd(minimum, "0");

  return fraction ? `${groupInteger(whole)}.${fraction}` : groupInteger(whole);
}

export function formatUsdc6(value: bigint) {
  return formatTokenAmount(value, 6, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

export function formatNativeUsdc(value: bigint) {
  return formatTokenAmount(value, 18, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  });
}

export function formatWalletBalance(value: bigint) {
  return formatTokenAmount(value, 6, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
