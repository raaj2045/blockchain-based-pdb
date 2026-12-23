'use client'

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { BrowserProvider, getAddress } from "ethers";
import { LOCAL_CHAIN_HEX, LOCAL_CHAIN_ID, RPC_URL } from "@/lib/contracts";

const WalletContext = createContext(null);

/**
 * Wallet state shared by the whole app: connected account, chain id, connect / switch helpers.
 * Listens to EIP-1193 `accountsChanged` and `chainChanged` (MetaMask or the e2e mock provider).
 */
export function WalletProvider({ children }) {
  const [hasWallet, setHasWallet] = useState(false);
  const [account, setAccount] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const eth = typeof window !== "undefined" ? window.ethereum : undefined;
    if (!eth) {
      setReady(true);
      return;
    }
    setHasWallet(true);

    const onAccounts = (accounts) => setAccount(accounts?.[0] ? getAddress(accounts[0]) : null);
    const onChain = (id) => setChainId(Number(id));

    Promise.all([eth.request({ method: "eth_accounts" }), eth.request({ method: "eth_chainId" })])
      .then(([accounts, id]) => {
        onAccounts(accounts);
        onChain(id);
      })
      .catch((e) => setError(e?.message ?? String(e)))
      .finally(() => setReady(true));

    eth.on?.("accountsChanged", onAccounts);
    eth.on?.("chainChanged", onChain);
    return () => {
      eth.removeListener?.("accountsChanged", onAccounts);
      eth.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    if (!window.ethereum) {
      setError("No wallet found. Install MetaMask to sign transactions.");
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      setAccount(accounts?.[0] ? getAddress(accounts[0]) : null);
      setChainId(Number(await window.ethereum.request({ method: "eth_chainId" })));
    } catch (e) {
      setError(e?.message ?? String(e));
    }
  }, []);

  /** Ask the wallet to switch to Hardhat localhost, adding the network if it does not know it. */
  const switchToLocal = useCallback(async () => {
    setError(null);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: LOCAL_CHAIN_HEX }] });
    } catch (e) {
      if (e?.code === 4902 || e?.data?.originalError?.code === 4902) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: LOCAL_CHAIN_HEX,
            chainName: "Hardhat Localhost",
            rpcUrls: [RPC_URL],
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          }],
        });
      } else {
        setError(e?.message ?? String(e));
      }
    }
  }, []);

  const getSigner = useCallback(async () => {
    if (!window.ethereum || !account) throw new Error("Connect a wallet first.");
    if (chainId !== LOCAL_CHAIN_ID) throw new Error("Switch the wallet to Hardhat localhost (31337).");
    const provider = new BrowserProvider(window.ethereum);
    provider.pollingInterval = 1000;
    return provider.getSigner(account);
  }, [account, chainId]);

  const value = useMemo(
    () => ({
      ready, hasWallet, account, chainId, error,
      isConnected: Boolean(account),
      isLocalChain: chainId === LOCAL_CHAIN_ID,
      connect, switchToLocal, getSigner,
    }),
    [ready, hasWallet, account, chainId, error, connect, switchToLocal, getSigner]
  );

  return createElement(WalletContext.Provider, { value }, children);
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
