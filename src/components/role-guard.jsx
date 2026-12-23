'use client'

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useWallet } from "@/hooks/useWallet"
import { useRole } from "@/hooks/useRole"
import { useChain } from "@/hooks/useChain"

/**
 * Renders children only for a connected wallet on the local chain whose role passes `allow(roleInfo)`.
 * children may be a function receiving { account, role }.
 */
export function RoleGuard({ allow, title, children }) {
  const wallet = useWallet()
  const role = useRole(wallet.account)
  const { status } = useChain()

  let body = null
  if (!wallet.ready || (wallet.isConnected && role.loading)) {
    body = <p className="text-sm text-muted-foreground">Loading…</p>
  } else if (!wallet.isConnected) {
    body = (
      <>
        <p className="text-sm text-muted-foreground">Connect your wallet to open this dashboard.</p>
        <Button onClick={wallet.connect}>Connect wallet</Button>
      </>
    )
  } else if (!wallet.isLocalChain) {
    body = (
      <>
        <p className="text-sm text-muted-foreground">This DApp runs on the local Hardhat chain (31337).</p>
        <Button onClick={wallet.switchToLocal}>Switch network</Button>
      </>
    )
  } else if (!status.deployed) {
    body = <p className="text-sm text-muted-foreground">Contracts are not deployed (see banner above).</p>
  } else if (!allow(role)) {
    body = (
      <>
        <p className="text-sm text-muted-foreground">
          Your account {role.role ? <>has role <b>{role.role}</b></> : "is not registered"}, which cannot open this page.
        </p>
        <Button asChild variant="outline"><Link href={role.home || "/"}>Go to my dashboard</Link></Button>
      </>
    )
  }

  if (body) {
    return (
      <Card className="mx-auto mt-10 max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>Access restricted by role</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">{body}</CardContent>
      </Card>
    )
  }
  return typeof children === "function" ? children({ account: wallet.account, role }) : children
}
