import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Deploys the full Political Donation Bond stack and links Issuer -> BondManagement.
 * The DApp reads the resulting addresses from ignition/deployments/chain-<id>/deployed_addresses.json
 * (keys "BDBModule#<ContractName>"), so no address is hard-coded anywhere.
 */
export default buildModule("BDBModule", (m) => {
  const userRegistry = m.contract("UserRegistryContract");
  // KYC / SEITD approvals are gated on the UserRegistry KYCAdmin / SEITDAdmin roles
  const kycVerifier = m.contract("KYCVerifierContract", [userRegistry]);
  const seitd = m.contract("SEITDContract", [userRegistry]);
  const issuer = m.contract("IssuerContract", [userRegistry, kycVerifier, seitd]);
  const bondManagement = m.contract("BondManagementContract", [userRegistry, kycVerifier, seitd, issuer]);

  m.call(issuer, "setBondManagementContract", [bondManagement]);

  return { userRegistry, kycVerifier, seitd, issuer, bondManagement };
});
