import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const RECIPIENT_COUNT = 1_000;
const AMOUNT_USDC = "0.000001";
const CSV_HEADER = "recipient,amount";
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;

const testDataDirectory = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(
  testDataDirectory,
  "batchpayarc-1000-test-recipients.csv",
);

// Keep this generator intentionally non-configurable: it must never write
// outside this repository's dedicated test-data directory.
if (!outputPath.startsWith(`${resolve(testDataDirectory)}${sep}`)) {
  throw new Error("Refusing to write outside the test-data directory.");
}

function createUniqueAddresses(count) {
  const addresses = new Set();

  while (addresses.size < count) {
    const address = `0x${randomBytes(20).toString("hex")}`;
    if (address !== ZERO_ADDRESS) addresses.add(address);
  }

  return [...addresses];
}

const addresses = createUniqueAddresses(RECIPIENT_COUNT);
const csv = [
  CSV_HEADER,
  ...addresses.map((address) => `${address},${AMOUNT_USDC}`),
].join("\n");

if (
  addresses.length !== RECIPIENT_COUNT ||
  new Set(addresses).size !== RECIPIENT_COUNT
) {
  throw new Error("Generated recipient addresses are not unique.");
}

if (Buffer.byteLength(csv, "utf8") > 1_000_000) {
  throw new Error("Generated CSV exceeds the application's 1 MB fixture limit.");
}

await mkdir(testDataDirectory, { recursive: true });
await writeFile(outputPath, csv, { encoding: "utf8", mode: 0o600 });

console.log(
  `Generated ${RECIPIENT_COUNT} synthetic recipients at ${outputPath}`,
);
console.log(
  "These addresses have no known private keys. Never send real or mainnet funds to them.",
);
