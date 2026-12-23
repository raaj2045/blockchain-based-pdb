'use client'

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Address, Table, Td, Th } from "@/components/bond-ui"
import { useTx } from "@/hooks/useTx"
import { formatEth } from "@/lib/bonds"

const STATUS = ["None", "Pending", "Approved", "Rejected"]
const VARIANT = ["muted", "warning", "success", "destructive"]

/** Shared KYC / SEITD request table with approve / reject buttons on pending rows. */
export function ApprovalQueue({ rows, showIncome, canAct, onApprove, onReject, keyPrefix }) {
  const { send, isPending } = useTx()
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No requests.</p>
  return (
    <Table>
      <thead>
        <tr><Th>Requestor</Th>{showIncome && <Th>Declared income</Th>}<Th>Document hash / IPFS CID</Th><Th>Status</Th><Th className="text-right">Decision</Th></tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const approveKey = `${keyPrefix}-approve-${r.address}`
          const rejectKey = `${keyPrefix}-reject-${r.address}`
          const busy = isPending(approveKey) || isPending(rejectKey)
          return (
            <tr key={r.address} data-testid={`request-${r.address}`}>
              <Td><Address address={r.address} name={r.name} /></Td>
              {showIncome && <Td>{formatEth(r.netIncome)}</Td>}
              <Td className="max-w-[360px] font-mono text-[11px] break-all">
                <div>{r.documentHash}</div>
                <div className="text-muted-foreground">{r.ipfsCid}</div>
              </Td>
              <Td><Badge variant={VARIANT[r.status]}>{STATUS[r.status]}</Badge></Td>
              <Td className="text-right">
                {r.status === 1 && canAct && (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" disabled={busy} onClick={() => send(approveKey, `Approve ${r.name || r.address}`, (c) => onApprove(c, r.address))}>
                      {isPending(approveKey) ? "Approving…" : "Approve"}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => send(rejectKey, `Reject ${r.name || r.address}`, (c) => onReject(c, r.address))}>
                      {isPending(rejectKey) ? "Rejecting…" : "Reject"}
                    </Button>
                  </div>
                )}
              </Td>
            </tr>
          )
        })}
      </tbody>
    </Table>
  )
}
