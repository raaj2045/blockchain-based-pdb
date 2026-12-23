'use client'

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useWallet } from "@/hooks/useWallet"
import { useRole, homeFor } from "@/hooks/useRole"
import { useTx } from "@/hooks/useTx"
import { PUBLIC_ROLES } from "@/lib/bonds"

export default function SignupPage() {
  const router = useRouter()
  const wallet = useWallet()
  const role = useRole(wallet.account)
  const { send, isPending } = useTx()
  const [name, setName] = useState("")
  const [selectedRole, setSelectedRole] = useState("")
  const [done, setDone] = useState(false)

  // after a successful registration, the role event refreshes useRole; then go to the dashboard
  useEffect(() => {
    if (done && role.isRegistered) router.push(homeFor(role))
  }, [done, role, router])

  const pending = isPending("register")
  const trimmed = name.trim()
  const valid = trimmed.length > 0 && trimmed.length <= 100 && PUBLIC_ROLES.includes(selectedRole)

  const submit = async (e) => {
    e.preventDefault()
    const receipt = await send("register", `Register as ${selectedRole}`, (c) => c.userRegistry.registerUser(selectedRole, trimmed))
    if (receipt) setDone(true)
  }

  return (
    <Card className="mx-auto mt-6 max-w-md">
      <CardHeader>
        <CardTitle className="text-2xl">Sign up</CardTitle>
        <CardDescription className="break-all">
          {wallet.isConnected ? <>Register <span className="font-mono">{wallet.account}</span> in the UserRegistry.</> : "Connect a wallet to register."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!wallet.isConnected ? (
          <Button onClick={wallet.connect}>Connect wallet</Button>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            {role.isRegistered && (
              <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
                This address is already registered as <b>{role.role}</b>; the contract will reject a second registration.
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="name">Display name</Label>
              <Input id="name" placeholder="e.g. Donor-1A2B" value={name} maxLength={100} aria-describedby="name-hint"
                onChange={(e) => setName(e.target.value)} />
              <p id="name-hint" className="text-xs text-muted-foreground">
                Use a pseudonym; your legal identity is verified only through E-KYC.
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="role">Role</Label>
              <Select value={selectedRole} onValueChange={setSelectedRole}>
                <SelectTrigger id="role" aria-label="Role">
                  <SelectValue placeholder="Select a role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>Public roles</SelectLabel>
                    {PUBLIC_ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Admin roles (KYCAdmin, SEITDAdmin, Issuer) are assigned by the owner.</p>
            </div>
            <Button type="submit" className="w-full" disabled={!valid || pending || !wallet.isLocalChain}>
              {pending ? "Registering…" : "Sign up"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
