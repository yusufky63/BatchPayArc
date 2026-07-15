"use client";

import { Check, ChevronDown, Copy, LogOut, Wallet, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useConnect,
  useConnection,
  useDisconnect,
  type Connector,
} from "wagmi";

function shortAddress(address: string) {
  return address.slice(0, 6) + "…" + address.slice(-4);
}

function connectorLabel(connector: Connector) {
  if (connector.name.toLowerCase().includes("injected")) return "Browser wallet";
  return connector.name;
}

export function WalletControl({ balance }: { balance?: string }) {
  const connection = useConnection();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };

    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  async function copyAddress() {
    if (!connection.address) return;
    await navigator.clipboard.writeText(connection.address);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  }

  return (
    <div className="wallet-control" ref={rootRef}>
      <button
        className="wallet-trigger"
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((open) => !open)}
      >
        <span className="wallet-trigger__icon" aria-hidden="true">
          <Wallet size={17} strokeWidth={1.8} />
        </span>
        <span className="wallet-trigger__copy">
          <span className="wallet-trigger__label">
            {connection.isConnected && connection.address
              ? shortAddress(connection.address)
              : connection.isReconnecting
                ? "Finding wallet"
                : "Connect wallet"}
          </span>
          {connection.isConnected && balance ? (
            <span className="wallet-trigger__balance">{balance} USDC</span>
          ) : null}
        </span>
        <ChevronDown
          className={
            isOpen
              ? "wallet-trigger__chevron is-open"
              : "wallet-trigger__chevron"
          }
          size={15}
          aria-hidden="true"
        />
      </button>

      {isOpen ? (
        <div className="wallet-popover" role="dialog" aria-label="Wallet menu">
          <div className="wallet-popover__head">
            <div>
              <span className="micro-label">WALLET / EOA</span>
              <p>{connection.isConnected ? "Connected" : "Choose a provider"}</p>
            </div>
            <button
              className="icon-button icon-button--dark"
              type="button"
              aria-label="Close wallet menu"
              onClick={() => setIsOpen(false)}
            >
              <X size={16} />
            </button>
          </div>

          {connection.isConnected && connection.address ? (
            <div className="wallet-popover__connected">
              <button className="address-copy" type="button" onClick={copyAddress}>
                <span className="address-copy__orb" aria-hidden="true" />
                <span>
                  <span className="address-copy__name">
                    {connection.connector?.name ?? "Browser wallet"}
                  </span>
                  <span className="address-copy__address">{connection.address}</span>
                </span>
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
              <button
                className="wallet-action wallet-action--danger"
                type="button"
                onClick={() => {
                  disconnect.mutate();
                  setIsOpen(false);
                }}
                disabled={disconnect.isPending}
              >
                <LogOut size={16} />
                Disconnect
              </button>
            </div>
          ) : (
            <div className="connector-list">
              {connect.connectors.map((connector) => (
                <button
                  className="connector-option"
                  type="button"
                  key={connector.uid}
                  disabled={connect.isPending}
                  onClick={() =>
                    connect.mutate(
                      { connector },
                      { onSuccess: () => setIsOpen(false) },
                    )
                  }
                >
                  <span className="connector-option__mark" aria-hidden="true">
                    {connector.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span>
                    <strong>{connectorLabel(connector)}</strong>
                    <small>MetaMask, Rabby, or any EIP-1193 wallet</small>
                  </span>
                  <span aria-hidden="true">↗</span>
                </button>
              ))}
              {connect.connectors.length === 0 ? (
                <p className="wallet-empty">
                  No compatible browser wallet was found. Install MetaMask or
                  Rabby, then reload this page.
                </p>
              ) : null}
              {connect.error ? (
                <p className="wallet-error" role="alert">
                  The wallet connection did not complete. Check the open wallet
                  prompt and try again.
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
