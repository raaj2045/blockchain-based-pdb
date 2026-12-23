'use client'

import { useState } from "react"
import { Clock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useChain, useChainNow } from "@/hooks/useChain"
import { useWallet } from "@/hooks/useWallet"
import { getReadProvider } from "@/lib/contracts"
import { formatDate } from "@/lib/bonds"

/**
 * Dev helper, only on the local Hardhat chain: advances block time with evm_increaseTime + evm_mine.
 * Sent straight to the node (not through the wallet: MetaMask does not forward evm_* methods).
 * Hidden when the app is built with NEXT_PUBLIC_SCREENSHOT_MODE=1 (screenshots); the e2e test
 * then advances time over JSON-RPC itself.
 */
const SCREENSHOT_MODE = process.env.NEXT_PUBLIC_SCREENSHOT_MODE === "1"

export function TimeTravel() {
  const { isLocalNode, refreshBlock, bump } = useChain()
  const wallet = useWallet()
  const now = useChainNow()
  const [busy, setBusy] = useState(false)

  if (SCREENSHOT_MODE) return null
  // hidden unless the node is the local chain and the wallet (if connected) is on it too
  if (!isLocalNode || (wallet.isConnected && !wallet.isLocalChain)) return null

  const jump = async (seconds) => {
    setBusy(true)
    try {
      const provider = getReadProvider()
      await provider.send("evm_increaseTime", [seconds])
      await provider.send("evm_mine", [])
      await refreshBlock()
      bump()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-1 rounded-md border border-dashed border-amber-400 bg-amber-50 px-2 py-1 text-xs" data-testid="time-travel">
      <Clock className="h-3.5 w-3.5 text-amber-700" />
      <span className="text-amber-900" data-testid="chain-time">{now ? formatDate(now) : "…"}</span>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy} onClick={() => jump(86400)}>+1 day</Button>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy} onClick={() => jump(16 * 86400)}>+16 days</Button>
    </div>
  )
}
