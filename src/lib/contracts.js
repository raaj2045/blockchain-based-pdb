import { Contract, JsonRpcProvider } from "ethers";

// Addresses come from the Hardhat Ignition deployment (written by `scripts/seed-demo.ts` or
// `npx hardhat ignition deploy ignition/modules/BDB.js --network localhost`). Nothing is hard-coded.
import deployedAddresses from "../../ignition/deployments/chain-31337/deployed_addresses.json";

import UserRegistryArtifact from "@/artifacts/contracts/UserRegistry.sol/UserRegistryContract.json";
import KYCVerifierArtifact from "@/artifacts/contracts/KYCVerifier.sol/KYCVerifierContract.json";
import SEITDArtifact from "@/artifacts/contracts/SEITD.sol/SEITDContract.json";
import IssuerArtifact from "@/artifacts/contracts/Issuer.sol/IssuerContract.json";
import BondManagementArtifact from "@/artifacts/contracts/BondManagement.sol/BondManagementContract.json";

/** Hardhat localhost (`npx hardhat node --chain-id 31337`) */
export const LOCAL_CHAIN_ID = 31337;
export const LOCAL_CHAIN_HEX = "0x7a69";
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "http://127.0.0.1:8545";

const MODULE = "BDBModule";

function addressOf(contractName) {
  const address = deployedAddresses[`${MODULE}#${contractName}`];
  if (!address) {
    throw new Error(`No deployed address for ${contractName}; deploy with scripts/seed-demo.ts`);
  }
  return address;
}

export const CONTRACTS = {
  userRegistry: { address: addressOf("UserRegistryContract"), abi: UserRegistryArtifact.abi },
  kycVerifier: { address: addressOf("KYCVerifierContract"), abi: KYCVerifierArtifact.abi },
  seitd: { address: addressOf("SEITDContract"), abi: SEITDArtifact.abi },
  issuer: { address: addressOf("IssuerContract"), abi: IssuerArtifact.abi },
  bondManagement: { address: addressOf("BondManagementContract"), abi: BondManagementArtifact.abi },
};

/** Contract instances bound to a runner (provider for reads, signer for writes). */
export function getContracts(runner) {
  return Object.fromEntries(
    Object.entries(CONTRACTS).map(([key, { address, abi }]) => [key, new Contract(address, abi, runner)])
  );
}

let readProvider = null;
/**
 * Read-only provider pointed straight at the local node. Used for all reads and event
 * subscriptions, so the read-only /audit page works without a wallet.
 */
export function getReadProvider() {
  if (!readProvider) {
    readProvider = new JsonRpcProvider(RPC_URL, LOCAL_CHAIN_ID, { staticNetwork: true });
    readProvider.pollingInterval = 1000;
  }
  return readProvider;
}

let readContracts = null;
export function getReadContracts() {
  if (!readContracts) readContracts = getContracts(getReadProvider());
  return readContracts;
}

/** Every contract's interface, for decoding revert data from any of them. */
export const ALL_ABIS = Object.values(CONTRACTS).map((c) => c.abi);
