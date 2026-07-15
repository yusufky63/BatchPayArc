# Security policy and threat model

BatchPayArc is experimental, testnet-only software. It has not undergone a
formal security audit. Automated tests, code review, simulation, and successful
Arc Testnet transactions are useful evidence, but none of them constitutes an
audit or a guarantee of safety.

## Supported security scope

The supported flow is intentionally narrow:

- Arc Testnet only
- injected EIP-1193 browser wallet
- directly controlled EOA sender
- at least 2 linked ERC-20 USDC transfers per run, with no fixed total-recipient
  ceiling imposed by the application
- deterministic, singleton-free chunks of 2-100 transfers per transaction
- predeployed Arc `Multicall3From.aggregate3`
- `allowFailure: false` for every subcall
- no native value attached to the aggregate call

Mainnet, real funds, WalletConnect sessions, Safe/multisig, smart accounts,
relayers, paymasters, `aggregate3Value`, arbitrary target contracts, browser CSV
uploads to a server, and unattended execution are not supported. CSV and history
export are local browser conveniences and are not trusted approval sources.
Run history is persisted in unencrypted browser local storage; selected,
downloaded, and stored data remain subject to the user's browser, device, origin,
and filesystem security.

The absence of a fixed total-recipient count is not a capacity guarantee.
Browser memory and CPU, the 1,250,000-byte/character CSV guards, the
3,000,000-character serialized-history guard, browser storage quota, wallet and
RPC behavior, calldata, and Arc transaction/block gas impose practical limits.

Only the current repository state is maintained. There are no published
supported release lines or backwards-compatibility guarantees.

## Assets to protect

- The connected EOA's testnet USDC balance.
- The exact recipient, amount, and multiplicity of each intended payment.
- The atomicity of each transaction and the correct ordering/checkpointing of a
  multi-transaction run.
- The user's understanding of the chain, account, destination contract, and gas
  cost they authorize.
- The integrity of the receipt and post-transaction verification result.
- The confidentiality and integrity of any local recipient CSV before its
  contents become public through an onchain transaction.
- The confidentiality and integrity of local run plans, attempts, hashes, and
  receipt checkpoints.
- Wallet secrets, which must never enter the application or repository.

Recipient addresses, amounts, sender, calldata, and events are public onchain
data. BatchPayArc does not provide payment privacy.

## Trust boundaries and assumptions

| Boundary | Assumption |
| --- | --- |
| Browser and operating system | Not compromised; the loaded application bundle is the intended bundle. |
| Browser local storage | Available, origin-isolated as the browser promises, and not maliciously modified by same-origin code or extensions. |
| Wallet extension | Correctly protects keys, reports the selected account/chain, and shows an honest signing prompt. |
| User | Verifies the site origin, wallet account, Arc Testnet, recipients, total, and contract before signing. |
| RPC provider | Serves Arc Testnet state and receipts for chain ID `5042002` without malicious omission or fabrication. |
| Arc Testnet | Execution, finality, native USDC, CallFrom, and blocklist behavior match current official documentation. |
| Predeploys | USDC and Multicall3From remain at the documented addresses with expected behavior. |
| Dependencies/build | npm packages, lockfile, build system, hosting, and DNS/CDN are not compromised. |

The app does not use RPC quorum, proof verification, TLS pinning, bytecode-hash
pinning, contract upgrade monitoring, or an independent indexer. Nonempty-code
checks at the USDC and Multicall3From addresses detect an obviously wrong
chain/address but do not prove that either bytecode deployment is authentic.

## Pinned network and contract assumptions

| Item | Expected value |
| --- | --- |
| Arc Testnet chain ID | `5042002` (`0x4CEF52`) |
| USDC ERC-20 interface | `0x3600000000000000000000000000000000000000` |
| Multicall3From | `0x522fAf9A91c41c443c66765030741e4AaCe147D0` |
| Native USDC system emitter | `0xfffffffffffffffffffffffffffffffffffffffe` |

