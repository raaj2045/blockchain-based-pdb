/**
 * Demo seed for the BDB DApp (local Hardhat node only).
 *
 *   npx hardhat node --chain-id 31337            # terminal 1
 *   npx hardhat run scripts/seed-demo.ts --network localhost
 *
 * Deploys the full stack with Ignition (writes ignition/deployments/chain-31337/deployed_addresses.json,
 * which the DApp reads) and puts it in an onboarded state:
 *
 *   #0  deployer: owner of every contract (assigns roles, sets the SEITD donation cap) -> /admin/owner
 *   #1  KYCAdmin role   (approves / rejects KYC)                                    -> /admin/kyc
 *   #2  SEITDAdmin role (approves / rejects SEITD income)                           -> /admin/seitd
 *   #3  IndividualDonor "Donor-2C91", KYC + SEITD approved (100 ETH income => 10 ETH capacity at 10%)
 *   #4  Beneficiary "Party A"
 *   #5  Beneficiary "Party B"
 *
 * KYC/SEITD approve and reject are gated on these UserRegistry roles (onlyKYCAdmin / onlySEITDAdmin), so the
 * admins are set up with assignPrivilegedRole only; contract ownership stays with #0.
 * Run it against a FRESH node: it wipes the previous chain-31337 Ignition journal before deploying.
 */
import hre from "hardhat";
import { rmSync } from "node:fs";
import path from "node:path";
import BDBModule from "../ignition/modules/BDB.js";
import { fingerprintBytes } from "../src/lib/documents.js";

const DEMO_CHAIN_ID = 31337n;

async function main() {
  const { ethers, ignition } = await hre.network.connect();
  const { chainId } = await ethers.provider.getNetwork();
  if (chainId !== DEMO_CHAIN_ID) {
    throw new Error(`seed-demo only runs on the local demo chain (31337), got ${chainId}`);
  }

  // A previous journal belongs to a previous (restarted) node; start clean.
  rmSync(path.resolve("ignition/deployments/chain-31337"), { recursive: true, force: true });

  const { userRegistry, kycVerifier, seitd, issuer, bondManagement } = await ignition.deploy(BDBModule);

  const [deployer, kycAdmin, seitdAdmin, donor, partyA, partyB] = await ethers.getSigners();
  const wait = async (txPromise: Promise<any>) => (await txPromise).wait();

  // Admin roles (UserRegistry): the contracts check these roles for approve / reject
  await wait(userRegistry.connect(deployer).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin"));
  await wait(userRegistry.connect(deployer).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin"));

  // Public users
  await wait(userRegistry.connect(donor).registerUser("IndividualDonor", "Donor-2C91"));
  await wait(userRegistry.connect(partyA).registerUser("Beneficiary", "Party A"));
  await wait(userRegistry.connect(partyB).registerUser("Beneficiary", "Party B"));

  // Donor onboarding with locally fingerprinted dummy documents (nothing uploaded)
  const kycDoc = await fingerprintBytes(ethers.toUtf8Bytes("demo donor KYC document"));
  const seitdDoc = await fingerprintBytes(ethers.toUtf8Bytes("demo donor income statement"));
  await wait(kycVerifier.connect(donor).requestKYC(kycDoc.documentHash, kycDoc.ipfsCid));
  await wait(kycVerifier.connect(kycAdmin).approveKYC(donor.address));
  await wait(seitd.connect(donor).requestApproval(seitdDoc.documentHash, seitdDoc.ipfsCid, ethers.parseEther("100")));
  await wait(seitd.connect(seitdAdmin).approveApproval(donor.address));

  const capacity = await bondManagement.getRemainingDonationCapacity(donor.address);
  console.log("BDB demo seeded on chain 31337");
  console.table({
    UserRegistry: await userRegistry.getAddress(),
    KYCVerifier: await kycVerifier.getAddress(),
    SEITD: await seitd.getAddress(),
    Issuer: await issuer.getAddress(),
    BondManagement: await bondManagement.getAddress(),
  });
  console.table({
    "#0 owner": deployer.address,
    "#1 KYCAdmin": kycAdmin.address,
    "#2 SEITDAdmin": seitdAdmin.address,
    "#3 donor": donor.address,
    "#4 Party A": partyA.address,
    "#5 Party B": partyB.address,
  });
  console.log(`Donor remaining capacity: ${ethers.formatEther(capacity)} ETH`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
