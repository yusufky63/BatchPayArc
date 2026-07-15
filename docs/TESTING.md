# Testing BatchPayArc

BatchPayArc combines deterministic client-side logic with Arc-specific onchain
behavior. Both automated tests and funded Arc Testnet checks are required for
meaningful confidence.

> [!IMPORTANT]
> Passing tests and manual review are not a formal security audit. Local EVM
> tools cannot reproduce all Arc protocol extensions.

## Install and run checks

Use Node.js 22.x (22.13+ recommended) and the committed lockfile:

```bash
npm ci
npm run check
```

`npm run check` runs, in order:

1. `npm run lint`
2. `npm run typecheck`
3. `npm test`
4. `npm run build`

Individual commands:

| Command | Purpose |
| --- | --- |
| `npm run lint` | ESLint across the repository |
| `npm run typecheck` | TypeScript validation with no emit |
| `npm test` | One Vitest run in jsdom |
| `npm run test:watch` | Interactive Vitest watch mode |
| `npm run build` | Production Next.js compilation |

There is currently no browser E2E runner, coverage threshold, CI workflow, or
automated funded-testnet suite in the repository.

## What the automated suite covers

The current Vitest/Testing Library tests exercise:

- 2+ row run validation with no fixed total-recipient ceiling, plus the
  100-recipient single-transaction guard;
- invalid EVM and zero-address rejection;
- positive plain-decimal parsing and 6-decimal precision;
- uint256 bounds and `bigint` totals;
- case-insensitive duplicate detection;
- Arc Testnet configuration, ordered RPC fallback, and wallet/RPC error mapping;
- CSV header aliases, BOM/line-ending/blank-line handling, quoting, physical row
  mapping, malformed input, the 1.25 MB resource limit, large-list imports,
  canonical escaped
  export, and spreadsheet-formula prefix neutralization;
- browser CSV controls for successful replacement, invalid-import preservation,
  physical-row feedback, and current-row download;
- verified receipt rendering and result-CSV download;
- strict USDC/Multicall3From allowlists, canonical ERC-20 transfer calldata,
  and `allowFailure: false` calls;
- deterministic job plans and digests, input-order preservation, 20,000-row
  stress cases, 100-recipient chunks, singleton avoidance (`101 -> 99 + 2`), and
  per-chunk progress/state transitions;
- runner orchestration for immutable multi-chunk completion snapshots, exact run
  identity on errors, explicit wallet rejection versus ambiguous no-hash
  failures, submitted-hash reconciliation without resend, and verified-receipt
  gating before the next chunk;
- versioned local-history serialization, decimal `bigint` round trips, strict
  corruption/state-evidence checks, completed-run retention, unfinished-run
  preservation, and local execution leases;
- `aggregate3` calldata, selector, nonpayable semantics, and zero native value;
- 6-to-18-decimal conversion and buffered gas accounting;
- exact receipt-log multiset verification bound to the expected chain,
  transaction target, sender, USDC emitter, recipients, amounts, and
  multiplicity;
- exclusion of the 18-decimal native system emitter and unrelated senders;
- display formatting; and
- recipient editor behavior and accessible field errors.

Tests are intentionally deterministic and do not use a private key, wallet
extension, live token balance, or production service.

## Documentation-safe RPC smoke checks

Before a manual run, query the configured endpoint without signing anything.

```bash
curl --request POST "https://rpc.testnet.arc.network" \
  --header "content-type: application/json" \
  --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'
```

Expected result:

```json
{"jsonrpc":"2.0","id":1,"result":"0x4cef52"}
```

Confirm that Multicall3From has nonempty code:

```bash
curl --request POST "https://rpc.testnet.arc.network" \
  --header "content-type: application/json" \
  --data '{"jsonrpc":"2.0","method":"eth_getCode","params":["0x522fAf9A91c41c443c66765030741e4AaCe147D0","latest"],"id":1}'
```

The `result` must be neither missing nor `0x`. A nonempty result alone does not
authenticate the code; it is only a deployment sanity check.

Repeat `eth_getCode` for the USDC interface at
`0x3600000000000000000000000000000000000000`; its result must also be nonempty.

