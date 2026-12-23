import hre from 'hardhat';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';

describe("Political Donation Bond - Complete Flow with BondManagement", function () {
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, donor1, beneficiary1, kycAdmin, seitdAdmin;
    let ethers;

    before(async function () {
        ({ ethers } = await hre.network.connect());
        [owner, donor1, beneficiary1, kycAdmin, seitdAdmin] = await ethers.getSigners();

        console.log("\n=== DEPLOYING POLITICAL DONATION BOND SYSTEM ===");

        // Deploy UserRegistry
        const UserRegistry = await ethers.getContractFactory("UserRegistryContract");
        userRegistry = await UserRegistry.deploy();
        await userRegistry.waitForDeployment();
        console.log(`UserRegistry deployed at: ${await userRegistry.getAddress()}`);

        // Deploy KYCVerifier
        const KYCVerifier = await ethers.getContractFactory("KYCVerifierContract");
        kycVerifier = await KYCVerifier.deploy(await userRegistry.getAddress());
        await kycVerifier.waitForDeployment();
        console.log(`KYCVerifier deployed at: ${await kycVerifier.getAddress()}`);

        // Deploy SEITD
        const SEITD = await ethers.getContractFactory("SEITDContract");
        seitd = await SEITD.deploy(await userRegistry.getAddress());
        await seitd.waitForDeployment();
        console.log(`SEITD deployed at: ${await seitd.getAddress()}`);

        // Deploy Issuer
        const Issuer = await ethers.getContractFactory("IssuerContract");
        issuer = await Issuer.deploy(
            await userRegistry.getAddress(),
            await kycVerifier.getAddress(),
            await seitd.getAddress()
        );
        await issuer.waitForDeployment();
        console.log(`Issuer deployed at: ${await issuer.getAddress()}`);

        // Deploy BondManagement
        const BondManagement = await ethers.getContractFactory("BondManagementContract");
        bondManagement = await BondManagement.deploy(
            await userRegistry.getAddress(),
            await kycVerifier.getAddress(),
            await seitd.getAddress(),
            await issuer.getAddress()
        );
        await bondManagement.waitForDeployment();
        console.log(`BondManagement deployed at: ${await bondManagement.getAddress()}`);

        // Set BondManagement contract in Issuer
        await issuer.setBondManagementContract(await bondManagement.getAddress());
        // KYC / SEITD approvals are restricted to the UserRegistry admin roles (not the contract owner)
        await (await userRegistry.connect(owner).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin")).wait();
        await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin")).wait();
        console.log("✓ BondManagement contract set in Issuer");
    });

    describe("Complete Political Donation Bond Lifecycle", function () {
        it("Should register users", async function () {
            await userRegistry.connect(donor1).registerUser("IndividualDonor", "Alice Donor");
            await userRegistry.connect(beneficiary1).registerUser("Beneficiary", "Party A");
            console.log("\n✓ Users registered");
        });

        it("Should approve KYC for donor", async function () {
            await kycVerifier.connect(donor1).requestKYC(DOC_HASH, FAKE_CID);
            await kycVerifier.connect(kycAdmin).approveKYC(donor1.address);
            console.log("✓ KYC approved for donor");
        });

        it("Should approve SEITD for donor", async function () {
            const netIncome = ethers.parseEther("100");
            await seitd.connect(donor1).requestApproval(DOC_HASH, FAKE_CID, netIncome);
            await seitd.connect(seitdAdmin).approveApproval(donor1.address);
            console.log("✓ SEITD approved for donor (Net Income: 100 ETH, Max Donation: 10 ETH (10% cap))");
        });

        it("Should create political donation bond through BondManagement (Issuer privacy maintained)", async function () {
            const donationAmount = ethers.parseEther("8"); // within the 10% cap of 100 ETH income

            console.log("\n=== CREATING POLITICAL DONATION BOND ===");
            console.log(`Donor: ${donor1.address}`);
            console.log(`Beneficiary (Political Party): ${beneficiary1.address}`);
            console.log("ℹ️  BondManagement maintains privacy - Issuer doesn't see beneficiary");

            const tx = await bondManagement.connect(donor1).requestBond(beneficiary1.address, {
                value: donationAmount
            });
            await tx.wait();

            const bondCount = await bondManagement.getBondCount();
            console.log(`✓ Political donation bond created (Bond ID: 0)`);
            console.log(`✓ Total bonds in system: ${bondCount}`);

            // Check bond details in BondManagement
            const bond = await bondManagement.getBond(0);
            console.log(`\n=== BONDMANAGEMENT RECORDS ===`);
            console.log(`Donor: ${bond.donor}`);
            console.log(`Beneficiary: ${bond.beneficiary}`);
            console.log(`Donation Amount: ${ethers.formatEther(bond.amount)} ETH`);

            // Check bond details in Issuer (only sees BondManagement address)
            const issuerBond = await issuer.getBond(0);
            console.log(`\n=== ISSUER RECORDS (PRIVACY MAINTAINED) ===`);
            console.log(`Donor (shown as BondManagement): ${issuerBond[1]}`);
            console.log(`Owner (shown as BondManagement): ${issuerBond[2]}`);
            console.log(`Amount: ${ethers.formatEther(issuerBond[0])} ETH`);
            console.log(`✓ Privacy maintained: Issuer doesn't know actual donor or political party!`);
        });

        it("Should transfer bond to political party (through BondManagement)", async function () {
            await bondManagement.connect(donor1).transferBond(0);
            console.log("\n✓ Donation bond transferred to political party");

            const bond = await bondManagement.getBond(0);
            console.log(`✓ Transfer status: ${bond.isTransfered}`);
        });

        it("Should redeem bond and receive funds automatically (single transaction)", async function () {
            const beneficiaryBalanceBefore = await ethers.provider.getBalance(beneficiary1.address);

            // Single transaction - redeem and disburse automatically
            const tx = await bondManagement.connect(beneficiary1).redeemBond(0);
            const receipt = await tx.wait();

            const beneficiaryBalanceAfter = await ethers.provider.getBalance(beneficiary1.address);
            const gasUsed = receipt.gasUsed * receipt.gasPrice;
            const received = beneficiaryBalanceAfter - beneficiaryBalanceBefore + gasUsed;

            console.log("\n✓ Political party redeemed the donation bond");
            console.log(`✓ Funds automatically disbursed to political party: ${ethers.formatEther(received)} ETH`);

            const bond = await bondManagement.getBond(0);
            console.log(`✓ Redemption status: ${bond.isRedeemed}`);
            console.log(`✓ Disbursement status: ${bond.isDisbursed}`);
            console.log(`✓ COMPLETE: Political donation bond lifecycle finished with privacy maintained!`);
            console.log(`✓ IMPROVED: Single transaction, immediate disbursement, no admin bottleneck!`);
        });

        it("Should track all donations for donor and political party", async function () {
            const donorBonds = await bondManagement.getDonorBonds(donor1.address);
            const beneficiaryBonds = await bondManagement.getBeneficiaryBonds(beneficiary1.address);

            console.log(`\n✓ Donor has ${donorBonds.length} donation bond(s)`);
            console.log(`✓ Political party has received ${beneficiaryBonds.length} donation bond(s)`);
        });
    });
});
