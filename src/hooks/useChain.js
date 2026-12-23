'use client'

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { CONTRACTS, getReadContracts, getReadProvider, LOCAL_CHAIN_ID } from "@/lib/contracts";

const ChainContext = createContext(null);

/**
 * Contracts whose events change what any page shows (UserRegistry: registrations / roles; KYCVerifier and
 * SEITD: KYCRequested/Approved/Rejected, ApprovalRequested/Approved/Rejected, DonationCapUpdated, ...;
 * BondManagement: BondRequested, BondTransferred, BondRedeemed, BondCancelled, BondReclaimed).
 * One wildcard subscription per contract: every event of these contracts is a state change.
 */
const WATCHED_CONTRACTS = ["userRegistry", "kycVerifier", "seitd", "bondManagement"];

/**
 * Chain data shared by all pages:
 *  - `version` increments whenever a watched contract event arrives (pages reload on it; no app-level polling)
 *  - chain clock from the latest block timestamp (so evm_increaseTime is reflected in countdowns)
 *  - whether the contracts are deployed on the node
 */
export function ChainProvider({ children }) {
  const [version, setVersion] = useState(0);
  const [block, setBlock] = useState({ number: null, timestamp: null, seenAt: 0 });
  const [status, setStatus] = useState({ checked: false, nodeUp: false, deployed: false, chainId: null });

  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const loadBlock = useCallback(async (tag = "latest") => {
    const b = await getReadProvider().getBlock(tag);
    if (b) setBlock({ number: b.number, timestamp: BigInt(b.timestamp), seenAt: Date.now() });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const provider = getReadProvider();
    const contracts = getReadContracts();

    (async () => {
      try {
        const [network, code] = await Promise.all([
          provider.send("eth_chainId", []),
          provider.getCode(CONTRACTS.bondManagement.address),
        ]);
        if (cancelled) return;
        setStatus({ checked: true, nodeUp: true, deployed: code !== "0x", chainId: Number(network) });
        await loadBlock();
      } catch {
        if (!cancelled) setStatus({ checked: true, nodeUp: false, deployed: false, chainId: null });
      }
    })();

    for (const key of WATCHED_CONTRACTS) contracts[key].on("*", bump);
    const onBlock = (n) => loadBlock(n).catch(() => {});
    provider.on("block", onBlock);

    return () => {
      cancelled = true;
      for (const key of WATCHED_CONTRACTS) contracts[key].removeAllListeners();
      provider.off("block", onBlock);
    };
  }, [bump, loadBlock]);

  const value = useMemo(
    () => ({ version, bump, block, status, isLocalNode: status.chainId === LOCAL_CHAIN_ID, refreshBlock: loadBlock }),
    [version, bump, block, status, loadBlock]
  );
  return createElement(ChainContext.Provider, { value }, children);
}

export function useChain() {
  const ctx = useContext(ChainContext);
  if (!ctx) throw new Error("useChain must be used inside <ChainProvider>");
  return ctx;
}

/**
 * Current chain time in seconds (bigint): latest block timestamp plus wall-clock time since that
 * block was seen, ticking once per second for countdowns (a UI clock; it does not query the chain).
 */
export function useChainNow() {
  const { block } = useChain();
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (block.timestamp === null) return null;
  return block.timestamp + BigInt(Math.max(0, Math.floor((tick - block.seenAt) / 1000)));
}

/**
 * Load data with `loader()` on mount, when `deps` change, and whenever a watched contract event
 * arrives. Returns { data, error, loading, reload }.
 */
export function useChainData(loader, deps = []) {
  const { version, status } = useChain();
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [manual, setManual] = useState(0);

  useEffect(() => {
    if (!status.deployed) return;
    let cancelled = false;
    loader()
      .then((data) => !cancelled && setState({ data, error: null, loading: false }))
      .catch((error) => !cancelled && setState((s) => ({ ...s, error, loading: false })));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, manual, status.deployed, ...deps]);

  return { ...state, reload: () => setManual((m) => m + 1) };
}
