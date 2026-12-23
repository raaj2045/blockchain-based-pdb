'use client'

import { Badge } from "@/components/ui/badge"
import { BOND_STATUS, formatCountdown, shortAddress } from "@/lib/bonds"

const VARIANT = {
  [BOND_STATUS.ISSUED]: "secondary",
  [BOND_STATUS.TRANSFERRED]: "info",
  [BOND_STATUS.REDEEMED]: "success",
  [BOND_STATUS.CANCELLED]: "muted",
  [BOND_STATUS.RECLAIMED]: "warning",
  [BOND_STATUS.EXPIRED]: "destructive",
}

export function StatusBadge({ status }) {
  return <Badge variant={VARIANT[status] ?? "outline"} data-status={status}>{status}</Badge>
}

/** Countdown to bond expiry against chain time; only meaningful while the bond is open. */
export function Countdown({ bond, now }) {
  if (now === null) return <span>…</span>
  if (bond.isRedeemed || bond.isRefunded) return <span className="text-muted-foreground">–</span>
  const left = bond.expiresAt - now
  return (
    <span className={left <= 0n ? "text-red-700" : left < 86400n ? "text-amber-700" : ""}>
      {formatCountdown(left)}
    </span>
  )
}

export function Address({ address, name }) {
  return (
    <span title={address}>
      {name ? <span className="font-medium">{name} </span> : null}
      <span className="font-mono text-xs text-muted-foreground">{shortAddress(address)}</span>
    </span>
  )
}

export function Table({ children }) {
  return <div className="overflow-x-auto"><table className="w-full text-sm">{children}</table></div>
}
export function Th({ children, className = "" }) {
  return <th className={`border-b px-2 py-2 text-left font-medium text-muted-foreground ${className}`}>{children}</th>
}
export function Td({ children, className = "" }) {
  return <td className={`border-b px-2 py-2 align-middle ${className}`}>{children}</td>
}
