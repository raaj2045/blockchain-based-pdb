'use client'

import { useEffect, useState } from "react";
import { getReadContracts } from "@/lib/contracts";
import { useChain } from "@/hooks/useChain";

/** Dashboard path for a role. */
export function homeFor(info) {
  if (!info) return "/";
  switch (info.role) {
    case "IndividualDonor":
    case "CorporateDonor":
      return "/donor";
    case "Beneficiary":
      return "/beneficiary";
    case "KYCAdmin":
      return "/admin/kyc";
    case "SEITDAdmin":
      return "/admin/seitd";
    default:
      if (info.isRegistryOwner) return "/admin/owner";
      if (info.isSeitdOwner) return "/admin/seitd";
      return "/signup";
  }
}

/**
 * Role of `account` from UserRegistry.getUser, plus contract ownership. KYC / SEITD approve and reject
 * are gated on the KYCAdmin / SEITDAdmin roles; ownership only matters for the owner page (UserRegistry)
 * and the donation cap (SEITD owner). Re-reads on registry/ownership events.
 */
export function useRole(account) {
  const { version, status } = useChain();
  const [info, setInfo] = useState({ loading: true });

  useEffect(() => {
    if (!account || !status.deployed) {
      setInfo({ loading: !status.checked });
      return;
    }
    let cancelled = false;
    const { userRegistry, kycVerifier, seitd } = getReadContracts();
    Promise.all([userRegistry.getUser(account), userRegistry.owner(), kycVerifier.owner(), seitd.owner()])
      .then(([[name, role], regOwner, kycOwner, seitdOwner]) => {
        if (cancelled) return;
        const same = (a) => a.toLowerCase() === account.toLowerCase();
        const next = {
          loading: false,
          name,
          role,
          isRegistered: name.length > 0,
          isRegistryOwner: same(regOwner),
          isKycOwner: same(kycOwner),
          isSeitdOwner: same(seitdOwner),
        };
        next.home = homeFor(next);
        setInfo(next);
      })
      .catch((error) => !cancelled && setInfo({ loading: false, error }));
    return () => {
      cancelled = true;
    };
  }, [account, version, status.deployed, status.checked]);

  return info;
}