These are Arc Testnet assumptions, not mainnet addresses. Re-check the official
[contract address](https://docs.arc.io/arc/references/contract-addresses) and
[connection](https://docs.arc.io/integrate/connect-to-arc) references before
each deployment and after any testnet reset or announced migration.

Official Arc documentation currently shows both `.network` and `.io` RPC
hostnames. The app uses an ordered fallback pool of official `.network`
Blockdaemon, dRPC, primary, and QuickNode endpoints. A public
`NEXT_PUBLIC_ARC_RPC_URL` override is tried first while the official pool remains
available. Treat every endpoint as part of the trusted deployment configuration
and verify chain ID `0x4cef52`.

## Implemented controls

| Risk | Current control |
| --- | --- |
| Invalid or zero recipient | Viem address validation and explicit zero-address rejection. |
| Decimal/rounding error | Plain decimal parser, maximum 6 decimals, `bigint` arithmetic, and uint256 bounds. |
| Accidental duplicate | Case-insensitive duplicate warning plus explicit user acknowledgement; multiplicity is retained. |
| Partial payout | Every subcall has `allowFailure: false`; a failing transfer reverts the aggregate transaction. |
| Cross-transaction ambiguity | Input order, chunk boundaries, plan digests, per-chunk attempts, hashes, and verified receipts are checkpointed locally before a later chunk begins. |
| Arbitrary target or calldata | Domain builders allowlist the Arc Testnet USDC/Multicall3From addresses and decode/re-encode every canonical `transfer(address,uint256)` call. |
| Wrong contract/network | Fixed chain/address constants, chain checks, and nonempty USDC and Multicall3From bytecode checks. |
| Stale preview | Validation, simulation, fee estimate, and funding check are repeated at submission. |
| Account/chain changed mid-flow | The live connection is compared with the snapshotted sender and Arc chain immediately before signing. |
| Insufficient gas balance | Payment total is converted from 6 to 18 decimals and checked with a 20% buffered gas reserve. |
| Underpriced transaction | `maxFeePerGas` is floored at the documented Arc Testnet 20 Gwei minimum. |
| Double click / same-origin tabs | Page-level busy state plus a short-lived, best-effort local lease reduce concurrent execution of the same run. |
| Forged/unrelated transfer log | Receipt parser filters by exact USDC emitter and sender. |
| Duplicate system event | Native system-emitter logs are excluded from ERC-20 payment verification. |
| Missing/extra transfer | Expected and actual recipient/amount entries are compared as an exact multiset. |
| Pathological receipt size | Receipt verification refuses more than 512 logs. |
| Oversized CSV | The file picker rejects files over 1,250,000 bytes before reading; the parser also rejects strings over 1,250,000 JavaScript characters. |
| Invalid CSV mutation | Imported rows replace the current list only when the whole file passes parsing and domain validation. |
| CSV formula injection | Export prefixes trimmed fields beginning with `=`, `+`, `-`, or `@` before applying CSV escaping. |
| Blind retry after uncertain result | A submitted hash is checkpointed and reconciled before any further action; it is never automatically resent. |
| Corrupt or incompatible history | Strict version, shape, range, address, hash, ordering, state-evidence, and recomputed plan-digest checks block execution until the data is cleared. |
| Local-storage quota failure | Serialized history is capped at 3,000,000 characters and oldest completed runs are pruned first. The full initial plan and each attempt-start checkpoint must persist before the wallet is invoked; failure stops that transaction before its wallet prompt. |

The root `postcss` override pins the full dependency tree to `8.5.19`. This
remediates [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93)
while Next.js 16.2.10 still declares PostCSS 8.4.31. Keep `npm audit` in the
release checklist and remove the override once Next.js ships an equal or newer
compatible dependency.

Simulation is a preflight check, not a guarantee. State can change before
inclusion, a recipient can be restricted, a provider can fail, and a reverted
included transaction still consumes gas. The 100-row per-transaction application
limit does not guarantee that a maximum-size transaction fits the current Arc
gas, block, calldata, memory, RPC, or wallet limits. Every chunk is simulated and
estimated independently before signing.

## Atomicity and post-transaction verification

The supported transaction sends `value: 0` to
`Multicall3From.aggregate3((address,bool,bytes)[])`. Each subcall targets the
USDC ERC-20 interface and encodes `transfer(address,uint256)`. Arc's CallFrom
behavior preserves the EOA as `msg.sender`.

The official
[`aggregate3` implementation](https://github.com/circlefin/arc-node/blob/bd4ab479dc78043ba367c11d4bf513d055315573/contracts/src/batch/Multicall3From.sol#L54-L66)
loops over `calls.length` and contains no hard call-count constant. Practical
capacity is nevertheless bounded by transaction and block gas, calldata,
memory, RPC estimation, wallet behavior, and the execution cost of each target.
The 100-transfer transaction cap is therefore a conservative application
policy, not an Arc protocol guarantee. Refer to Arc's
[batched-transactions](https://docs.arc.io/arc/concepts/batched-transactions) and
[gas-and-fees](https://docs.arc.io/arc/references/gas-and-fees) documentation and
revalidate assumptions after network changes.

For any valid list of `N >= 2` recipients, the app creates
`ceil(N / 100)` ordered transactions and avoids a singleton final chunk: 101
becomes `99 + 2`, not `100 + 1`. Each transaction requires its own wallet
confirmation, hash, gas payment, receipt, and verification.
`allowFailure: false` gives atomicity only inside that transaction. It does not
roll back previously verified transactions in the run. If transaction `j`
reverts, transactions before `j` remain final, transaction `j` transfers
nothing, and later transactions have not been attempted.

`Multicall3From` emits no batch-specific success event. After a successful
receipt, the app therefore requires USDC-contract `Transfer` logs whose:

- emitter is exactly `0x3600000000000000000000000000000000000000`;
- `from` is the snapshotted EOA;
- `to` and 6-decimal value match every requested row; and
- multiplicity has no missing or unexpected entries.

A successful receipt with an incomplete event match is an uncertain UI result,
not permission to resubmit. Inspect the original hash first.

### Checkpoint and resume states

The app advances only after the current chunk's receipt and exact USDC transfer
proof are persisted as `verified`. Resume skips such chunks. An unfinished chunk
is handled according to its persisted evidence:

| State | Security behavior |
| --- | --- |
| `pending` | No attempt has been submitted; an explicit resume may begin it. |
| `failed` | Preparation failed before the wallet request, or the wallet explicitly rejected it. This proves the app did not broadcast; an explicit retry may begin a new attempt. |
| `submitting` | A wallet request started but neither a hash nor explicit rejection was returned. Broadcast status is ambiguous, so the app leaves the chunk non-retryable pending wallet/nonce/ArcScan review. |
| `reverted` | A final reverted receipt proves no payments in the chunk succeeded; an explicit retry is allowed, although gas was spent. |
| `submitted` | A hash exists without reconciled receipt evidence. Resume queries that hash and never auto-resends the chunk. A missing receipt remains uncertain. |
| `needs_review` | A final success receipt did not produce the exact expected transfer proof. The run stops; do not resend the chunk. |
| `verified` | Receipt and exact transfer proof matched. The chunk is final for the app flow and is never replayed on resume. |

If the browser stops after a wallet returns a hash but before that hash can be
persisted, or the provider times out after the wallet request begins, the
application cannot prove whether a transaction was broadcast. The preserved
`submitting` state is intentionally not retryable. Always review wallet activity,
the sender nonce, and ArcScan after any such interruption or storage error. Local
checkpoints reduce ambiguity; they do not replace onchain evidence.

## USDC precision and balance risks

Native and ERC-20 USDC expose the same underlying balance with different raw
precision:

- ERC-20 payment values and `balanceOf`: 6 decimals
- native balance and gas: 18 decimals

Never add or compare their raw values directly. The current funding check scales
payments by `10^12` before adding the native gas reserve. The ERC-20 view can
truncate native dust below `0.000001` USDC; native dust may still pay gas.

## Browser-wallet risks

BatchPayArc never requests a private key or mnemonic. Signing is delegated to
the injected wallet, but non-custodial does not mean risk-free:

- A malicious or compromised extension can alter accounts, networks, or signing
  behavior.
- A compromised frontend or lookalike domain can request different calldata.
- Some wallets may label Arc's native USDC gas asset as ETH.
- Multiple injected wallets can expose competing providers.
- The wallet prompt may not decode every nested transfer clearly.

Use a dedicated testnet EOA, verify the site origin, check chain ID `5042002`,
and review that the destination is Multicall3From. Never reuse a high-value
mainnet wallet merely because the application is on testnet.

## RPC and frontend deployment risks

`NEXT_PUBLIC_ARC_RPC_URL` is public configuration. A malicious or incorrect RPC
can misreport balances, simulations, fee estimates, bytecode, and receipts or
can censor requests. Automatic fallback improves availability but is not quorum
or consensus verification; the first successful response is still trusted. The
wallet may use its own provider for submission, so different RPC views can also
produce confusing results.

Deployment operators should:

1. Use a reputable Arc-listed endpoint and verify `eth_chainId`.
2. Monitor `429`, timeout, and incorrect-chain responses.
3. Pin and review the lockfile and build provenance.
4. Serve over HTTPS with appropriate security headers.
5. Protect DNS, hosting, and deployment credentials.
6. Re-check deployed addresses and consider pinning known bytecode hashes before
   any higher-assurance use.

If the built-in pool is unsuitable or all endpoints are unavailable, an operator
must change the environment variable and rebuild/restart as appropriate.

## Local history security and retention

Run history is stored in `localStorage` under a versioned application key for
the current origin. It includes recipient addresses, raw decimal amounts,
sender, contract and chain context, plan/chunk digests, attempt errors,
transaction hashes, and receipt metadata. This data is **not encrypted**. Any
same-origin script, sufficiently privileged browser extension, malware, or
person with access to the browser profile may be able to read or alter it.
Recipient and amount data later become public onchain, but local storage can
expose an intended or partially completed run before the remaining transactions
are submitted.

History is specific to the exact site origin, browser profile, browser, and
device. It does not synchronize or provide cross-device recovery. Private or
ephemeral browsing modes, browser eviction, clearing site data, origin changes,
and device loss can remove it. Exported history JSON is an unencrypted local file
with the same sensitivity; the application does not treat it as cryptographic
proof or a source of wallet authorization.

Stored data uses an explicit schema version. On load, the parser validates
addresses, hashes, integer strings, ranges, row order, chunk order, state and
attempt evidence, then rebuilds the plan and compares its digests. Corrupt or
future-version history blocks new writes until the user clears the unreadable
data. These checks detect many accidental or malicious modifications but do not
authenticate local storage against a same-origin attacker that can also run the
application code.

Retention prioritizes unfinished runs. Completed runs are removed oldest-first
so history normally contains no more than 20 runs and no more than 3,000,000
serialized characters. Unfinished runs are not silently discarded to satisfy
those limits; if they alone exceed the application limit, or the browser rejects
a write, checkpointing fails.

The complete initial plan is written before `executeRun` can acquire the lease,
prepare a transaction, or invoke the wallet. Each new attempt's `submitting`
checkpoint is likewise written before simulation and the wallet request. If
either required pre-wallet checkpoint exceeds the 3,000,000-character budget or
the browser refuses it, the operation fails closed: there is no wallet prompt
and that transaction is not started. A later post-wallet checkpoint error is
handled as potentially ambiguous and never authorizes an automatic resend.

Users can export the current history and remove completed records. Clearing
site data bypasses application safeguards, so reconcile all submitted and
review-required hashes first.

A renewable, short-lived local-storage lease is used as a best-effort guard
against executing the same run from two tabs on the same origin. It is not an
atomic distributed lock, does not cover another origin/profile/device, and does
not prevent a user or wallet from initiating unrelated duplicate transactions.
Always verify the active account, row range, and wallet prompt.

## CSV and bulk-input security

The browser exposes local CSV import and export controls backed by
`src/lib/csv.ts`. Files are read in the browser and are not intentionally sent
to a backend. The importer treats CSV text as untrusted data and:

- requires `recipient,amount` or the `address,amount` import alias;
- maps validation failures to physical CSV row numbers;
- applies the same address, amount, and 2-row minimum rules without adding a
  fixed recipient-count ceiling;
- reports duplicates as warnings without silently removing them;
- handles an optional UTF-8 BOM, LF/CRLF, blank records, quoted fields,
  multiline fields, and doubled quote escaping; and
- rejects malformed quoting and unexpected column counts.

The file picker rejects files larger than 1,250,000 bytes (1.25 MB, decimal)
before calling `File.text()`. The parser has a separate
1,250,000-JavaScript-character limit for direct string input. These are browser
memory guardrails, not recipient-count promises. Because the string API cannot
know the original encoded byte length, any non-UI caller must impose an
appropriate byte limit before decoding.

A valid import replaces the current list and resets field-touch state,
submission state, and duplicate acknowledgement. An invalid import leaves the
existing rows unchanged. The UI shows at most the first three detailed errors
and reports how many remain; programmatic callers can inspect the complete error
array. Import/export actions are disabled while a transaction is busy.

The exporter writes the canonical header, escapes commas, quotes, and newlines,
and prefixes trimmed fields beginning with `=`, `+`, `-`, or `@` with an
apostrophe to reduce spreadsheet-formula execution risk. The compose-screen
export accepts current row values directly and does not independently apply
payment-domain validation, so that file is not proof of validity or submission.

For a one-transaction run, the success-screen result export is derived from the
in-memory payment result after receipt and transfer-log verification. Its
filename includes only the first eight hexadecimal characters of the
transaction hash, and its content contains only canonical recipient and amount
columns: it omits the complete hash, block, receipt status, sender, chain ID,
and verification evidence. It is therefore a reconciliation convenience, not a
receipt or cryptographic proof; retain and independently inspect the full
ArcScan transaction. Multi-transaction runs must be reconciled against every
saved checkpoint and hash.

Treat opening any CSV in a spreadsheet as a separate trust boundary. CSV
import/export must never bypass duplicate review, final human review,
simulation, or receipt verification.

## Known limitations and out-of-scope threats

The project does not defend against:

- a compromised browser, operating system, wallet, dependency, build pipeline,
  hosting account, DNS record, or RPC provider;
- flaws or changes in Arc, USDC, CallFrom, or predeployed contract behavior;
- testnet resets, outages, reconfiguration, rate limits, or loss of test tokens;
- blocklisting, sanctions/compliance requirements, or recipient policy changes;
- transaction graph and amount disclosure on the public ledger;
- user approval of incorrect but syntactically valid recipients;
- separate origins/profiles/devices submitting the same list, or same-origin tab
  races outside the best-effort lease;
- phishing, social engineering, or clipboard replacement malware;
- arbitrary smart-contract wallets or intermediary-contract calls;
- atomicity across the separate transactions in a bulk run;
- business-level reconciliation, identity, invoicing, tax, or regulatory needs.

Local Anvil/standard-EVM tests cannot reproduce every Arc-specific behavior.
Final integration evidence must come from a funded EOA on Arc Testnet, but such
testing is still not a formal audit.

## Secret handling

- Do not add private keys or mnemonics to `.env`, `.env.local`, fixtures, test
  files, screenshots, issues, CI logs, or documentation.
- Do not ask users to paste wallet secrets into the application.
- Use the Circle Faucet and a disposable, testnet-only EOA for manual tests.
- If a secret is exposed, consider it compromised and rotate/abandon it; deleting
  a commit does not make the secret safe.

## Reporting a vulnerability

Use the repository host's private security-advisory or private maintainer contact
channel when available. Include:

- affected commit/version;
- reproduction steps with testnet-only accounts;
- expected and observed behavior;
- transaction hashes or logs with secrets removed; and
- impact and any suggested mitigation.

Do not publish wallet secrets or use real funds to demonstrate an issue. If no
private channel is configured, open a minimal public issue requesting a secure
contact without including exploitable details.
