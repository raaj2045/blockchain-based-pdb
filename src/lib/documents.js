import { keccak256 } from "ethers";
import { CID } from "multiformats/cid";
import * as raw from "multiformats/codecs/raw";
import { sha256 } from "multiformats/hashes/sha2";

/**
 * Off-chain document fingerprint for KYC / SEITD submissions.
 * The document itself never leaves the user's machine: only its keccak256 hash and its
 * IPFS CIDv1 (raw codec, sha2-256, base32 "bafkrei...") are sent to the contract.
 * The CID is computed locally; nothing is uploaded to IPFS.
 *
 * @param {Uint8Array} bytes file contents
 * @returns {Promise<{documentHash: string, ipfsCid: string}>}
 */
export async function fingerprintBytes(bytes) {
  const documentHash = keccak256(bytes);
  const digest = await sha256.digest(bytes);
  const ipfsCid = CID.create(1, raw.code, digest).toString();
  return { documentHash, ipfsCid };
}

/** @param {File} file */
export async function fingerprintFile(file) {
  return fingerprintBytes(new Uint8Array(await file.arrayBuffer()));
}