An HTTP `429` or JSON-RPC `-32011 request limit reached` indicates provider rate
limiting, not a different chain. Confirm that the app advances through its
official fallback pool. If the pool is exhausted, select another trusted endpoint
from the official
[Arc RPC reference](https://docs.arc.io/arc/references/rpc-endpoints), configure
`NEXT_PUBLIC_ARC_RPC_URL`, restart/rebuild, and repeat `eth_chainId`.

## Manual browser prerequisites

- MetaMask, Rabby, or another injected EIP-1193 wallet
- a disposable EOA selected in that wallet
- Arc Testnet configured with chain ID `5042002` (`0x4CEF52`)
- test USDC from the [Circle Faucet](https://faucet.circle.com)
- two or more controlled recipient addresses
- the ArcScan explorer open for independent receipt inspection

Do not put the manual-test wallet's key or mnemonic in an environment variable.
The browser wallet must perform all signing.

## Manual UI matrix

### Wallet and chain

- No installed wallet: show a useful no-provider message.
- Locked wallet: surface the connection failure without losing recipient input.
- User rejects connection: remain disconnected.
- Multiple injected wallets: allow the intended provider to be selected.
- Wrong chain: retain rows and offer Arc Testnet switching.
- User rejects chain switch: do not submit.
- Account or chain changes while preparing: abort before signature.
- Wallet labels gas as ETH: app UI still labels the balance and fee as USDC.

### Input validation

- Fewer than 2 rows are blocked. Lists above 100 rows are planned as multiple
  transactions; BatchPayArc imposes no fixed total-recipient count ceiling.
- Invalid and zero addresses are rejected.
- `0`, negative, scientific-notation, malformed, and over-6-decimal amounts are
  rejected.
- The smallest valid amount, `0.000001`, remains exact.
- Duplicate addresses require acknowledgement and remain separate rows.
- Editing a row clears stale duplicate acknowledgement.
- The displayed total matches an independent integer calculation.
- 101 rows are reported as two transactions of 99 and 2; no one-recipient final
  transaction is produced.
- A large list reports the expected number of transactions and preserves every
  source-row range without creating a one-recipient final transaction.

### CSV-originated lists

Test both the browser controls and the underlying
`importRecipientCsv`/`exportRecipientCsv` functions:

- accept canonical `recipient,amount` and alias `address,amount` headers;
- accept an optional UTF-8 BOM, LF/CRLF, real blank lines, surrounding
  whitespace, quoted/multiline fields, and doubled quotes;
- reject missing/invalid headers, malformed quotes, and unexpected column
  counts with physical row numbers;
- apply domain validation and duplicate warnings to the correct physical rows;
- accept 2+ data rows with no fixed row-count ceiling;
- reject browser-selected files above 1,250,000 bytes before parsing and direct
  input strings above 1,250,000 JavaScript characters;
- replace the current list after a wholly valid import, but leave it unchanged
  after any invalid import;
- display no more than three detailed import errors plus the remaining count;
- reset stale duplicate acknowledgement and require confirmation for imported
  duplicate addresses;
- allow the same file to be selected again after the file input is reset;
- disable import and export while a transaction is in progress;
- download current rows as `batchpayarc-recipients.csv` with the canonical
  header, CSV escaping, and formula-prefix neutralization; and
- after a verified one-transaction run, download result rows as
  `batchpayarc-<first-eight-hash-characters>.csv` and confirm that the file
  remains a two-column recipient/amount list rather than receipt proof; and
- export large valid lists without imposing a row-count ceiling.

Confirm that exported recipient rows are not presented as validated or
submitted, and that importing a new file replaces rather than merges the visible
list. A reload/reset does not restore an unsubmitted draft. Lists above 100 are
split by the run planner; every chunk remains an independent transaction and
atomicity boundary.

### Preview and funding

- A valid list triggers simulation and a gas estimate.
- The same USDC balance covers both payment value and gas.
- Exact sufficiency succeeds; a one-unit shortfall is blocked.
- A recipient restriction/blocklist or failed subcall fails simulation.
- A missing Multicall3From deployment produces an error rather than a signature
  prompt.
- RPC timeout/rate limiting advances through the fallback pool; an explicit
  override is recoverable after changing the endpoint and restarting the app.

### Submission and receipt

- User rejection at the signature stage sends nothing.
- A 2-recipient batch produces one transaction and two expected ERC-20 USDC
  `Transfer` logs.
- A 100-recipient batch is attempted as one transaction and, if simulation/gas
  estimation accepts it, produces 100 expected ERC-20 logs.
- A 101-recipient run asks for two sequential wallet confirmations (99 and 2).
  For a general list of `N` recipients, confirm that every planned chunk has at
  most 100 recipients and that each transaction has an independent hash, gas
  charge, receipt, and proof.
- A chunk that exceeds current gas/block/calldata/provider constraints fails
  before signing; no later chunk starts.
- A forced subcall failure reverts its whole transaction; no recipient in that
  chunk receives funds, but the sender may spend gas. Previously verified chunks
  remain final and later chunks remain unattempted.
- Each receipt is treated as final on Arc and verified before the next wallet
  prompt.
- The history view shows the current batch, source row range, hash, attempts, and
  verified recipient progress.
- Result CSV export contains the finalized payment rows, uses the expected
  hash-prefix filename for a one-transaction run, and is reconciled against the
  full hash in ArcScan.
- ArcScan links use `https://testnet.arcscan.app/tx/<hash>`.
- Native system-emitter logs do not double the payment count.
- Repeated identical recipient/amount rows are verified with exact multiplicity.
- A successful receipt with missing/extra expected logs records `needs_review`,
  stops the run, and never offers resubmission.
- A timeout after a hash exists preserves `submitted`; resume performs a receipt
  lookup and never auto-resends the transaction.
- A final reverted receipt records `reverted` and permits only an explicit new
  attempt for that same row range.

### Local history, interruption, and resume

- Reload after one or more verified chunks; verified chunks are skipped and the
  first unfinished row range is shown.
- Pause after a verified chunk; no later wallet prompt appears until explicit
  resume.
- Complete a multi-transaction run; the immutable completion summary locks the
  original composer until the user explicitly creates a separate blank ledger.
- Return an explicit wallet rejection before a hash; the attempt becomes
  proven-unsent `failed` and may be explicitly retried.
- Return a provider timeout/network error after the wallet request begins but
  before a hash is returned; the attempt remains `submitting`, no retry action is
  exposed, and wallet/nonce/ArcScan review is required.
- Resume with the wrong account or chain; execution remains blocked without
  modifying checkpoints.
- Restore a `submitted` checkpoint with a pending or unavailable receipt; the
  hash remains visible, no new transaction is sent, and ArcScan review is
  requested.
- Restore a `submitted` checkpoint with a success receipt and exact logs; it
  becomes `verified` and only then may the next chunk start.
- Restore a `submitted` checkpoint with a reverted receipt; it becomes
  `reverted` and requires an explicit retry.
- Restore a final receipt with missing, extra, wrong-sender, wrong-emitter, or
  wrong-multiplicity logs; it becomes `needs_review` and cannot be retried.
- Inject malformed JSON, a future schema version, altered address/amount/order,
  plan digest, hash, or impossible state/attempt evidence; history loading must
  fail closed and new runs must remain blocked until the data is cleared.
- Fill storage until completed records are pruned oldest-first; unfinished runs
  remain. If unfinished data cannot fit or a write throws, no later chunk starts.
- Open the same run in two same-origin tabs; the best-effort lease should block
  the second runner while the first lease remains valid. Treat this as a guard,
  not a distributed-lock guarantee.
- Export history and inspect that its JSON contains sensitive sender, recipient,
  amount, hash, and receipt data. Confirm the UI warns that it is local and
  unencrypted.
- Clear completed history and confirm unfinished/submitted/review-required
  checkpoints are preserved or clearing is refused as appropriate.
- Clear site data outside the app and confirm history is lost; it must not be
  described as synchronized or cross-device recovery.

### Accessibility and responsive behavior

- Complete the primary flow using only a keyboard.
- Check visible focus, input labels, `aria-invalid`, error descriptions, and live
  transaction status.
- Navigate a list longer than 100 rows with the recipient pagination controls;
  page status, row ranges, labels, validation focus, and duplicate feedback must
  still refer to global source-row numbers.
- Verify the wallet popover closes with Escape and outside click.
- Test narrow mobile and wide desktop layouts without clipped fields/actions.
- Test browser zoom and reduced-motion preferences.

## Arc-specific integration limits

The official
[`Multicall3From.aggregate3` source](https://github.com/circlefin/arc-node/blob/bd4ab479dc78043ba367c11d4bf513d055315573/contracts/src/batch/Multicall3From.sol#L54-L66)
loops over `calls.length` and defines no fixed call-count maximum. Do not turn
that observation into an unlimited-capacity test expectation. Gas, block gas,
calldata, memory, provider estimation, wallet behavior, and target execution all
affect the usable size. The 100-recipient chunk size is an application policy;
keep testing simulation and estimation for every transaction. See Arc's
[batched-transactions](https://docs.arc.io/arc/concepts/batched-transactions) and
[gas-and-fees](https://docs.arc.io/arc/references/gas-and-fees) references.

Arc's [EVM differences](https://docs.arc.io/arc/references/evm-differences)
state that standard local EVM simulation such as Anvil cannot reproduce every
Arc behavior. In particular, local tests are not final evidence for:

- native USDC precompiles and 18-decimal native accounting;
- EIP-7708 native system `Transfer` events;
- USDC blocklist enforcement;
- CallFrom sender preservation used by Multicall3From; or
- current testnet fee/finality behavior.

Run final integration tests through an Arc Testnet RPC with the same wallet and
receipt-verification path intended for use. Keep transaction hashes and the
tested commit ID as evidence, but never store wallet secrets.

## Review checklist for changes

When transaction logic changes:

1. Add or update deterministic unit tests first.
2. Run `npm run check`.
3. Review the generated target address, selector, arguments, `value`, chain ID,
   gas fields, and failure policy.
4. Repeat the relevant manual browser cases.
5. Execute the smallest funded Arc Testnet case.
6. Independently inspect receipt status and USDC logs in ArcScan.
7. Update `README.md`, `docs/SECURITY.md`, and this file if assumptions or scope
   changed.

Do not describe review, tests, simulation, or a successful testnet transaction
as a formal audit.
