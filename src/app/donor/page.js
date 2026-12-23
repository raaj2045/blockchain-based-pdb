'use client'

import { useState } from "react"
import { parseEther } from "ethers"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RoleGuard } from "@/components/role-guard"
import { DocumentField } from "@/components/document-field"
import { Address, Countdown, StatusBadge, Table, Td, Th } from "@/components/bond-ui"
import { useChainData, useChainNow } from "@/hooks/useChain"
import { useTx } from "@/hooks/useTx"
import { getReadContracts } from "@/lib/contracts"
import { bondStatus, donorActions, formatDate, formatEth, KYC_STATUS, SEITD_STATUS, toBond } from "@/lib/bonds"
import { loadBeneficiaries, loadCancelledIds } from "@/lib/queries"

const isDonor = (r) => r.role === "IndividualDonor" || r.role === "CorporateDonor"

export default function DonorPage() {
  return (
    <RoleGuard title="Donor dashboard" allow={isDonor}>
      {({ account, role }) => <DonorDashboard account={account} role={role} />}
    </RoleGuard>
  )
}

function DonorDashboard({ account, role }) {
  const { data, error } = useChainData(async () => {
    const { kycVerifier, seitd, bondManagement } = getReadContracts()
    const [kyc, approval, maxCapacity, remaining, donated, capBps, minBond, bondIds, beneficiaries, cancelledIds] =
      await Promise.all([
        kycVerifier.kycRecordsMap(account),
        seitd.approvalRecordsMap(account),
        seitd.getMaxDonationCapacity(account),
        bondManagement.getRemainingDonationCapacity(account),
        bondManagement.totalDonations(account),
        seitd.donationCapBps(),
        bondManagement.MIN_BOND_AMOUNT(),
        bondManagement.getDonorBonds(account),
        loadBeneficiaries(),
        loadCancelledIds(),
      ])
    const bonds = (await Promise.all(bondIds.map((id) => bondManagement.getBond(id)))).map(toBond)
    return {
      kyc: { status: Number(kyc[0]), documentHash: kyc[1], ipfsCid: kyc[2] },
      seitd: { status: Number(approval[0]), documentHash: approval[1], ipfsCid: approval[2], netIncome: approval[3] },
      maxCapacity, remaining, donated, capBps, minBond, bonds: bonds.reverse(), beneficiaries, cancelledIds,
    }
  }, [account])

  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  const onboarded = data.kyc.status === 2 && data.seitd.status === 2
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Donor dashboard</h1>
      <OnboardingCard role={role} data={data} />
      <div className="grid gap-6 md:grid-cols-2">
        <KycCard kyc={data.kyc} />
        <SeitdCard seitd={data.seitd} capBps={data.capBps} />
      </div>
      <BondRequestCard data={data} enabled={onboarded} />
      <MyBondsCard bonds={data.bonds} beneficiaries={data.beneficiaries} cancelledIds={data.cancelledIds} />
    </div>
  )
}

function statusVariant(s) {
  return s === 2 ? "success" : s === 1 ? "warning" : s === 3 ? "destructive" : "muted"
}

function OnboardingCard({ role, data }) {
  const pct = Number(data.capBps) / 100
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Onboarding status</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Registration"><Badge variant="success">{role.role}</Badge><div className="text-xs text-muted-foreground">{role.name}</div></Stat>
        <Stat label="KYC"><Badge variant={statusVariant(data.kyc.status)} data-testid="kyc-status">{KYC_STATUS[data.kyc.status]}</Badge></Stat>
        <Stat label="SEITD"><Badge variant={statusVariant(data.seitd.status)} data-testid="seitd-status">{SEITD_STATUS[data.seitd.status]}</Badge>
          {data.seitd.netIncome > 0n && <div className="text-xs text-muted-foreground">income {formatEth(data.seitd.netIncome)}</div>}</Stat>
        <Stat label={`Max capacity (${pct}% of income)`}><span data-testid="max-capacity">{formatEth(data.maxCapacity)}</span></Stat>
        <Stat label="Donated (outstanding)">{formatEth(data.donated)}</Stat>
        <Stat label="Remaining capacity"><span className="font-semibold" data-testid="remaining-capacity">{formatEth(data.remaining)}</span></Stat>
      </CardContent>
    </Card>
  )
}

function Stat({ label, children }) {
  return (
    <div className="grid content-start gap-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm">{children}</div>
    </div>
  )
}

