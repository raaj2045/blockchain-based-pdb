import { AbiCoder, dataSlice } from "ethers";

const ERROR_STRING_SELECTOR = "0x08c379a0"; // Error(string)
const PANIC_SELECTOR = "0x4e487b71"; // Panic(uint256)

/** Readable explanations for the contracts' revert strings (raw reason is always shown too). */
const FRIENDLY = {
  "Already registered": "This address is already registered.",
  "Invalid public role": "That role cannot be self-registered. Choose IndividualDonor, CorporateDonor or Beneficiary.",
  "Name empty": "Please enter a name.",
  "Name too long": "Name must be at most 100 characters.",
  "Only owner": "Only the contract owner can do this.",
  "Access denied": "Only the contract owner can do this.",
  "Not KYC admin": "Only an account with the KYCAdmin role can approve or reject KYC.",
  "Not SEITD admin": "Only an account with the SEITDAdmin role can approve or reject SEITD requests.",
  "Bond refunded": "The bond was cancelled or reclaimed and can no longer be transferred.",
  "Invalid role": "That is not a privileged role (KYCAdmin, SEITDAdmin or Issuer).",
  "Not registered": "That address is not registered.",
  "Same role": "The user already has that role.",
  "Hash empty": "Document hash is missing.",
  "CID empty": "Document CID is missing.",
  "CID too long": "Document CID is longer than 128 characters.",
  "KYC approved": "KYC is already approved.",
  "KYC pending": "A KYC request is already pending.",
  "KYC not pending": "This KYC request is no longer pending.",
  "Only pending/rejected": "Details can only be updated while pending or after rejection.",
  "Income too low": "Net income must be at least 1 ETH.",
  "Income exceeds max": "Net income must be at most 1,000,000 ETH.",
  "Already approved": "SEITD is already approved.",
  "Already pending": "An SEITD request is already pending.",
  "Not pending": "This SEITD request is no longer pending.",
  "Invalid cap": "Cap must be between 1 and 10,000 basis points.",
  "Amount too low": "Bond amount is below the minimum.",
  "Not valid donor": "Only registered donors can request bonds.",
  "KYC not verified": "KYC must be approved before requesting a bond.",
  "Invalid beneficiary": "The selected address is not a registered beneficiary.",
  "Exceeds SEITD limit": "This bond exceeds your remaining donation capacity.",
  "Invalid bond ID": "Unknown bond.",
  "Not bond donor": "Only the donor of this bond can do this.",
  "Already transferred": "The bond has already been transferred.",
  "Not beneficiary": "Only the bond's beneficiary can redeem it.",
  "Already refunded": "The bond was already cancelled or reclaimed.",
  "Not transferred": "The donor has not transferred this bond yet.",
  "Already redeemed": "The bond has already been redeemed.",
  "Bond expired": "The 15-day validity period has passed.",
  "Bond not expired": "The bond can only be reclaimed after its 15-day validity period.",
  "Reentrant call": "Reentrant call blocked.",
  "Transfer failed": "The ETH transfer failed.",
};

function decodeRevertData(data) {
  if (typeof data !== "string" || !data.startsWith("0x") || data.length < 10) return null;
  try {
    const selector = dataSlice(data, 0, 4);
    if (selector === ERROR_STRING_SELECTOR) {
      return AbiCoder.defaultAbiCoder().decode(["string"], dataSlice(data, 4))[0];
    }
    if (selector === PANIC_SELECTOR) {
      const code = AbiCoder.defaultAbiCoder().decode(["uint256"], dataSlice(data, 4))[0];
      return `Panic(0x${code.toString(16)})`;
    }
  } catch {
    /* not decodable */
  }
  return null;
}

/** Depth-first search for revert data / messages inside nested wallet + ethers error objects. */
function findReason(err, seen = new Set()) {
  if (!err || typeof err !== "object" || seen.has(err)) return null;
  seen.add(err);
  if (typeof err.reason === "string" && err.reason) return err.reason;
  const fromData = decodeRevertData(err.data) || decodeRevertData(err.data?.data);
  if (fromData) return fromData;
  for (const key of ["error", "info", "data", "cause", "payload"]) {
    const nested = findReason(err[key], seen);
    if (nested) return nested;
  }
  const msg = typeof err.message === "string" ? err.message : "";
  const m =
    msg.match(/reverted with reason string '([^']+)'/) ||
    msg.match(/execution reverted:? "?([^"\n]+)"?/);
  return m ? m[1].trim() : null;
}

/**
 * Turn any wallet / ethers error into { reason, message }:
 * reason = raw contract revert string (if any), message = readable text for the toast.
 */
export function describeError(err) {
  if (err?.code === "ACTION_REJECTED" || err?.code === 4001 || err?.info?.error?.code === 4001) {
    return { reason: null, message: "Transaction rejected in the wallet." };
  }
  const reason = findReason(err);
  if (reason) {
    return { reason, message: FRIENDLY[reason] ? `${FRIENDLY[reason]} (${reason})` : reason };
  }
  return { reason: null, message: err?.shortMessage || err?.message || String(err) };
}

const TRACE_OPTS = { disableStorage: true, disableMemory: true, disableStack: true };

/**
 * Local-chain fallback for revert reasons. The Hardhat 3.0.x node (`npx hardhat node`) logs the revert
 * reason but answers eth_estimateGas / eth_call with a bare "Internal error" without revert data
 * (fixed in later Hardhat 3 releases). The reason is recovered by replaying the failed request with
 * debug_traceCall (or debug_traceTransaction for a mined, reverted tx) and decoding `returnValue`.
 * Only used against the local node; returns null when nothing can be recovered.
 *
 * @param {any} err the ethers / wallet error
 * @param {import("ethers").JsonRpcProvider} provider read provider on the local node
 * @param {{to?: string, from?: string, data?: string, value?: bigint}|null} request the exact failed request
 *        (rebuilt by the caller); falls back to the request found in the error, which may lack `value`
 */
export async function recoverRevertReason(err, provider, request = null) {
  try {
    const minedHash = err?.receipt?.hash
    let trace
    if (minedHash) {
      trace = await provider.send("debug_traceTransaction", [minedHash, TRACE_OPTS])
    } else {
      const req = request?.to ? request : err?.info?.payload?.params?.[0] ?? err?.transaction
      if (!req?.to) return null
      const { to, from, data, value } = req
      const call = { to, from, data }
      if (value !== undefined && value !== null) call.value = typeof value === "bigint" ? `0x${value.toString(16)}` : value
      trace = await provider.send("debug_traceCall", [call, "latest", TRACE_OPTS])
    }
    if (!trace?.failed) return null
    const ret = trace.returnValue?.startsWith("0x") ? trace.returnValue : `0x${trace.returnValue ?? ""}`
    return decodeRevertData(ret)
  } catch {
    return null
  }
}

/** describeError() for an already-known raw reason (used after recovery). */
export function describeReason(reason) {
  return { reason, message: FRIENDLY[reason] ? `${FRIENDLY[reason]} (${reason})` : reason }
}
