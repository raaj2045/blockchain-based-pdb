'use client'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { RoleGuard } from "@/components/role-guard"
import { ApprovalQueue } from "@/components/approval-queue"
import { useChainData } from "@/hooks/useChain"
import { getReadContracts } from "@/lib/contracts"
import { loadNames } from "@/lib/queries"

export default function KycAdminPage() {
  return (
    <RoleGuard title="KYC administration" allow={(r) => r.role === "KYCAdmin"}>
      {({ role }) => <KycAdmin role={role} />}
    </RoleGuard>
  )
}

function KycAdmin({ role }) {
  const { data, error } = useChainData(async () => {
    const { kycVerifier } = getReadContracts()
    const count = await kycVerifier.getKycRequestorCount()
    const addresses = await Promise.all(Array.from({ length: Number(count) }, (_, i) => kycVerifier.getKycRequestor(i)))
    const [records, names] = await Promise.all([
      Promise.all(addresses.map((a) => kycVerifier.kycRecordsMap(a))),
      loadNames(addresses),
    ])
    return addresses.map((address, i) => ({
      address, name: names[address.toLowerCase()],
      status: Number(records[i][0]), documentHash: records[i][1], ipfsCid: records[i][2],
    }))
  })

  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  const pending = data.filter((r) => r.status === 1)
  const decided = data.filter((r) => r.status !== 1)
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">KYC administration</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Pending requests ({pending.length})</CardTitle>
          <CardDescription>Check the off-chain document against its hash and CID, then approve or reject.</CardDescription>
        </CardHeader>
        <CardContent>
          <ApprovalQueue rows={pending} canAct={role.role === "KYCAdmin"} keyPrefix="kyc"
            onApprove={(c, a) => c.kycVerifier.approveKYC(a)} onReject={(c, a) => c.kycVerifier.rejectKYC(a)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-lg">Decided ({decided.length})</CardTitle></CardHeader>
        <CardContent><ApprovalQueue rows={decided} canAct={false} keyPrefix="kyc" /></CardContent>
      </Card>
    </div>
  )
}
