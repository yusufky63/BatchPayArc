import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleDot,
  Database,
  FileCheck2,
  Layers3,
  ShieldCheck,
  WalletCards,
} from "lucide-react";

import {
  ARC_CHAIN_ID,
  ARC_EXPLORER_URL,
  MULTICALL3_FROM_ADDRESS,
  USDC_ADDRESS,
} from "@/lib/arc";

import styles from "./how-it-works.module.css";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "How BatchPayArc plans, simulates, sends, verifies, and resumes bulk USDC payouts on Arc Testnet.",
  alternates: { canonical: "/how-it-works" },
  openGraph: {
    title: "How BatchPayArc works",
    description:
      "The contracts, transaction boundaries, and local checkpoint model behind BatchPayArc.",
    url: "/how-it-works",
  },
};

const steps = [
  {
    index: "01",
    title: "Compose",
    copy: "Enter at least two recipients or import a UTF-8 CSV. Addresses, amounts, precision, totals, and duplicates are checked locally.",
  },
  {
    index: "02",
    title: "Plan",
    copy: "The ordered list becomes deterministic chunks of at most 100 transfers, with no fixed total-recipient ceiling imposed by BatchPayArc.",
  },
  {
    index: "03",
    title: "Preflight",
    copy: "A new run checks contract bytecode. Before every signature, BatchPayArc simulates aggregate3, estimates gas, and re-checks the wallet, chain, and USDC balance.",
  },
  {
    index: "04",
    title: "Sign",
    copy: "Your injected EOA wallet signs each chunk. BatchPayArc never receives a private key and never signs or relays a transaction for you.",
  },
  {
    index: "05",
    title: "Verify",
    copy: "The receipt must succeed and contain the exact expected USDC Transfer events before the next chunk can begin.",
  },
  {
    index: "06",
    title: "Resume",
    copy: "The versioned local checkpoint identifies the first unfinished chunk. Verified transactions are final and are never replayed by the resume flow.",
  },
] as const;

const references = [
  ["Batched transactions", "https://docs.arc.io/arc/concepts/batched-transactions"],
  ["Batch USDC tutorial", "https://docs.arc.io/arc/tutorials/batch-usdc-transfers"],
  ["Contract addresses", "https://docs.arc.io/arc/references/contract-addresses"],
  ["Gas and fees", "https://docs.arc.io/arc/references/gas-and-fees"],
  ["USDC events", "https://docs.arc.io/arc/references/usdc-system-events"],
] as const;

function addressUrl(address: string) {
  return `${ARC_EXPLORER_URL}/address/${address}`;
}

