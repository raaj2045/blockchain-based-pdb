'use client'

import { useState } from "react"
import Link from "next/link"
import { isAddress } from "ethers"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RoleGuard } from "@/components/role-guard"
import { Address, Table, Td, Th } from "@/components/bond-ui"
import { useChainData } from "@/hooks/useChain"
import { useTx } from "@/hooks/useTx"
import { getReadContracts } from "@/lib/contracts"
import { ALL_ROLES, PRIVILEGED_ROLES } from "@/lib/bonds"
import { loadUsersWithRole } from "@/lib/queries"

export default function OwnerPage() {
  return (
    <RoleGuard title="Owner administration" allow={(r) => r.isRegistryOwner}>
      {({ role }) => <OwnerAdmin role={role} />}
    </RoleGuard>
  )
}

function OwnerAdmin({ role }) {
  const { data, error } = useChainData(async () => {
    const { userRegistry } = getReadContracts()
    const lists = await Promise.all(ALL_ROLES.map((r) => loadUsersWithRole(userRegistry, r)))
    return { users: lists.flat() }
  })

  if (error) return <p className="text-sm text-red-700">Failed to load: {error.message}</p>
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Owner administration</h1>
        {role.isSeitdOwner && (
          <Button asChild variant="outline"><Link href="/admin/seitd">Donation cap (SEITD owner)</Link></Button>
        )}
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <AssignRoleCard />
        <UpdateRoleCard />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Users ({data.users.length})</CardTitle>
          <CardDescription>
            KYC and SEITD requests are approved or rejected by accounts holding the KYCAdmin / SEITDAdmin role assigned here
            (the contracts check the role, not ownership). Changing a user&apos;s role away from an admin role revokes it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <thead><tr><Th>User</Th><Th>Role</Th></tr></thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.addr}><Td><Address address={u.addr} name={u.name} /></Td><Td><Badge variant="outline">{u.role}</Badge></Td></tr>
              ))}
            </tbody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

function AssignRoleCard() {
  const { send, isPending } = useTx()
  const [address, setAddress] = useState("")
  const [role, setRole] = useState("")
  const [name, setName] = useState("")
  const valid = isAddress(address) && PRIVILEGED_ROLES.includes(role) && name.trim().length > 0 && name.trim().length <= 100
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Assign privileged role</CardTitle>
        <CardDescription>assignPrivilegedRole(address, role, name)</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-3" onSubmit={(e) => {
          e.preventDefault()
          send("assign-role", `Assign ${role}`, (c) => c.userRegistry.assignPrivilegedRole(address, role, name.trim()))
        }}>
          <div className="grid gap-2"><Label htmlFor="assign-address">Address</Label>
            <Input id="assign-address" placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value.trim())} /></div>
          <div className="grid gap-2"><Label htmlFor="assign-role">Role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="assign-role" aria-label="Privileged role"><SelectValue placeholder="Select a role" /></SelectTrigger>
              <SelectContent>{PRIVILEGED_ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
            </Select></div>
          <div className="grid gap-2"><Label htmlFor="assign-name">Name</Label>
            <Input id="assign-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></div>
          {address && !isAddress(address) && <p className="text-xs text-red-700">Not a valid address.</p>}
          <Button type="submit" disabled={!valid || isPending("assign-role")}>{isPending("assign-role") ? "Assigning…" : "Assign role"}</Button>
        </form>
      </CardContent>
    </Card>
  )
}

function UpdateRoleCard() {
  const { send, isPending } = useTx()
  const [address, setAddress] = useState("")
  const [role, setRole] = useState("")
  const valid = isAddress(address) && ALL_ROLES.includes(role)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Update user role</CardTitle>
        <CardDescription>updateUserRole(address, newRole) for a registered user</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-3" onSubmit={(e) => {
          e.preventDefault()
          send("update-role", `Change role to ${role}`, (c) => c.userRegistry.updateUserRole(address, role))
        }}>
          <div className="grid gap-2"><Label htmlFor="update-address">Address</Label>
            <Input id="update-address" placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value.trim())} /></div>
          <div className="grid gap-2"><Label htmlFor="update-role">New role</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger id="update-role" aria-label="New role"><SelectValue placeholder="Select a role" /></SelectTrigger>
              <SelectContent>{ALL_ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
            </Select></div>
          {address && !isAddress(address) && <p className="text-xs text-red-700">Not a valid address.</p>}
          <Button type="submit" disabled={!valid || isPending("update-role")}>{isPending("update-role") ? "Updating…" : "Update role"}</Button>
        </form>
      </CardContent>
    </Card>
  )
}
