'use client'

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RoleGuard } from "@/components/role-guard"
import { ApprovalQueue } from "@/components/approval-queue"
import { useChainData } from "@/hooks/useChain"
import { useTx } from "@/hooks/useTx"
import { getReadContracts } from "@/lib/contracts"
import { loadNames } from "@/lib/queries"

export default function SeitdAdminPage() {
  return (
    <RoleGuard title="SEITD administration" allow={(r) => r.role === "SEITDAdmin" || r.isSeitdOwner}>
      {({ role }) => <SeitdAdmin role={role} />}
    </RoleGuard>
  )
}

function SeitdAdmin({ role }) {
  const { data, error } = useChainData(async () => {
    const { seitd } = getReadContracts()
    const [count, capBps] = await Promise.all([seitd.getApprovalRequestorsCount(), seitd.donationCapBps()])
    const addresses = await Promise.all(Array.from({ length: Number(count) }, (_, i) => seitd.getApprovalRequestor(i)))
    const [records, names] = await Promise.all([
      Promise.all(addresses.map((a) => seitd.approvalRecordsMap(a))),
      loadNames(addresses),
    ])
    const rows = addresses.map((address, i) => ({
      address, name: names[address.toLowerCase()],
      status: Number(records[i][0]), documentHash: records[i][1], ipfsCid: records[i][2], netIncome: records[i][3],
    }))
    return { rows, capBps }
  })

  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  const pending = data.rows.filter((r) => r.status === 1)
  const decided = data.rows.filter((r) => r.status !== 1)
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">SEITD administration</h1>
      {role.role !== "SEITDAdmin" && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          As the SEITD contract owner you can set the donation cap. Approving or rejecting requires the SEITDAdmin role.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Pending income approvals ({pending.length})</CardTitle>
          <CardDescription>Approved donors may donate up to {Number(data.capBps) / 100}% of their declared net income.</CardDescription>
        </CardHeader>
        <CardContent>
          <ApprovalQueue rows={pending} showIncome canAct={role.role === "SEITDAdmin"} keyPrefix="seitd"
            onApprove={(c, a) => c.seitd.approveApproval(a)} onReject={(c, a) => c.seitd.rejectApproval(a)} />
        </CardContent>
      </Card>
      {role.isSeitdOwner && <DonationCapCard capBps={data.capBps} />}
      <Card>
        <CardHeader><CardTitle className="text-lg">Decided ({decided.length})</CardTitle></CardHeader>
        <CardContent><ApprovalQueue rows={decided} showIncome canAct={false} keyPrefix="seitd" /></CardContent>
      </Card>
    </div>
  )
}

function DonationCapCard({ capBps }) {
  const { send, isPending } = useTx()
  const [bps, setBps] = useState("")
  const value = /^\d+$/.test(bps) ? Number(bps) : null
  const valid = value !== null && value > 0 && value <= 10000
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Donation cap</CardTitle>
        <CardDescription>Current cap: <b data-testid="cap-bps">{capBps.toString()} bps</b> ({Number(capBps) / 100}% of net income). Owner only.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault()
          send("set-cap", `Set donation cap to ${value} bps`, (c) => c.seitd.setDonationCap(value))
        }}>
          <div className="grid gap-2">
            <Label htmlFor="cap">New cap (basis points, 1–10000)</Label>
            <Input id="cap" className="w-48" inputMode="numeric" placeholder="1000" value={bps} onChange={(e) => setBps(e.target.value.trim())} />
          </div>
          <Button type="submit" disabled={!valid || isPending("set-cap")}>{isPending("set-cap") ? "Saving…" : "Set cap"}</Button>
          {bps && !valid && <p className="w-full text-xs text-red-700">Enter a whole number between 1 and 10000.</p>}
        </form>
      </CardContent>
    </Card>
  )
}
