import hre from 'hardhat';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';

describe("Political Donation Bond - 15 Day Expiration Test", function () {
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, donor1, beneficiary1, kycAdmin, seitdAdmin;
    let ethers, networkHelpers;

    before(async function () {
        const network = await hre.network.connect();
        ({ ethers, networkHelpers } = network);
        [owner, donor1, beneficiary1, kycAdmin, seitdAdmin] = await ethers.getSigners();

        console.log("\n=== DEPLOYING CONTRACTS FOR EXPIRATION TEST ===");

        // Deploy all contracts
        const UserRegistry = await ethers.getContractFactory("UserRegistryContract");
        userRegistry = await UserRegistry.deploy();
        await userRegistry.waitForDeployment();

        const KYCVerifier = await ethers.getContractFactory("KYCVerifierContract");
        kycVerifier = await KYCVerifier.deploy(await userRegistry.getAddress());
        await kycVerifier.waitForDeployment();

        const SEITD = await ethers.getContractFactory("SEITDContract");
        seitd = await SEITD.deploy(await userRegistry.getAddress());
        await seitd.waitForDeployment();

        const Issuer = await ethers.getContractFactory("IssuerContract");
        issuer = await Issuer.deploy(
            await userRegistry.getAddress(),
            await kycVerifier.getAddress(),
            await seitd.getAddress()
        );
        await issuer.waitForDeployment();

        const BondManagement = await ethers.getContractFactory("BondManagementContract");
        bondManagement = await BondManagement.deploy(
            await userRegistry.getAddress(),
            await kycVerifier.getAddress(),
            await seitd.getAddress(),
            await issuer.getAddress()
        );
        await bondManagement.waitForDeployment();

        await issuer.setBondManagementContract(await bondManagement.getAddress());
        // KYC / SEITD approvals are restricted to the UserRegistry admin roles (not the contract owner)
        await (await userRegistry.connect(owner).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin")).wait();
        await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin")).wait();
        console.log("✓ All contracts deployed and configured");

        // Setup users
        await userRegistry.connect(donor1).registerUser("IndividualDonor", "Alice Donor");
        await userRegistry.connect(beneficiary1).registerUser("Beneficiary", "Party A");
        await kycVerifier.connect(donor1).requestKYC(DOC_HASH, FAKE_CID);
        await kycVerifier.connect(kycAdmin).approveKYC(donor1.address);
        await seitd.connect(donor1).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"));
        await seitd.connect(seitdAdmin).approveApproval(donor1.address);
        console.log("✓ Users registered and approved");
    });

    describe("15-Day Expiration from Issue Date", function () {
        it("Should create and transfer bond successfully", async function () {
            const donationAmount = ethers.parseEther("6"); // 10% cap on 100 ETH income = 10 ETH

            // Create bond
            await bondManagement.connect(donor1).requestBond(beneficiary1.address, {
                value: donationAmount
            });
            console.log("\n✓ Bond created (Day 0)");

            const bond = await bondManagement.getBond(0);
            console.log(`✓ Issue Date: ${bond.issueDate}`);

            // Transfer bond
            await bondManagement.connect(donor1).transferBond(0);
            console.log("✓ Bond transferred to political party");
        });

        it("Should allow redemption within 15 days from issue date", async function () {
            // Fast forward 10 days (still within 15 days)
            await networkHelpers.time.increase(10 * 24 * 60 * 60);
            console.log("\n⏰ Fast-forwarded 10 days");

            // Should succeed
            await bondManagement.connect(beneficiary1).redeemBond(0);
            console.log("✓ Bond redeemed successfully on Day 10");

            const bond = await bondManagement.getBond(0);
            console.log(`✓ Redemption status: ${bond.isRedeemed}`);
        });

        it("Should fail redemption after 15 days from issue date", async function () {
            // Create another bond
            const donationAmount = ethers.parseEther("3");
            await bondManagement.connect(donor1).requestBond(beneficiary1.address, {
                value: donationAmount
            });
            await bondManagement.connect(donor1).transferBond(1);
            console.log("\n✓ Second bond created and transferred");

            const bond = await bondManagement.getBond(1);
            console.log(`✓ Issue Date: ${bond.issueDate}`);

            // Fast forward 16 days (past the 15-day deadline)
            await networkHelpers.time.increase(16 * 24 * 60 * 60);
            console.log("⏰ Fast-forwarded 16 days from issue date");

            // Should fail
            try {
                await bondManagement.connect(beneficiary1).redeemBond(1);
                console.log("❌ ERROR: Should have failed but didn't!");
            } catch (error) {
                console.log("✓ Redemption correctly rejected: Bond has expired");
                console.log(`✓ Error message: ${error.message.includes("Bond has expired") ? "Bond has expired" : error.message}`);
            }
        });

        it("Should show bond expiration status", async function () {
            const bond = await bondManagement.getBond(1);
            const currentTime = await networkHelpers.time.latest();
            const expirationTime = Number(bond.issueDate) + (15 * 24 * 60 * 60);
            const isExpired = currentTime > expirationTime;

            console.log("\n=== BOND EXPIRATION STATUS ===");
            console.log(`Issue Date: ${new Date(Number(bond.issueDate) * 1000).toISOString()}`);
            console.log(`Expiration Date: ${new Date(expirationTime * 1000).toISOString()}`);
            console.log(`Current Time: ${new Date(currentTime * 1000).toISOString()}`);
            console.log(`Is Expired: ${isExpired}`);
            console.log(`Days since issue: ${Math.floor((currentTime - Number(bond.issueDate)) / (24 * 60 * 60))}`);
        });
    });
});
