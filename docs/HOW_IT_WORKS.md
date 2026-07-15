# How BatchPayArc works

BatchPayArc is a non-custodial, browser-based tool for test USDC payouts on Arc
Testnet. It uses Arc's predeployed `Multicall3From` contract and USDC ERC-20
interface; it does not deploy a custom payment contract, hold funds, run a
relayer, or receive wallet secrets.

This document was checked against the official Arc documentation on 15 July
2026. Arc Testnet parameters may change before mainnet.

## End-to-end flow

1. **Compose.** Enter at least 2 recipients manually or import a UTF-8 CSV with
   a `recipient,amount` or `address,amount` header. The application does not set
   a fixed total-recipient ceiling, but browser and storage guardrails still
   bound what a particular run can process.
2. **Validate.** The browser rejects invalid or zero EVM addresses, non-positive
   values, scientific notation, values above six decimal places, and lists
   below the 2-row minimum. Duplicate rows remain distinct and require explicit
   acknowledgement.
3. **Plan.** The ordered list is divided into deterministic chunks of no more
   than 100 transfers. For `N >= 2` recipients, the number of transactions is
   `ceil(N / 100)`. The planner avoids a one-recipient final chunk, so 101 rows
   become `99 + 2` rather than `100 + 1`.
4. **Checkpoint.** Before sending, the run plan is stored in this origin's
   `localStorage`, including its sender, ordered payments, chunk boundaries, and
   integrity digest. If the required initial checkpoint cannot fit within the
   3,000,000-character application budget or the browser rejects the write, the
   run fails closed before a wallet prompt or transaction begins.
5. **Preflight.** For a new run, the app confirms that the configured USDC and
   `Multicall3From` addresses contain bytecode. Before every signature it checks
   account and chain, simulates the exact `aggregate3` call, estimates gas, and
   verifies that the USDC balance covers every payment plus the next
   transaction's gas reserve.
6. **Authorize.** The connected injected EOA wallet signs one transaction for
   each chunk. A completed `N`-recipient run therefore requires
   `ceil(N / 100)` separate wallet approvals.
7. **Execute.** Each row is encoded as
   `USDC.transfer(recipient, amountInSixDecimals)` and submitted in
   `Multicall3From.aggregate3(calls)` with native `value = 0` and
   `allowFailure = false` for every subcall.
8. **Verify.** After Arc finalizes the transaction, BatchPayArc checks the
   receipt status and exact multiset of USDC-contract `Transfer` events,
   including sender, recipient, amount, and duplicate multiplicity.
9. **Advance or stop.** Only a verified receipt unlocks the next chunk. A
   failure, ambiguous broadcast, or event mismatch stops the run at the exact
   stored row range.
10. **Resume.** The app finds the first unfinished chunk. Verified chunks are
    final and never replayed; a checkpoint with a hash is reconciled before any
    retry is considered.

## Transaction path

```text
Injected EOA wallet
        |
        | signs one transaction per chunk
        v
BatchPayArc local run ledger
        |
        | aggregate3(Call3[]), value = 0
        v
Arc Multicall3From
        |
        | CallFrom sender-preserving subcalls
        v
Arc USDC ERC-20 interface
        |
        +--> transfer(recipient 1, amount)
        +--> transfer(recipient 2, amount)
        +--> ... up to 100 by application policy
```

`Multicall3From` routes subcalls through Arc's `CallFrom` precompile, so the
USDC contract sees the original EOA—not the batching contract—as `msg.sender`.
The application calls `Multicall3From`; it does not call the precompile directly.

## Contracts and protocol components

| Component | Arc Testnet address | Relationship to BatchPayArc |
| --- | --- | --- |
| Multicall3From | `0x522fAf9A91c41c443c66765030741e4AaCe147D0` | Direct transaction target. BatchPayArc calls `aggregate3(Call3[])`. |
| USDC ERC-20 interface | `0x3600000000000000000000000000000000000000` | Direct subcall target. Used for `balanceOf`, 6-decimal `transfer`, and receipt event verification. |
| CallFrom precompile | Arc protocol component | Used indirectly by `Multicall3From` to preserve the original EOA sender. |
| Native USDC system emitter | `0xfffffffffffffffffffffffffffffffffffffffe` | Not a transaction target. Its 18-decimal system events are intentionally excluded from payment verification. |

