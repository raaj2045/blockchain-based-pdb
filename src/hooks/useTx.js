'use client'

import { createContext, createElement, useCallback, useContext, useMemo, useRef, useState } from "react";
import { describeError, describeReason, recoverRevertReason } from "@/lib/errors";
import { getContracts, getReadProvider } from "@/lib/contracts";
import { useWallet } from "@/hooks/useWallet";
import { useChain } from "@/hooks/useChain";

const TxContext = createContext(null);

/**
 * Global transaction runner + toast state.
 * send(key, label, fn): fn receives contract instances bound to the wallet signer and returns a tx.
 * Toast goes pending -> mined (hash, gas used) or reverted (decoded reason). `isPending(key)` lets
 * every action button disable itself while its own transaction is in flight.
 */
/**
 * Contract instances whose method calls are recorded, so a failed call can be rebuilt exactly
 * (to, data, value) with populateTransaction for revert-reason recovery.
 */
function recordingContracts(signer, record) {
  const contracts = getContracts(signer);
  return Object.fromEntries(Object.entries(contracts).map(([key, contract]) => [key, new Proxy(contract, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof prop !== "string" || typeof value !== "function" || !target.interface.hasFunction?.(prop)) return value;
      return (...args) => {
        record.call = { contract: target, method: prop, args };
        return value(...args);
      };
    },
  })]));
}

export function TxProvider({ children }) {
  const { getSigner } = useWallet();
  const { bump } = useChain();
  const [toasts, setToasts] = useState([]);
  const [pending, setPending] = useState(() => new Set());
  const nextId = useRef(1);
  const inFlight = useRef(new Set());

  const update = useCallback((id, patch) => {
    setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const dismiss = useCallback((id) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

  const setKey = useCallback((key, on) => {
    if (on) inFlight.current.add(key);
    else inFlight.current.delete(key);
    setPending(new Set(inFlight.current));
  }, []);

  const send = useCallback(
    async (key, label, fn) => {
      if (inFlight.current.has(key)) return null;
      setKey(key, true);
      const id = nextId.current++;
      const record = { call: null, from: null };
      setToasts((ts) => [...ts.slice(-4), { id, label, status: "pending" }]);
      try {
        const signer = await getSigner();
        record.from = await signer.getAddress();
        const tx = await fn(recordingContracts(signer, record), signer);
        update(id, { hash: tx.hash });
        const receipt = await tx.wait();
        update(id, { status: "mined", hash: receipt.hash, gasUsed: receipt.gasUsed, block: receipt.blockNumber });
        setTimeout(() => dismiss(id), 8000);
        bump();
        return receipt;
      } catch (err) {
        let described = describeError(err);
        if (!described.reason && err?.code === "CALL_EXCEPTION") {
          let request = null;
          if (record.call) {
            const { contract, method, args } = record.call;
            request = { ...(await contract[method].populateTransaction(...args).catch(() => ({}))), from: record.from };
          }
          const recovered = await recoverRevertReason(err, getReadProvider(), request);
          if (recovered) described = describeReason(recovered);
        }
        update(id, { status: "reverted", message: described.message, reason: described.reason });
        return null;
      } finally {
        setKey(key, false);
      }
    },
    [getSigner, update, dismiss, setKey, bump]
  );

  const value = useMemo(
    () => ({ send, toasts, dismiss, isPending: (key) => pending.has(key), anyPending: pending.size > 0 }),
    [send, toasts, dismiss, pending]
  );
  return createElement(TxContext.Provider, { value }, children);
}

export function useTx() {
  const ctx = useContext(TxContext);
  if (!ctx) throw new Error("useTx must be used inside <TxProvider>");
  return ctx;
}
