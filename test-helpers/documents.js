import { keccak256, toUtf8Bytes } from 'ethers';

// KYC / SEITD documents live off-chain (IPFS); contracts store only a hash and a CID.
// Tests use dummy values - no real IPFS upload is performed.
export const DOC_HASH = keccak256(toUtf8Bytes("doc"));
export const DOC_HASH_2 = keccak256(toUtf8Bytes("doc-updated"));
export const FAKE_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
export const FAKE_CID_2 = "bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