function StoredDocument({ record }) {
  if (!record.ipfsCid) return null
  return (
    <div className="rounded-md bg-muted p-2 font-mono text-[11px] leading-relaxed break-all">
      <div><span className="text-muted-foreground">on-chain hash </span>{record.documentHash}</div>
      <div><span className="text-muted-foreground">on-chain CID </span>{record.ipfsCid}</div>
    </div>
  )
}

function KycCard({ kyc }) {
  const { send, isPending } = useTx()
  const [doc, setDoc] = useState(null)
  const canRequest = kyc.status === 0
  const canUpdate = kyc.status === 1 || kyc.status === 3
  const key = "kyc"

  const submit = (e) => {
    e.preventDefault()
    if (canRequest) send(key, "Request KYC", (c) => c.kycVerifier.requestKYC(doc.documentHash, doc.ipfsCid))
    else send(key, "Update KYC details", (c) => c.kycVerifier.updateKYCDetails(doc.documentHash, doc.ipfsCid))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">KYC verification</CardTitle>
        <CardDescription>
          Status: <b>{KYC_STATUS[kyc.status]}</b>
          {kyc.status === 3 && " · the KYC admin rejected the request; update your document to resubmit."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <StoredDocument record={kyc} />
        {(canRequest || canUpdate) && (
          <form className="grid gap-4" onSubmit={submit}>
            <DocumentField id="kyc-doc" label="Identity document" value={doc} onChange={setDoc} />
            <Button type="submit" disabled={!doc || isPending(key)}>
              {isPending(key) ? "Submitting…" : canRequest ? "Request KYC" : "Update KYC details"}
            </Button>
          </form>
        )}
        {kyc.status === 2 && <p className="text-sm text-emerald-700">KYC approved.</p>}
      </CardContent>
    </Card>
  )
}

function SeitdCard({ seitd, capBps }) {
  const { send, isPending } = useTx()
  const [doc, setDoc] = useState(null)
  const [income, setIncome] = useState("")
  const canRequest = seitd.status === 0
  const canUpdate = seitd.status === 1 || seitd.status === 3
  const key = "seitd"

  let incomeWei = null
  let incomeError = null
  if (income) {
    try {
      incomeWei = parseEther(income)
      if (incomeWei < parseEther("1")) incomeError = "Minimum net income is 1 ETH."
      else if (incomeWei > parseEther("1000000")) incomeError = "Maximum net income is 1,000,000 ETH."
    } catch {
      incomeError = "Enter an ETH amount, e.g. 100 or 12.5"
    }
  }

  const submit = (e) => {
    e.preventDefault()
    if (canRequest) send(key, "Request SEITD approval", (c) => c.seitd.requestApproval(doc.documentHash, doc.ipfsCid, incomeWei))
    else send(key, "Update SEITD details", (c) => c.seitd.updateApprovalDetails(doc.documentHash, doc.ipfsCid, incomeWei))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">SEITD income approval</CardTitle>
        <CardDescription>
          Status: <b>{SEITD_STATUS[seitd.status]}</b> · you may donate up to {Number(capBps) / 100}% of approved net income.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <StoredDocument record={seitd} />
        {(canRequest || canUpdate) && (
          <form className="grid gap-4" onSubmit={submit}>
            <DocumentField id="seitd-doc" label="Income statement" value={doc} onChange={setDoc} />
            <div className="grid gap-2">
              <Label htmlFor="income">Declared net income (ETH)</Label>
              <Input id="income" inputMode="decimal" placeholder="100" value={income} onChange={(e) => setIncome(e.target.value.trim())} />
              {incomeError && <p className="text-xs text-red-700">{incomeError}</p>}
            </div>
            <Button type="submit" disabled={!doc || !incomeWei || Boolean(incomeError) || isPending(key)}>
              {isPending(key) ? "Submitting…" : canRequest ? "Request SEITD approval" : "Update SEITD details"}
            </Button>
          </form>
        )}
        {seitd.status === 2 && <p className="text-sm text-emerald-700">Income approved.</p>}
      </CardContent>
    </Card>
  )
}

function BondRequestCard({ data, enabled }) {
  const { send, isPending } = useTx()
  const [beneficiary, setBeneficiary] = useState("")
  const [amount, setAmount] = useState("")
  const key = "request-bond"

  let wei = null
  let amountError = null
  if (amount) {
    try {
      wei = parseEther(amount)
      if (wei <= 0n) amountError = "Amount must be greater than 0."
      else if (wei < data.minBond) amountError = `Minimum bond is ${formatEth(data.minBond)}.`
      else if (wei > data.remaining) amountError = `Exceeds your remaining capacity of ${formatEth(data.remaining)}.`
    } catch {
      amountError = "Enter an ETH amount, e.g. 1.5"
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    const receipt = await send(key, `Request ${amount} ETH bond`, (c) => c.bondManagement.requestBond(beneficiary, { value: wei }))
    if (receipt) setAmount("")
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Request a bond</CardTitle>
        <CardDescription>
          {enabled ? <>The ETH is escrowed by the Issuer. Remaining capacity: <b>{formatEth(data.remaining)}</b>.</>
            : "Available once KYC and SEITD are both approved."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid items-end gap-4 md:grid-cols-[1fr_200px_auto]" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="beneficiary">Beneficiary</Label>
            <Select value={beneficiary} onValueChange={setBeneficiary} disabled={!enabled}>
              <SelectTrigger id="beneficiary" aria-label="Beneficiary">
                <SelectValue placeholder="Select a political party" />
              </SelectTrigger>
              <SelectContent>
                {data.beneficiaries.map((b) => (
                  <SelectItem key={b.addr} value={b.addr}>{b.name} · {b.addr.slice(0, 6)}…{b.addr.slice(-4)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="amount">Amount (ETH)</Label>
            <Input id="amount" inputMode="decimal" placeholder="1.0" value={amount} disabled={!enabled}
              onChange={(e) => setAmount(e.target.value.trim())} />
          </div>
          <Button type="submit" disabled={!enabled || !beneficiary || !wei || Boolean(amountError) || isPending(key)}>
            {isPending(key) ? "Requesting…" : "Request bond"}
          </Button>
        </form>
        {amountError && <p className="mt-2 text-xs text-red-700" data-testid="amount-error">{amountError}</p>}
      </CardContent>
    </Card>
  )
}

function MyBondsCard({ bonds, beneficiaries, cancelledIds }) {
  const now = useChainNow()
  const { send, isPending } = useTx()
  const names = Object.fromEntries(beneficiaries.map((b) => [b.addr.toLowerCase(), b.name]))

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">My bonds</CardTitle>
        <CardDescription>
          Transfer hands the bond to the beneficiary, who has 15 days from issue to redeem it. Cancel is possible
          only before transfer; after expiry an unredeemed bond can be reclaimed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {bonds.length === 0 ? <p className="text-sm text-muted-foreground">No bonds yet.</p> : (
          <Table>
            <thead><tr><Th>#</Th><Th>Beneficiary</Th><Th>Amount</Th><Th>Status</Th><Th>Issued</Th><Th>Expires in</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {bonds.map((bond) => {
                const id = bond.id.toString()
                const status = now === null ? null : bondStatus(bond, now, cancelledIds)
                const actions = now === null ? {} : donorActions(bond, now)
                return (
                  <tr key={id} data-testid={`bond-row-${id}`}>
                    <Td className="font-mono">{id}</Td>
                    <Td><Address address={bond.beneficiary} name={names[bond.beneficiary.toLowerCase()]} /></Td>
                    <Td>{formatEth(bond.amount)}</Td>
                    <Td>{status && <StatusBadge status={status} />}</Td>
                    <Td className="whitespace-nowrap text-xs">{formatDate(bond.issueDate)}</Td>
                    <Td className="whitespace-nowrap text-xs"><Countdown bond={bond} now={now} /></Td>
                    <Td className="text-right">
                      <div className="flex justify-end gap-2">
                        {actions.transfer && (
                          <Button size="sm" disabled={isPending(`transfer-${id}`)}
                            onClick={() => send(`transfer-${id}`, `Transfer bond #${id}`, (c) => c.bondManagement.transferBond(bond.id))}>
                            {isPending(`transfer-${id}`) ? "Transferring…" : "Transfer"}
                          </Button>
                        )}
                        {actions.cancel && (
                          <Button size="sm" variant="outline" disabled={isPending(`cancel-${id}`)}
                            onClick={() => send(`cancel-${id}`, `Cancel bond #${id}`, (c) => c.bondManagement.cancelBond(bond.id))}>
                            {isPending(`cancel-${id}`) ? "Cancelling…" : "Cancel"}
                          </Button>
                        )}
                        {actions.reclaim && (
                          <Button size="sm" variant="destructive" disabled={isPending(`reclaim-${id}`)}
                            onClick={() => send(`reclaim-${id}`, `Reclaim bond #${id}`, (c) => c.bondManagement.reclaimExpiredBond(bond.id))}>
                            {isPending(`reclaim-${id}`) ? "Reclaiming…" : "Reclaim"}
                          </Button>
                        )}
                      </div>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
