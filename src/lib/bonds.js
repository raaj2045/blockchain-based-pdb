import { formatEther } from "ethers";

/** Mirrors BOND_VALIDITY_PERIOD in contracts/BondConstants.sol */
export const BOND_VALIDITY_SECONDS = 15n * 24n * 60n * 60n;

export const BOND_STATUS = {
  ISSUED: "Issued",
  TRANSFERRED: "Transferred",
  REDEEMED: "Redeemed",
  CANCELLED: "Cancelled",
  RECLAIMED: "Reclaimed",
  EXPIRED: "Expired",
};

/** Normalise BondManagement.getBond(id) output. */
export function toBond(raw) {
  return {
    id: raw[0],
    issuerBondId: raw[1],
    amount: raw[2],
    donor: raw[3],
    beneficiary: raw[4],
    isTransfered: raw[5],
    isRedeemed: raw[6],
    isDisbursed: raw[7],
    isRefunded: raw[8],
    issueDate: raw[9],
    expiresAt: raw[9] + BOND_VALIDITY_SECONDS,
  };
}

/**
 * Display status. A refunded bond is "Cancelled" if a BondCancelled event exists for it, else
 * "Reclaimed" (the contract stores one isRefunded flag for both paths).
 * @param {bigint} chainNow current chain timestamp (seconds)
 * @param {Set<string>} cancelledIds bond ids (as strings) with a BondCancelled event
 */
export function bondStatus(bond, chainNow, cancelledIds) {
  if (bond.isRedeemed) return BOND_STATUS.REDEEMED;
  if (bond.isRefunded) return cancelledIds?.has(bond.id.toString()) ? BOND_STATUS.CANCELLED : BOND_STATUS.RECLAIMED;
  if (chainNow > bond.expiresAt) return BOND_STATUS.EXPIRED;
  return bond.isTransfered ? BOND_STATUS.TRANSFERRED : BOND_STATUS.ISSUED;
}

/** Which actions are valid for a row (mirrors the contracts' require checks). */
export function donorActions(bond, chainNow) {
  const expired = chainNow > bond.expiresAt;
  const open = !bond.isRedeemed && !bond.isRefunded;
  return {
    transfer: open && !bond.isTransfered && !expired,
    cancel: open && !bond.isTransfered,
    reclaim: open && expired,
  };
}

export function canRedeem(bond, chainNow) {
  return bond.isTransfered && !bond.isRedeemed && !bond.isRefunded && chainNow <= bond.expiresAt;
}

export function formatEth(wei) {
  return `${formatEther(wei)} ETH`;
}

export function shortAddress(address) {
  return address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";
}

export function formatDate(seconds) {
  return new Date(Number(seconds) * 1000).toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

/** "3d 04h 12m" style countdown; "expired" when <= 0. */
export function formatCountdown(secondsLeft) {
  const s = Number(secondsLeft);
  if (s <= 0) return "expired";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return d > 0
    ? `${d}d ${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m`
    : `${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s`;
}

export const KYC_STATUS = ["None", "Pending", "Approved", "Rejected"];
export const SEITD_STATUS = ["None", "Pending", "Approved", "Rejected"];
export const PUBLIC_ROLES = ["IndividualDonor", "CorporateDonor", "Beneficiary"];
export const PRIVILEGED_ROLES = ["KYCAdmin", "SEITDAdmin", "Issuer"];
export const ALL_ROLES = [...PUBLIC_ROLES, ...PRIVILEGED_ROLES];
