'use client'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Address, StatusBadge, Table, Td, Th } from "@/components/bond-ui"
import { useChain, useChainData, useChainNow } from "@/hooks/useChain"
import { CONTRACTS, getReadContracts, getReadProvider } from "@/lib/contracts"
import { BOND_STATUS, bondStatus, formatDate, formatEth, toBond } from "@/lib/bonds"
import { loadCancelledIds, loadNames } from "@/lib/queries"

/**
 * Public, read-only view for auditors and citizens: no wallet needed (reads go straight to the node).
 * Shows every bond with donor and beneficiary (the system is pseudonymous, not unlinkable).
 */
export default function AuditPage() {
  const { status } = useChain()
  const now = useChainNow()
  const { data, error } = useChainData(async () => {
    const { bondManagement, issuer } = getReadContracts()
    const count = await bondManagement.getBondCount()
    const bonds = (await Promise.all(Array.from({ length: Number(count) }, (_, i) => bondManagement.getBond(i)))).map(toBond)
    const [names, cancelledIds, escrowBalance, issuerTotal] = await Promise.all([
      loadNames(bonds.flatMap((b) => [b.donor, b.beneficiary])),
      loadCancelledIds(),
      getReadProvider().getBalance(CONTRACTS.issuer.address),
      issuer.totalAmount(),
    ])
    return { bonds, names, cancelledIds, escrowBalance, issuerTotal }
  })

  if (status.checked && !status.deployed) return <p className="text-sm text-muted-foreground">No deployment found (see banner above).</p>
  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data || now === null) return <p className="text-sm text-muted-foreground">Loading…</p>

  const rows = data.bonds.map((b) => ({ ...b, status: bondStatus(b, now, data.cancelledIds) }))
  const totals = new Map()
  for (const b of rows) {
    const key = b.beneficiary.toLowerCase()
    const t = totals.get(key) ?? { address: b.beneficiary, count: 0, pledged: 0n, redeemed: 0n, outstanding: 0n, refunded: 0n }
    t.count += 1
    t.pledged += b.amount
    if (b.isRedeemed) t.redeemed += b.amount
    else if (b.isRefunded) t.refunded += b.amount
    else t.outstanding += b.amount
    totals.set(key, t)
  }
  const outstanding = rows.filter((b) => !b.isRedeemed && !b.isRefunded).reduce((s, b) => s + b.amount, 0n)
  const balanced = data.escrowBalance === outstanding && data.issuerTotal === outstanding
  const count = (s) => rows.filter((b) => b.status === s).length

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Public audit</h1>
        <p className="text-sm text-muted-foreground">Read-only view for auditors and citizens. No wallet required.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription>Bonds</CardDescription><CardTitle data-testid="audit-bond-count">{rows.length}</CardTitle></CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {Object.values(BOND_STATUS).map((s) => `${s} ${count(s)}`).join(" · ")}
          </CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Outstanding (escrowed)</CardDescription><CardTitle>{formatEth(outstanding)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Issuer escrow balance</CardDescription><CardTitle>{formatEth(data.escrowBalance)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Escrow check</CardDescription>
          <CardTitle className={balanced ? "text-emerald-700" : "text-red-700"} data-testid="escrow-check">{balanced ? "Balanced" : "Mismatch"}</CardTitle></CardHeader>
          <CardContent className="text-xs text-muted-foreground">balance = Issuer.totalAmount = sum of open bonds</CardContent></Card>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-lg">Totals per beneficiary</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <thead><tr><Th>Beneficiary</Th><Th>Bonds</Th><Th>Pledged</Th><Th>Redeemed</Th><Th>Outstanding</Th><Th>Refunded to donors</Th></tr></thead>
            <tbody>
              {[...totals.values()].map((t) => (
                <tr key={t.address}>
                  <Td><Address address={t.address} name={data.names[t.address.toLowerCase()]} /></Td>
                  <Td>{t.count}</Td><Td>{formatEth(t.pledged)}</Td><Td>{formatEth(t.redeemed)}</Td>
                  <Td>{formatEth(t.outstanding)}</Td><Td>{formatEth(t.refunded)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-lg">All bonds</CardTitle></CardHeader>
        <CardContent>
          {rows.length === 0 ? <p className="text-sm text-muted-foreground">No bonds yet.</p> : (
            <Table>
              <thead><tr><Th>#</Th><Th>Donor</Th><Th>Beneficiary</Th><Th>Amount</Th><Th>Status</Th><Th>Issued</Th><Th>Expiry</Th></tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id.toString()} data-testid={`audit-row-${b.id}`}>
                    <Td className="font-mono">{b.id.toString()}</Td>
                    <Td><Address address={b.donor} name={data.names[b.donor.toLowerCase()]} /></Td>
                    <Td><Address address={b.beneficiary} name={data.names[b.beneficiary.toLowerCase()]} /></Td>
                    <Td>{formatEth(b.amount)}</Td>
                    <Td><StatusBadge status={b.status} /></Td>
                    <Td className="whitespace-nowrap text-xs">{formatDate(b.issueDate)}</Td>
                    <Td className="whitespace-nowrap text-xs">{formatDate(b.expiresAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
