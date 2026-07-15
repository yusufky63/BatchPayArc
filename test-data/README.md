# Synthetic recipient fixtures

`batchpayarc-1000-test-recipients.csv` contains 1,000 unique,
syntactically valid EVM addresses for local CSV import and queue testing.
Every recipient amount is the minimum positive USDC unit (`0.000001`), so the
file totals `0.001 USDC`.

Regenerate it from the repository root with:

```powershell
node test-data/generate-evm-recipient-csv.mjs
```

The generator uses `node:crypto`, has no configurable output path, and writes
only inside this `test-data` directory. The generated addresses have no known
private keys. Never send real or mainnet funds to them.
