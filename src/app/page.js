'use client'

import { useEffect } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useWallet } from "@/hooks/useWallet"
import { useRole } from "@/hooks/useRole"

/** Entry point: once a wallet is connected, route to the dashboard for its on-chain role. */
export default function Home() {
  const router = useRouter()
  const wallet = useWallet()
  const role = useRole(wallet.account)

  useEffect(() => {
    if (wallet.isConnected && wallet.isLocalChain && !role.loading && role.home) router.replace(role.home)
  }, [wallet.isConnected, wallet.isLocalChain, role.loading, role.home, router])

  return (
    <Card className="mx-auto mt-10 max-w-lg">
      <CardHeader>
        <CardTitle className="text-2xl">Political Donation Bonds</CardTitle>
        <CardDescription>
          Donors fund bonds held in escrow by the Issuer. A beneficiary may redeem a transferred bond within 15 days;
          otherwise the donor reclaims it. Everything below runs against your local Hardhat node.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-3">
        {wallet.isConnected ? (
          wallet.isLocalChain ? <p className="text-sm text-muted-foreground">Opening your dashboard…</p>
            : <Button onClick={wallet.switchToLocal}>Switch to Hardhat (31337)</Button>
        ) : (
          <Button onClick={wallet.connect}>Connect wallet</Button>
        )}
        <Button asChild variant="outline"><Link href="/audit">Open public audit view</Link></Button>
      </CardContent>
    </Card>
  )
}
