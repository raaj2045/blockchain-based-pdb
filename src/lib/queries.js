import { getReadContracts } from "@/lib/contracts"

/**
 * Current beneficiaries. UserRegistry.usersByRole returns snapshots pushed at registration time and is
 * never pruned when a role changes, so each entry is re-checked against getUser() and de-duplicated.
 */
export async function loadBeneficiaries() {
  const { userRegistry } = getReadContracts()
  return loadUsersWithRole(userRegistry, "Beneficiary")
}

export async function loadUsersWithRole(userRegistry, role) {
  const entries = await userRegistry.usersByRole(role)
  const unique = [...new Map(entries.map((u) => [u.addr.toLowerCase(), u.addr])).values()]
  const users = await Promise.all(unique.map(async (addr) => {
    const [name, currentRole] = await userRegistry.getUser(addr)
    return { addr, name, role: currentRole }
  }))
  return users.filter((u) => u.role === role)
}

/** Bond ids (strings) refunded through cancelBond, from BondCancelled events (vs. reclaimExpiredBond). */
export async function loadCancelledIds() {
  const { bondManagement } = getReadContracts()
  const logs = await bondManagement.queryFilter(bondManagement.filters.BondCancelled(), 0)
  return new Set(logs.map((l) => l.args.bondId.toString()))
}

/** address(lowercase) -> name, for any set of addresses. */
export async function loadNames(addresses) {
  const { userRegistry } = getReadContracts()
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))]
  const names = await Promise.all(unique.map((a) => userRegistry.getUser(a).then(([name]) => name)))
  return Object.fromEntries(unique.map((a, i) => [a, names[i]]))
}
