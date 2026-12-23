'use client'

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { fingerprintFile } from "@/lib/documents"

/**
 * File picker that fingerprints the document locally (keccak256 + IPFS CIDv1); the file is never uploaded.
 * Calls onChange({ documentHash, ipfsCid, fileName }) or onChange(null).
 */
export function DocumentField({ id, label, value, onChange }) {
  const [error, setError] = useState(null)
  const onFile = async (e) => {
    setError(null)
    const file = e.target.files?.[0]
    if (!file) return onChange(null)
    try {
      onChange({ ...(await fingerprintFile(file)), fileName: file.name })
    } catch (err) {
      setError(err?.message ?? String(err))
      onChange(null)
    }
  }
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="file" onChange={onFile} />
      {value && (
        <div className="rounded-md bg-muted p-2 font-mono text-[11px] leading-relaxed break-all" data-testid={`${id}-fingerprint`}>
          <div><span className="text-muted-foreground">keccak256 </span>{value.documentHash}</div>
          <div><span className="text-muted-foreground">CIDv1 </span>{value.ipfsCid}</div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Hashed in your browser. Only the hash and CID go on-chain; nothing is uploaded.</p>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  )
}