export default function HowItWorksPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="BatchPayArc home">
          <span className={styles.brandMark} aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className={styles.brandType}>
            <strong>BatchPay</strong>
            <small>Arc</small>
          </span>
        </Link>

        <span className={styles.networkPill}>
          <CircleDot size={12} aria-hidden="true" />
          Arc Testnet / {ARC_CHAIN_ID}
        </span>

        <Link className={styles.appLink} href="/">
          <ArrowLeft size={15} aria-hidden="true" />
          Open app
        </Link>
      </header>

      <main className={styles.main}>
        <section className={styles.hero} aria-labelledby="how-title">
          <div className={styles.heroCopy}>
            <span className={styles.eyebrow}>PROTOCOL / 00—06</span>
            <h1 id="how-title">
              One list.
              <span>A chain of proofs.</span>
            </h1>
            <p>
              BatchPayArc is a non-custodial browser interface for resumable,
              multi-transaction USDC payouts on Arc Testnet. It deploys no custom
              contract and runs no payment backend.
            </p>
          </div>

          <aside className={styles.heroCard} aria-label="Core limits">
            <div>
              <strong>N</strong>
              <span>RECIPIENTS / RUN</span>
            </div>
            <div>
              <strong>100</strong>
              <span>TRANSFERS / TX</span>
            </div>
            <div>
              <strong>LOCAL</strong>
              <span>CHECKPOINT LEDGER</span>
            </div>
            <p>
              The 100-transfer ceiling is a conservative BatchPayArc policy—not
              a fixed Arc protocol limit.
            </p>
          </aside>
        </section>

        <section className={styles.section} aria-labelledby="flow-title">
          <header className={styles.sectionHeading}>
            <span>01 / EXECUTION FLOW</span>
            <h2 id="flow-title">From CSV to verified receipts.</h2>
            <p>
              Every boundary is explicit: local planning, wallet authorization,
              transaction-local atomicity, then event-level verification.
            </p>
          </header>

          <ol className={styles.steps}>
            {steps.map((step) => (
              <li key={step.index}>
                <span>{step.index}</span>
                <h3>{step.title}</h3>
                <p>{step.copy}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.section} aria-labelledby="architecture-title">
          <header className={styles.sectionHeading}>
            <span>02 / TRANSACTION PATH</span>
            <h2 id="architecture-title">The wallet remains the sender.</h2>
          </header>

          <div className={styles.architecture}>
            <div className={styles.architectureRail}>
              <article>
                <WalletCards size={22} aria-hidden="true" />
                <span>01</span>
                <h3>Injected EOA wallet</h3>
                <p>Reviews and signs one aggregate transaction per chunk.</p>
              </article>
              <article>
                <Database size={22} aria-hidden="true" />
                <span>02</span>
                <h3>Local run ledger</h3>
                <p>Stores the fixed run plan and transaction checkpoints.</p>
              </article>
              <article>
                <Layers3 size={22} aria-hidden="true" />
                <span>03</span>
                <h3>Multicall3From</h3>
                <p>Routes every encoded transfer through Arc&apos;s CallFrom precompile.</p>
              </article>
              <article>
                <FileCheck2 size={22} aria-hidden="true" />
                <span>04</span>
                <h3>USDC + receipt proof</h3>
                <p>Transfers execute, then exact ERC-20 events are reconciled.</p>
              </article>
            </div>

            <div className={styles.callShape}>
              <span>CALL SHAPE</span>
              <code>
                USDC.transfer(recipient, amount6)
                {"\n"}→ Multicall3From.aggregate3(calls)
                {"\n"}→ allowFailure: false
                {"\n"}→ native value: 0
              </code>
              <p>
                CallFrom preserves the original EOA as <code>msg.sender</code> for
                each USDC subcall. BatchPayArc does not call the precompile
                directly.
              </p>
            </div>
          </div>
        </section>

        <section
          className={`${styles.section} ${styles.contractSection}`}
          id="contracts"
          aria-labelledby="contracts-title"
        >
          <header className={styles.sectionHeading}>
            <span>03 / CONTRACT SURFACE</span>
            <h2 id="contracts-title">Two direct contracts. No custom deployment.</h2>
            <p>
              Addresses below are Arc Testnet predeploys verified against the
              official Arc documentation on 15 July 2026.
            </p>
          </header>

          <div className={styles.contractGrid}>
            <article>
              <span className={styles.contractIndex}>01</span>
              <div>
                <span className={styles.contractRole}>TRANSACTION TARGET</span>
                <h3>Multicall3From</h3>
              </div>
              <a
                href={addressUrl(MULTICALL3_FROM_ADDRESS)}
                target="_blank"
                rel="noreferrer"
              >
                <code>{MULTICALL3_FROM_ADDRESS}</code>
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
              <ul>
                <li><Check size={14} aria-hidden="true" /> Entry point: <code>aggregate3(Call3[])</code></li>
                <li><Check size={14} aria-hidden="true" /> Preserves the EOA sender through CallFrom</li>
                <li><Check size={14} aria-hidden="true" /> Emits no batch-specific success event</li>
              </ul>
            </article>

            <article>
              <span className={styles.contractIndex}>02</span>
              <div>
                <span className={styles.contractRole}>PAYMENT ASSET</span>
                <h3>USDC ERC-20 interface</h3>
              </div>
              <a href={addressUrl(USDC_ADDRESS)} target="_blank" rel="noreferrer">
                <code>{USDC_ADDRESS}</code>
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
              <ul>
                <li><Check size={14} aria-hidden="true" /> Payment and balance precision: 6 decimals</li>
                <li><Check size={14} aria-hidden="true" /> One <code>transfer</code> call per recipient</li>
                <li><Check size={14} aria-hidden="true" /> Exact <code>Transfer</code> logs prove the chunk</li>
              </ul>
            </article>
          </div>

          <div className={styles.contractNote}>
            <ShieldCheck size={22} aria-hidden="true" />
            <p>
              <strong>What is not used:</strong> the standard Multicall3 at
              <code> 0xcA11…CA11</code>, Permit2, approvals, <code>transferFrom</code>,
              a relayer, or a BatchPayArc smart contract. The native system USDC
              emitter is also excluded from receipt counts to avoid double-counting.
            </p>
          </div>
        </section>

        <section className={styles.splitSection} aria-label="Limits and recovery">
          <article>
            <span>04 / ATOMICITY</span>
            <h2>Atomic per transaction, resumable per run.</h2>
            <p>
              Every subcall uses <code>allowFailure: false</code>. If transfer 73
              fails, that entire chunk reverts. Earlier verified chunks remain
              final and later chunks are not attempted.
            </p>
            <div className={styles.example}>
              <span>FULL LIST</span>
              <strong>N → ≤100</strong>
              <small>One wallet approval · one hash · one atomic boundary per chunk</small>
            </div>
          </article>

          <article>
            <span>05 / LOCAL RECOVERY</span>
            <h2>Progress lives in this browser.</h2>
            <p>
              Plans, attempts, hashes, and receipt checkpoints are stored in
              localStorage. The data is unencrypted, origin-specific, and never
              synchronized across browsers or devices.
            </p>
            <ul>
              <li><Check size={14} aria-hidden="true" /> Verified chunks are never replayed</li>
              <li><Check size={14} aria-hidden="true" /> Submitted hashes are reconciled before retry</li>
              <li><Check size={14} aria-hidden="true" /> Ambiguous no-hash attempts require manual review</li>
            </ul>
          </article>
        </section>

        <section className={styles.networkSection} aria-labelledby="network-title">
          <header>
            <span>06 / Arc Testnet</span>
            <h2 id="network-title">Network configuration.</h2>
          </header>
          <dl>
            <div><dt>Chain ID</dt><dd>{ARC_CHAIN_ID} / 0x4CEF52</dd></div>
            <div><dt>Gas asset</dt><dd>Native USDC / 18 decimals</dd></div>
            <div><dt>Payment interface</dt><dd>USDC ERC-20 / 6 decimals</dd></div>
            <div><dt>Minimum base fee</dt><dd>20 Gwei on testnet</dd></div>
            <div><dt>Block capacity</dt><dd>30M gas / block</dd></div>
            <div><dt>Explorer</dt><dd>testnet.arcscan.app</dd></div>
          </dl>
        </section>

        <section className={styles.references} aria-labelledby="references-title">
          <div>
            <span>OFFICIAL SOURCES</span>
            <h2 id="references-title">Read the Arc documentation.</h2>
          </div>
          <ul>
            {references.map(([label, href]) => (
              <li key={href}>
                <a href={href} target="_blank" rel="noreferrer">
                  {label}
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className={styles.footer}>
        <span>BatchPayArc / Built on Arc</span>
        <span>TESTNET-ONLY · NON-CUSTODIAL · NO BACKEND</span>
        <Link href="/">OPEN APP</Link>
      </footer>
    </div>
  );
}