The application does **not** use standard Multicall3
(`0xcA11bde05977b3631167028862bE2a173976CA11`), Permit2, `approve`,
`transferFrom`, `aggregate3Value`, a relayer, or a custom BatchPayArc contract.

## Limits and atomicity

The official `Multicall3From.aggregate3` implementation iterates over the
provided array and does not publish a fixed subcall-count constant. Usable size
is still bounded by gas, the current 30 million gas-per-block capacity,
calldata, memory, RPC estimation, wallet behavior, and target execution.

BatchPayArc therefore applies a conservative **100 transfers per transaction**
policy and simulates every chunk. This is an application limit, not an Arc
protocol guarantee.

The application does not impose a fixed total-recipient count, but it does not
promise that an arbitrarily large run will fit. For a valid list of `N >= 2`
rows:

- the planner creates `ceil(N / 100)` ordered transactions;
- every transaction contains between 2 and 100 transfers;
- when a normal 100-row split would leave one row, the planner rebalances the
  tail, as in `101 = 99 + 2`;
- browser-selected CSV files and parsed CSV strings are each limited to
  1,250,000 bytes and 1,250,000 JavaScript characters respectively;
- serialized local history, including the complete plan and checkpoints, is
  limited to 3,000,000 JavaScript characters; and
- browser memory/CPU, `localStorage` quota, wallet behavior, RPC request and
  estimation limits, calldata, and Arc transaction/block gas can impose lower
  practical limits.

Before a new run can execute, its complete plan must be persisted. Before each
wallet request, the new attempt state must also be persisted. If either required
pre-wallet checkpoint cannot be saved, the application stops before invoking
the wallet or starting that transaction.

Atomicity is transaction-local:

- `allowFailure: false` means one failed transfer reverts its entire chunk;
- previously verified transactions remain final;
- later chunks are not attempted after the failure; and
- a reverted transaction can still consume gas.

There is no all-or-nothing guarantee across a multi-transaction run.

## Local history and recovery

The local ledger stores versioned plans, attempts, hashes, receipt checkpoints,
and verified row ranges. It is a recovery aid, not onchain proof or a private
database.

- Data is unencrypted and readable by code with access to the same origin.
- It does not synchronize across origins, browsers, profiles, or devices.
- Clearing site data removes it.
- A same-origin best-effort lease reduces duplicate execution from two tabs but
  is not a distributed lock.
- Exported history JSON is also unencrypted and the app does not import it.

History is capped at 3,000,000 serialized JavaScript characters. Old completed
runs may be pruned first, but unfinished runs are not silently discarded to make
space. A new run whose complete initial checkpoint cannot be persisted is
rejected before any wallet prompt or transaction; a required checkpoint failure
during an existing run stops progress before a later chunk can begin.

The internal v1 storage and digest namespace intentionally retains its original
identifier so existing local checkpoints remain readable after the BatchPayArc
rebrand.

## Arc Testnet parameters

| Setting | Value |
| --- | --- |
| Chain ID | `5042002` (`0x4CEF52`) |
| Primary RPC | `https://rpc.testnet.arc.network` |
| Explorer | `https://testnet.arcscan.app` |
| Native gas asset | USDC, 18-decimal native accounting |
| Payment interface | USDC ERC-20, 6 decimals |
| Minimum testnet base fee | 20 Gwei |
| Current documented capacity | 30M gas per block |

## Official Arc references

- [Connect to Arc](https://docs.arc.io/integrate/connect-to-arc)
- [Contract addresses](https://docs.arc.io/arc/references/contract-addresses)
- [Batched transactions](https://docs.arc.io/arc/concepts/batched-transactions)
- [Send batch USDC transfers](https://docs.arc.io/arc/tutorials/batch-usdc-transfers)
- [Gas and fees](https://docs.arc.io/arc/references/gas-and-fees)
- [USDC system events](https://docs.arc.io/arc/references/usdc-system-events)
- [Multicall3From source](https://github.com/circlefin/arc-node/blob/bd4ab479dc78043ba367c11d4bf513d055315573/contracts/src/batch/Multicall3From.sol)

See [Security](SECURITY.md) for the trust model and [Testing](TESTING.md) for the
automated and funded-testnet verification matrix.
