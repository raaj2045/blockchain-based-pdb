'use client'

import { WalletProvider } from "@/hooks/useWallet"
import { ChainProvider } from "@/hooks/useChain"
import { TxProvider } from "@/hooks/useTx"
import { Header } from "@/components/header"
import { TxToaster } from "@/components/tx-toaster"

export function Providers({ children }) {
  return (
    <WalletProvider>
      <ChainProvider>
        <TxProvider>
          <Header />
          <main className="mx-auto w-full max-w-6xl px-4 pb-40 pt-6">{children}</main>
          <TxToaster />
        </TxProvider>
      </ChainProvider>
    </WalletProvider>
  )
}
