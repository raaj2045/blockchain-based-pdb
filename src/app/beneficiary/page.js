'use client'

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { RoleGuard } from "@/components/role-guard"
import { Address, Countdown, StatusBadge, Table, Td, Th } from "@/components/bond-ui"
import { useChainData, useChainNow } from "@/hooks/useChain"
import { useTx } from "@/hooks/useTx"
import { getReadContracts } from "@/lib/contracts"
import { bondStatus, canRedeem, formatDate, formatEth, toBond } from "@/lib/bonds"
import { loadCancelledIds, loadNames } from "@/lib/queries"

export default function BeneficiaryPage() {
  return (
    <RoleGuard title="Beneficiary dashboard" allow={(r) => r.role === "Beneficiary"}>
      {({ account, role }) => <BeneficiaryDashboard account={account} role={role} />}
    </RoleGuard>
  )
}

function BeneficiaryDashboard({ account, role }) {
  const now = useChainNow()
  const { send, isPending } = useTx()
  const { data, error } = useChainData(async () => {
    const { bondManagement } = getReadContracts()
    const ids = await bondManagement.getBeneficiaryBonds(account)
    const bonds = (await Promise.all(ids.map((id) => bondManagement.getBond(id)))).map(toBond).reverse()
    const [names, cancelledIds] = await Promise.all([loadNames(bonds.map((b) => b.donor)), loadCancelledIds()])
    return { bonds, names, cancelledIds }
  }, [account])

  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  const received = data.bonds.filter((b) => b.isRedeemed).reduce((s, b) => s + b.amount, 0n)
  const redeemable = now === null ? 0n : data.bonds.filter((b) => canRedeem(b, now)).reduce((s, b) => s + b.amount, 0n)

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Beneficiary dashboard · {role.name}</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardDescription>Incoming bonds</CardDescription><CardTitle>{data.bonds.length}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Redeemable now</CardDescription><CardTitle data-testid="redeemable">{formatEth(redeemable)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Received (redeemed)</CardDescription><CardTitle data-testid="received">{formatEth(received)}</CardTitle></CardHeader></Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Incoming bonds</CardTitle>
          <CardDescription>A bond can be redeemed once the donor has transferred it, within 15 days of issue. Funds are paid out on redemption.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.bonds.length === 0 ? <p className="text-sm text-muted-foreground">No bonds yet.</p> : (
            <Table>
              <thead><tr><Th>#</Th><Th>Donor</Th><Th>Amount</Th><Th>Status</Th><Th>Issued</Th><Th>Expires in</Th><Th className="text-right">Action</Th></tr></thead>
              <tbody>
                {data.bonds.map((bond) => {
                  const id = bond.id.toString()
                  const key = `redeem-${id}`
                  return (
                    <tr key={id} data-testid={`bond-row-${id}`}>
                      <Td className="font-mono">{id}</Td>
                      <Td><Address address={bond.donor} name={data.names[bond.donor.toLowerCase()]} /></Td>
                      <Td>{formatEth(bond.amount)}</Td>
                      <Td>{now !== null && <StatusBadge status={bondStatus(bond, now, data.cancelledIds)} />}</Td>
                      <Td className="whitespace-nowrap text-xs">{formatDate(bond.issueDate)}</Td>
                      <Td className="whitespace-nowrap text-xs"><Countdown bond={bond} now={now} /></Td>
                      <Td className="text-right">
                        {now !== null && canRedeem(bond, now) ? (
                          <Button size="sm" disabled={isPending(key)}
                            onClick={() => send(key, `Redeem bond #${id}`, (c) => c.bondManagement.redeemBond(bond.id))}>
                            {isPending(key) ? "Redeeming…" : "Redeem"}
                          </Button>
                        ) : !bond.isTransfered && !bond.isRefunded && now !== null && now <= bond.expiresAt ? (
                          <span className="text-xs text-muted-foreground">awaiting donor transfer</span>
                        ) : null}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
