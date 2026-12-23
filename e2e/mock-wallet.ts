import type { BrowserContext, Page } from "@playwright/test";
import { HDNodeWallet } from "ethers";

export const RPC_URL = "http://127.0.0.1:8545";
const MNEMONIC = "test test test test test test test test test test test junk";

/** Address of Hardhat default account #i (same mnemonic as `npx hardhat node`). */
export function account(i: number): string {
  return HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`).address;
}

/**
 * Injects a minimal EIP-1193 provider as window.ethereum. Account selection lives in localStorage
 * ("e2e-account"); every other JSON-RPC call is forwarded to the Hardhat node from the test process.
 * The node's accounts are unlocked, so eth_sendTransaction works without signing in the browser.
 */
export async function installMockWallet(context: BrowserContext) {
  await context.exposeFunction("__bdbRpc", async (method: string, params: unknown[]) => {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return res.json();
  });

  await context.addInitScript(() => {
    const listeners: Record<string, Array<(arg: unknown) => void>> = {};
    const current = () => window.localStorage.getItem("e2e-account");
    const emit = (event: string, arg: unknown) => (listeners[event] ?? []).forEach((fn) => fn(arg));

    (window as any).__bdbSetAccount = (address: string | null) => {
      if (address) window.localStorage.setItem("e2e-account", address);
      else window.localStorage.removeItem("e2e-account");
      emit("accountsChanged", address ? [address] : []);
    };

    (window as any).ethereum = {
      isMockWallet: true,
      on(event: string, fn: (arg: unknown) => void) {
        (listeners[event] ??= []).push(fn);
      },
      removeListener(event: string, fn: (arg: unknown) => void) {
        listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn);
      },
      async request({ method, params = [] }: { method: string; params?: unknown[] }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") {
          const a = current();
          return a ? [a] : [];
        }
        if (method === "eth_chainId") return "0x7a69";
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
        const res = await (window as any).__bdbRpc(method, params);
        if (res.error) {
          const err: any = new Error(res.error.message);
          err.code = res.error.code;
          err.data = res.error.data;
          throw err;
        }
        return res.result;
      },
    };
  });
}

/** Switch the mock wallet to `address` (or disconnect with null) and open `path`. */
export async function actAs(page: Page, address: string | null, path: string) {
  if (page.url() === "about:blank") await page.goto("/audit");
  await page.evaluate((a) => (window as any).__bdbSetAccount(a), address);
  await page.goto(path);
}
