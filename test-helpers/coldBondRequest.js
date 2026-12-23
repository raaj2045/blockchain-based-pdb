import { DOC_HASH, FAKE_CID } from './documents.js';

/**
 * Canonical gas scenario shared by GasConsumption.js and the latency tests:
 * a donor's FIRST bond request on a freshly deployed system, with all storage cold
 * (empty bonds arrays, zero totalDonations / totalAmount, no beneficiary history).
 *
 * Why: gas for requestBond depends heavily on prior storage state (zero -> non-zero SSTOREs cost
 * 22,100 vs 5,000 when the slot is already non-zero; and bond id 0 / issuerBondId 0 are zero-valued
 * writes that cost almost nothing). Measuring different states in different tests produced different
 * numbers for the same operation, so every report now uses this one fixed scenario.
 * NOTE: this is the very first bond on a deployment, so it is NOT the steady-state cost; a later
 *       donor's first request on a populated system is ~10% higher (see the latency test log).
 *
 * Returns the gasUsed (bigint) of that single requestBond transaction.
 */
export const COLD_SCENARIO_INCOME_ETH = "100";   // 10% cap => 10 ETH capacity
export const COLD_SCENARIO_BOND_ETH = "10";      // within the cap

export async function measureColdFirstBondRequestGas(ethers) {
    // signer indices match GasConsumption.js (donor1 = 1, beneficiary = 3): the beneficiary address is
    // calldata, and zero vs non-zero address bytes change gas, so the same addresses must be used.
    const [owner, donor, , beneficiary, kycAdmin, seitdAdmin] = await ethers.getSigners();

    const deploy = async (name, ...args) => {
        const c = await (await ethers.getContractFactory(name)).deploy(...args);
        await c.waitForDeployment();
        return c;
    };
    const userRegistry = await deploy("UserRegistryContract");
    const kycVerifier = await deploy("KYCVerifierContract", await userRegistry.getAddress());
    const seitd = await deploy("SEITDContract", await userRegistry.getAddress());
    const issuer = await deploy("IssuerContract",
        await userRegistry.getAddress(), await kycVerifier.getAddress(), await seitd.getAddress());
    const bondManagement = await deploy("BondManagementContract",
        await userRegistry.getAddress(), await kycVerifier.getAddress(),
        await seitd.getAddress(), await issuer.getAddress());
    await issuer.setBondManagementContract(await bondManagement.getAddress());
    // KYC / SEITD approvals are restricted to the UserRegistry admin roles (not the contract owner)
    await (await userRegistry.connect(owner).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin")).wait();
    await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin")).wait();

    await userRegistry.connect(donor).registerUser("IndividualDonor", "Cold Donor");
    await userRegistry.connect(beneficiary).registerUser("Beneficiary", "Cold Party");
    await kycVerifier.connect(donor).requestKYC(DOC_HASH, FAKE_CID);
    await kycVerifier.connect(kycAdmin).approveKYC(donor.address);
    await seitd.connect(donor).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther(COLD_SCENARIO_INCOME_ETH));
    await seitd.connect(seitdAdmin).approveApproval(donor.address);

    const tx = await bondManagement.connect(donor).requestBond(beneficiary.address, {
        value: ethers.parseEther(COLD_SCENARIO_BOND_ETH)
    });
    return (await tx.wait()).gasUsed;
}
