'use client'

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { TimeTravel } from "@/components/time-travel"
import { useWallet } from "@/hooks/useWallet"
import { useRole } from "@/hooks/useRole"
import { useChain } from "@/hooks/useChain"
import { shortAddress } from "@/lib/bonds"
import { cn } from "@/lib/utils"

export function Header() {
  const wallet = useWallet()
  const role = useRole(wallet.account)
  const { status } = useChain()
  const pathname = usePathname()

  const links = [{ href: "/audit", label: "Audit" }]
  if (wallet.isConnected && role.home && role.home !== "/signup") links.unshift({ href: role.home, label: "Dashboard" })
  if (wallet.isConnected && !role.loading && !role.isRegistered && !role.isRegistryOwner) links.unshift({ href: "/signup", label: "Sign up" })

  return (
    <header className="sticky top-0 z-40 border-b bg-white">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
        <Link href="/" className="text-lg font-semibold tracking-tight">BDB <span className="font-normal text-muted-foreground">Political Donation Bonds</span></Link>
        <nav className="flex gap-1">
          {links.map((l) => (
            <Link key={l.href} href={l.href}
              className={cn("rounded-md px-3 py-1.5 text-sm hover:bg-accent", pathname === l.href && "bg-accent font-medium")}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <TimeTravel />
          {wallet.isConnected ? (
            <>
              {role.role ? <Badge variant="info" data-testid="role-badge">{role.role}</Badge>
                : role.isRegistryOwner ? <Badge variant="info" data-testid="role-badge">Owner</Badge> : null}
              {!wallet.isLocalChain && wallet.chainId !== null && (
                <Button size="sm" variant="destructive" onClick={wallet.switchToLocal}>Switch to Hardhat (31337)</Button>
              )}
              <span className="rounded-md border px-2 py-1 font-mono text-xs" data-testid="account" title={wallet.account}>
                {role.name ? `${role.name} · ` : ""}{shortAddress(wallet.account)}
              </span>
            </>
          ) : (
            <Button size="sm" onClick={wallet.connect} disabled={!wallet.ready}>Connect wallet</Button>
          )}
        </div>
      </div>
      {status.checked && !status.deployed && (
        <div className="border-t bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">
          {status.nodeUp
            ? "Contracts are not deployed on this node. Run: npx hardhat run scripts/seed-demo.ts --network localhost"
            : "Cannot reach the local Hardhat node. Start it with: npx hardhat node --chain-id 31337"}
        </div>
      )}
      {wallet.error && <div className="border-t bg-red-50 px-4 py-2 text-center text-sm text-red-800">{wallet.error}</div>}
    </header>
  )
}
