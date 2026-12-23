'use client'

import { CheckCircle2, Loader2, X, XCircle } from "lucide-react"
import { useTx } from "@/hooks/useTx"
import { cn } from "@/lib/utils"

const STYLE = {
  pending: "border-sky-200 bg-white",
  mined: "border-emerald-200 bg-white",
  reverted: "border-red-200 bg-white",
}

export function TxToaster() {
  const { toasts, dismiss } = useTx()
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} role="status" data-tx-status={t.status}
          className={cn("pointer-events-auto rounded-lg border p-3 text-sm shadow-lg", STYLE[t.status])}>
          <div className="flex items-start gap-2">
            {t.status === "pending" && <Loader2 className="mt-0.5 h-4 w-4 animate-spin text-sky-600" />}
            {t.status === "mined" && <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" />}
            {t.status === "reverted" && <XCircle className="mt-0.5 h-4 w-4 text-red-600" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {t.label}
                <span className="ml-1 font-normal text-muted-foreground">
                  {t.status === "pending" && (t.hash ? "· waiting for block" : "· confirm in wallet")}
                  {t.status === "mined" && "· mined"}
                  {t.status === "reverted" && "· reverted"}
                </span>
              </div>
              {t.hash && <div className="truncate font-mono text-xs text-muted-foreground" title={t.hash}>tx {t.hash}</div>}
              {t.status === "mined" && (
                <div className="text-xs text-muted-foreground">
                  block {t.block} · gas used {t.gasUsed?.toLocaleString("en-US")}
                </div>
              )}
              {t.status === "reverted" && <div className="mt-1 text-xs text-red-700">{t.message}</div>}
            </div>
            <button className="text-muted-foreground hover:text-foreground" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
