# BatchPayArc

[Live app](https://batchpayarc.vercel.app) ·
[How it works](https://batchpayarc.vercel.app/how-it-works) ·
[Technical flow](docs/HOW_IT_WORKS.md) ·
[Security model](docs/SECURITY.md) ·
[Testing guide](docs/TESTING.md)

BatchPayArc is a non-custodial, browser-based utility for sending test USDC to
two or more recipients on Arc Testnet. It plans an `N`-row list as
`ceil(N / 100)` sequential transactions of at most 100 recipients, encodes each
payment as an ERC-20
`transfer(address,uint256)` call, and submits each transaction through
`Multicall3From.aggregate3(...)`.

> [!WARNING]
> BatchPayArc is testnet-only experimental software. It does not support
> mainnet or real funds. The code and tests have not received a formal security
> audit.

There is no backend, user account, server database, relayer, or private-key
handling. Versioned run plans and transaction checkpoints are stored in the
current browser's local storage so an interrupted run can be inspected and
resumed. This history is unencrypted and belongs only to that browser profile,
device, and site origin. The connected wallet signs every transaction.

## How it works

1. Compose or import a list of at least 2 EVM recipients and USDC amounts.
2. Validate every row locally and acknowledge intentional duplicate addresses.
3. Deterministically plan the ordered list as `ceil(N / 100)` transactions of
   at most 100 transfers. The planner prevents a one-recipient final chunk; for
   example, 101 rows become `99 + 2`.
4. Simulate the exact `Multicall3From.aggregate3(...)` call, estimate Arc gas,
   and re-check the wallet, chain, and USDC balance before each signature.
5. Submit one wallet-approved transaction per chunk with every subcall set to
   `allowFailure: false`.
6. Verify the finalized receipt and exact USDC `Transfer` event multiset before
   checkpointing the chunk and advancing. Interrupted runs resume at the first
   unfinished checkpoint without replaying verified transactions.

The complete execution, atomicity, and recovery model is documented in
[How BatchPayArc works](docs/HOW_IT_WORKS.md) and on the live
[/how-it-works](https://batchpayarc.vercel.app/how-it-works) page.

## Contracts used

| Component | Arc Testnet address | Use |
| --- | --- | --- |
| Multicall3From | [`0x522fAf9A91c41c443c66765030741e4AaCe147D0`](https://testnet.arcscan.app/address/0x522fAf9A91c41c443c66765030741e4AaCe147D0) | Direct transaction target; executes `aggregate3(Call3[])` while preserving the EOA sender. |
| USDC ERC-20 interface | [`0x3600000000000000000000000000000000000000`](https://testnet.arcscan.app/address/0x3600000000000000000000000000000000000000) | Direct subcall target for `balanceOf`, 6-decimal `transfer`, and receipt event verification. |
| CallFrom precompile | Arc protocol component | Used indirectly by Multicall3From to preserve the original EOA as `msg.sender`; the app does not call it directly. |
| Native USDC system emitter | `0xfffffffffffffffffffffffffffffffffffffffe` | Not a transaction target; its 18-decimal system events are excluded from receipt counts. |

BatchPayArc does not use standard Multicall3 (`0xcA11…CA11`), Permit2,
allowances, `transferFrom`, a relayer, or a custom deployed payment contract.

## What the app does

- Connects an injected EIP-1193 EOA wallet such as MetaMask or Rabby.
- Detects the current chain and asks the wallet to switch to Arc Testnet.
- Reads the linked ERC-20 USDC balance.
- Validates lists of at least 2 recipient addresses and 6-decimal USDC amounts.
- Imports and exports local UTF-8 recipient CSV files.
- Warns about duplicate recipients and requires explicit acknowledgement.
- Splits an `N`-row list into `ceil(N / 100)` ordered, singleton-free chunks of
  no more than 100 recipients; 101 recipients become `99 + 2`.
- Confirms that both USDC and `Multicall3From` have deployed bytecode.
- Simulates `aggregate3`, estimates EIP-1559 fees, and reserves gas before
  requesting a signature.
- Re-checks the wallet account, chain, simulation, gas, and balance immediately
  before submission.
- Sends every subcall with `allowFailure: false`, so one failed transfer reverts
  its transaction. Earlier verified transactions in the same run remain final.
- Waits for each finalized receipt, then verifies an exact multiset of expected
  USDC `Transfer` logs before advancing to the next chunk.
- Stores local progress, hashes, attempts, and receipt checkpoints; interrupted
  runs can resume at the first unfinished chunk without replaying verified ones.
- Shows per-run and per-transaction progress, failures, hashes, and ArcScan
  links.

## Deliberate scope limits

The current repository does **not** implement:

- more than 100 recipients in one transaction
- runs whose immutable plan and checkpoint ledger cannot fit within the
  3,000,000-character local-storage checkpoint budget
- WalletConnect QR/mobile sessions
- Safe, multisig, smart-account, or ERC-4337 flows
- scheduled, recurring, or automatic retries
- saved drafts, accounts, a server database, or synchronized/encrypted history
- email, webhook, or other notifications
- a custom batch contract
- Arc mainnet or any asset other than testnet USDC

## Requirements

- Node.js 22.x; Node.js 22.13+ is recommended
- npm and the committed `package-lock.json`
- an injected browser wallet with an Arc Testnet EOA
- testnet USDC from the [Circle Faucet](https://faucet.circle.com)

## Run locally

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The app uses a Viem fallback transport over four official `.network` Arc
Testnet endpoints. To put a different endpoint first, create `.env.local` before
starting or building:

```dotenv
NEXT_PUBLIC_ARC_RPC_URL=https://your-arc-testnet-rpc.example
```

`NEXT_PUBLIC_ARC_RPC_URL` is intentionally public and is shipped to the browser.
Never put a private key, mnemonic, wallet password, API secret, or other
credential in this repository or in a `NEXT_PUBLIC_*` variable.

For a production-mode local check:

```bash
npm run build
npm start
```

## Use the app

1. Fund an EOA with testnet USDC from the Circle Faucet.
2. Connect MetaMask, Rabby, or another injected EIP-1193 wallet.
3. Switch the wallet to Arc Testnet when prompted.
4. Enter at least 2 recipient addresses and amounts, or import a valid UTF-8
   CSV file.
5. Review the run total, transaction count, next-transaction gas reserve,
   balance, and projected remainder.
6. If an address is repeated, confirm that each repeated row is intentional.
7. Start the run and inspect the destination contract, chain, account, and
   calldata in the wallet before every signature. An `N`-recipient run requires
   `ceil(N / 100)` distinct transactions and wallet confirmations; 101 recipients
   require two transactions planned as `99 + 2`.
8. Keep the page available while each receipt is verified. If the run stops,
   use local transaction history to see the exact chunk and row range, then
   resume or reconcile as allowed by its checkpoint state.

If the app has a transaction hash but cannot verify the receipt, **do not send
that chunk again**. The checkpoint stays in `submitted` state and resume performs
a receipt lookup first. Open the hash in ArcScan and establish the onchain result
before taking any other action.

## Input rules and batch limits

| Rule | Current behavior |
| --- | --- |
| Recipient count per run | Minimum 2; no fixed row-count ceiling. CSV size, browser resources, and the required 3,000,000-character checkpoint impose practical limits. |
| Recipient count per transaction | Minimum 2, maximum 100; the planner avoids a one-recipient final transaction |
| Address | Valid EVM address; the zero address is rejected |
| Amount | Plain positive decimal USDC value |
| Precision | Maximum 6 decimal places |
| Scientific notation | Rejected |
| Duplicate address | Allowed only after explicit acknowledgement |
| Duplicate semantics | Every row is a separate transfer |
| Failure policy | Any failed row reverts its entire transaction; other verified transactions are unaffected |
| Native value | `0`; `aggregate3Value` is not used or supported |

### Bulk runs, Multicall limits, and atomicity

Arc's official `Multicall3From.aggregate3(Call3[])` implementation iterates over
`calls.length`; it does not define a hard call-count constant. That does **not**
make the array unbounded in practice: transaction gas, block gas, calldata,
memory, RPC estimation limits, wallet behavior, and recipient-specific execution
can all lower the usable count. See the official
[`Multicall3From.sol` source](https://github.com/circlefin/arc-node/blob/bd4ab479dc78043ba367c11d4bf513d055315573/contracts/src/batch/Multicall3From.sol#L54-L66),
[batched-transactions concept](https://docs.arc.io/arc/concepts/batched-transactions),
and [gas reference](https://docs.arc.io/arc/references/gas-and-fees).

BatchPayArc therefore keeps 100 as a conservative **per-transaction application
cap**, not as a protocol guarantee. Every chunk is independently simulated and
estimated before its wallet prompt. The deterministic planner preserves input
order, creates `ceil(N / 100)` chunks, and avoids a singleton final chunk; for
example, 101 recipients become `99 + 2`.

Atomicity is transaction-local. Within one chunk, `allowFailure: false` means
one failed transfer reverts every transfer in that transaction. There is no
all-or-nothing guarantee across a multi-transaction run. If a later chunk fails
after earlier chunks were verified, those earlier transfers remain final, the
reverted chunk sends no payments, and subsequent chunks are not attempted.

Checkpoint behavior is intentionally conservative:

| State | Resume behavior |
| --- | --- |
| `verified` | Final for this app flow; never replayed when the run resumes |
| `pending` / proven-unsent `failed` | May start a new explicit attempt after reviewing the immutable stored batch |
| `submitting` | The wallet request began but no hash was checkpointed; broadcast status is ambiguous and the app blocks automatic or manual resend |
| `reverted` | The chunk sent no payments and may be explicitly retried; gas may have been spent |
| `submitted` | Has a hash; resume reconciles its receipt and never auto-resends it |
| `needs_review` | Receipt is final but transfer proof did not match; execution stops and the chunk must not be resent |

### CSV workflow

Use **Import CSV** to select a local file. The browser rejects files larger than
1,250,000 bytes before reading them (shown as 1.25 MB in the UI), and the parser
separately rejects text longer than 1,250,000 JavaScript characters. A valid
import replaces the current recipient list; it does not append or merge. If any
row is invalid, the import does not modify the current list and the UI displays
the first three errors plus the number of additional errors.

After import, review every row and the calculated total. Duplicate recipients
remain separate transfers, are highlighted, and still require the normal
explicit acknowledgement before submission. Importing a new list clears any
previous duplicate acknowledgement.

Use **Export CSV** to download the rows currently shown as
`batchpayarc-recipients.csv`. Export does not mean that the rows passed
validation or were submitted; re-import and submission apply the normal checks.
After a successful verified one-transaction run, **Export result CSV** downloads
the final payment rows as
`batchpayarc-<first-eight-hash-characters>.csv`. The result file is a convenience
for reconciliation, not standalone proof: its content still contains only the
canonical recipient and amount columns, while the full transaction hash and
receipt must be checked in ArcScan. Multi-transaction runs are reconciled through
their per-chunk history and the exportable history JSON.

The CSV format is:

| Property | Behavior |
| --- | --- |
| Canonical header | `recipient,amount` |
| Accepted import alias | `address,amount` |
| Data rows | Minimum 2; no fixed row-count ceiling. File, parser, browser-memory, and checkpoint budgets still apply. |
| Browser file limit | 1,250,000 bytes, displayed as 1.25 MB in the UI |
| Parser text limit | 1,250,000 JavaScript characters |
| Encoding details | Optional UTF-8 BOM, LF/CRLF, ignored blank lines, trimmed fields |
| Quoting | Quoted and multiline fields; doubled quotes are unescaped |
| Validation | Same EVM address, zero-address, amount, precision, and uint256 rules as manual rows |
| Duplicates | Warning with physical CSV row numbers; rows are not deduplicated |
| Import behavior | A wholly valid file replaces the current list; an invalid file changes nothing |
| Compose export | Current visible rows in `batchpayarc-recipients.csv`; rows may not yet be valid or submitted |
| Result export | Verified payment rows in a hash-prefixed filename; the file does not contain receipt metadata |
| Export encoding | Canonical header, CSV escaping, and spreadsheet-formula prefix neutralization |

Example developer usage:

```ts
import { exportRecipientCsv, importRecipientCsv } from "@/lib/csv";

const parsed = importRecipientCsv(csvText);
if (!parsed.isValid) {
  console.error(parsed.errors);
} else {
  const canonicalCsv = exportRecipientCsv(parsed.rows);
}
```

The string API cannot measure the original file size, so non-UI callers must
apply their own byte limit before decoding. It still enforces the independent
1,250,000-character parser limit. The exporter escapes CSV syntax and prefixes
trimmed fields beginning with `=`, `+`, `-`, or `@` with an apostrophe to reduce
spreadsheet-formula execution risk; it does not independently validate rows.

Lists above 100 rows are planned inside the app. Each chunk is still a separate
transaction with its own wallet confirmation, gas cost, hash, receipt, and
atomicity boundary. An `N`-row list produces `ceil(N / 100)` chunks, with the
last two chunks rebalanced when necessary to prevent a singleton final chunk.

## Local transaction history

The app stores a versioned run plan and checkpoint ledger under the current
site origin in browser `localStorage`. Each record includes the sender, ordered
recipient/amount plan, plan and chunk digests, per-chunk state, attempt history,
transaction hashes, and verified receipt metadata. Integer amounts and receipt
fields are serialized as decimal strings and are validated when restored.

This storage is a recovery aid, not a private database or onchain proof:

- it is unencrypted and readable by scripts running on the same origin, browser
  extensions with sufficient access, and anyone who can access the browser
  profile;
- it does not sync across origins, browser profiles, browsers, or devices, and
  clearing site data removes it;
- the history JSON can be exported as an unencrypted, user-controlled
  reconciliation file (the app does not import it), and completed records can
  be removed or cleared from the UI;
- unfinished runs are never removed by automatic retention; up to 20 completed
  runs are kept and older completed records are trimmed first;
- the complete serialized history envelope has an application budget of
  3,000,000 JavaScript characters. This is a practical resource limit, not a
  promise that every list size will fit: the browser's own storage quota and
  available memory can be lower; and
- the immutable plan must be synchronously checkpointed before the first wallet
  request. If the list cannot fit alongside retained unfinished history, no
  wallet request is opened and no transaction starts. If a later required hash
  or receipt checkpoint cannot be persisted, execution stops before advancing
  to another chunk.

A short-lived, best-effort local lease discourages two tabs on the same origin
from executing the same run concurrently. It is not a cross-device lock or a
replacement for checking the wallet and ArcScan.

## Arc Testnet configuration

Values below were checked against official Arc documentation on 15 July 2026.

| Setting | Value |
| --- | --- |
| Network | Arc Testnet |
| Chain ID, decimal | `5042002` |
| Chain ID, hexadecimal | `0x4CEF52` |
| App RPC pool | Blockdaemon, dRPC, primary, then QuickNode under `.arc.network` |
| Explorer | `https://testnet.arcscan.app` |
| Native gas token | USDC, 18-decimal native accounting |
| USDC ERC-20 interface | `0x3600000000000000000000000000000000000000` |
| Multicall3From | `0x522fAf9A91c41c443c66765030741e4AaCe147D0` |
| System USDC event emitter | `0xfffffffffffffffffffffffffffffffffffffffe` |

`5042002` converts to `0x4CEF52`, which is also the value returned by live
`eth_chainId` checks. Always validate the decimal/hex pair when manually adding
the network.

### RPC hostname note

Official Arc pages were inconsistent at the verification date:

- Connect-to-Arc, frontend, and batch-transfer examples used
  `rpc.testnet.arc.network`.
- The dedicated RPC reference used `rpc.testnet.arc.io`.

The installed Viem `arcTestnet` definition and this application's fallback pool
use `.network`. Live checks through the official dRPC and Blockdaemon endpoints
under both suffixes returned chain ID `0x4cef52`. A
`NEXT_PUBLIC_ARC_RPC_URL` override becomes the first transport while the official
pool remains available as fallback. Verify `eth_chainId` before trusting a
replacement endpoint.

Without an override, the browser transport order is:

1. `https://rpc.blockdaemon.testnet.arc.network`
2. `https://rpc.drpc.testnet.arc.network`
3. `https://rpc.testnet.arc.network`
4. `https://rpc.quicknode.testnet.arc.network`

## USDC and gas accounting

Arc exposes one underlying USDC balance through two interfaces:

| Interface | Precision | Used here for |
| --- | --- | --- |
| ERC-20 USDC | 6 decimals | `balanceOf`, payment amounts, and `Transfer` logs |
| Native USDC | 18 decimals | gas accounting and native balance sufficiency |

The app performs integer arithmetic with `bigint`; it does not use floating-point
math for transaction amounts. Before submission it converts the payment total
to native precision and checks:

```text
paymentTotal6 * 10^12 + gasReserve18 <= nativeBalance18
```

The gas reserve uses the larger of the current fee estimate and Arc's documented
20 Gwei minimum, with a 20% gas buffer. The receipt displays the actual cost.

An ERC-20 USDC transfer can produce both a 6-decimal log from the USDC contract
and an 18-decimal native system log. Receipt verification intentionally counts
only logs emitted by `0x3600...0000`, from the connected sender, and matches the
complete recipient/amount multiset. This avoids double-counting the system log.

## Transaction and trust model

```text
Injected EOA wallet
        |
        | 1-N sequential wallet signatures
        v
BatchPayArc local run ledger
        |
        | each verified receipt checkpoints progress
        v
Arc Multicall3From (one aggregate3 transaction per chunk)
        |
        | CallFrom sender-preserving subcalls, max 100 by app policy
        v
Arc USDC ERC-20 interface
        |
        +--> transfer recipient 1
        +--> transfer recipient 2
        +--> ... up to recipient 100
```

`Multicall3From` preserves the original EOA as `msg.sender` for each USDC call.
It does not emit a batch-specific success event, so the app verifies the target
USDC events in every receipt before advancing. Calls must originate from an EOA;
intermediary contract and value-forwarding patterns are outside the supported
model.

The app checks that bytecode exists at the configured USDC and Multicall3From
addresses, but does not pin either bytecode hash. It also relies on the
configured RPC, wallet,
official predeploy addresses, Arc execution rules, and the integrity of the
served frontend. See [the security model](docs/SECURITY.md) before deployment or
use.

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/app/providers.tsx` | Wagmi, injected-wallet, RPC fallback, and query configuration |
| `src/components/batch-pay-app.tsx` | User flow and transaction orchestration |
| `src/components/csv-controls.tsx` | Local CSV file import, feedback, and download controls |
| `src/components/recipient-list.tsx` | Manual recipient editor |
| `src/components/batch-history-panel.tsx` | Local run progress, checkpoints, resume/reconcile, and history controls |
| `src/components/transaction-panel.tsx` | Pending, error, verified receipt, and result-CSV UI |
| `src/hooks/use-batch-preview.ts` | Bytecode check, simulation, gas, and funding preview |
| `src/hooks/use-batch-job-runner.ts` | Sequential chunk execution, receipt reconciliation, and conservative retry rules |
| `src/hooks/use-batch-history.ts` | Client-only versioned local-storage history and cross-tab synchronization |
| `src/lib/arc.ts` | Arc constants, official RPC pool, and Multicall3From ABI |
| `src/lib/batch.ts` | Validation, calldata, accounting, and receipt verification |
| `src/lib/batch-job.ts` | Deterministic run planning, singleton-free chunking, progress, and state transitions |
| `src/lib/batch-history.ts` | Strict history serialization, retention, corruption checks, and execution leases |
| `src/lib/csv.ts` | Validated CSV parsing and canonical export helpers |
| `src/lib/errors.ts` | Wallet/RPC error mapping |
| `src/lib/format.ts` | Integer-safe display formatting |

## Quality commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | ESLint checks |
| `npm run typecheck` | TypeScript without emitting files |
| `npm test` | Run Vitest once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run build` | Create a production Next.js build |
| `npm run check` | Lint, typecheck, test, then build |

The automated suite does not replace funded Arc Testnet testing. Standard local
EVMs such as Anvil cannot reproduce all Arc-specific behavior, including native
USDC precompiles, system events, blocklist enforcement, and sender preservation.
See [Testing](docs/TESTING.md) for the manual matrix.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No wallet is listed | Install/unlock MetaMask, Rabby, or another injected EIP-1193 wallet, then reload. WalletConnect is not implemented. |
| Connection or signature was rejected | Re-open the wallet and approve only after reviewing the account, Arc Testnet chain, and transaction. Error `4001` means the user rejected the request. |
| Wrong-network banner remains | Switch to chain ID `5042002`. If adding it manually, use hex `0x4CEF52`, the configured RPC, symbol `USDC`, and ArcScan explorer. |
| Wallet labels the gas asset as ETH | Some wallets do not display custom gas tokens correctly. Arc uses native USDC; the app's amounts and fees remain denominated in USDC. |
| Insufficient USDC | The same underlying balance must cover both the payment total and gas. Request test USDC or reduce the batch. |
| CSV import is rejected | Use a UTF-8 file no larger than 1,250,000 bytes (shown as 1.25 MB in the UI) with `recipient,amount` or `address,amount`, exactly two columns, and at least 2 valid data rows. There is no fixed row-count ceiling, but the parser and checkpoint budgets still apply. Reported row numbers refer to physical CSV rows. |
| Valid CSV replaced existing rows | This is intentional: import replaces the current list rather than merging it. Export the current list first if it must be retained. |
| Simulation fails | Re-check every address and amount, the sender's balance, recipient restrictions/blocklisting, RPC chain ID, and deployed contract addresses. |
| RPC returns `429` or times out | The app normally advances through its fallback pool. If all providers fail, configure another trusted Arc Testnet endpoint with `NEXT_PUBLIC_ARC_RPC_URL`, restart/rebuild, and verify `eth_chainId`. |
| A transaction hash exists but the UI errors | Do not retry blindly. Resume the saved run to reconcile its receipt and inspect the hash in ArcScan. A submitted checkpoint is never auto-resubmitted. |
| The wallet/RPC failed without returning a hash | If the wallet request had already started, broadcast status is ambiguous. The app leaves the batch non-retryable as `submitting`; review wallet activity, sender nonce, and ArcScan before taking any action. Only explicit wallet rejection is treated as proven unsent. |
| Receipt succeeded but transfer proof is incomplete | Do not resend. Compare USDC-contract `Transfer` logs, sender, recipients, amounts, and multiplicity in ArcScan. |
| A bulk run stopped partway through | Open local transaction history. Verified chunks remain final; the panel identifies the current batch, row range, total, and immutable payment snapshot. Only `pending`, proven-unsent `failed`, or `reverted` chunks are retryable, and resume requires explicit snapshot review. |
| History is missing on another browser/device | History is local to one browser profile and origin; it is not synchronized. Return to the original browser. Exported history JSON can support manual reconciliation, but the app does not import it. |

## Official Arc references

- [Connect to Arc](https://docs.arc.io/arc/references/connect-to-arc)
- [RPC endpoints](https://docs.arc.io/arc/references/rpc-endpoints)
- [Contract addresses](https://docs.arc.io/arc/references/contract-addresses)
- [Batched transactions](https://docs.arc.io/arc/concepts/batched-transactions)
- [Send batch USDC transfers](https://docs.arc.io/arc/tutorials/batch-usdc-transfers)
- [Gas and fees](https://docs.arc.io/arc/references/gas-and-fees)
- [Transaction lifecycle](https://docs.arc.io/integrate/wallets/transaction-lifecycle)
- [Deterministic finality](https://docs.arc.io/arc/concepts/deterministic-finality)
- [USDC system events](https://docs.arc.io/arc/references/usdc-system-events)
- [EVM differences](https://docs.arc.io/arc/references/evm-differences)
- [`Multicall3From.aggregate3` source](https://github.com/circlefin/arc-node/blob/bd4ab479dc78043ba367c11d4bf513d055315573/contracts/src/batch/Multicall3From.sol#L54-L66)

## Security and disclaimer

Read [Security](docs/SECURITY.md) and [Testing](docs/TESTING.md) before using or
deploying the app.

This repository is a testnet demonstration, not a wallet, payment processor,
custodian, financial product, security audit, or guarantee of contract/network
behavior. Review the code, official Arc documentation, current deployed
addresses, transaction calldata, and wallet prompt yourself.
