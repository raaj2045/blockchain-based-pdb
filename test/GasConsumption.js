import fs from 'fs';
import hre from 'hardhat';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';
import { measureColdFirstBondRequestGas } from '../test-helpers/coldBondRequest.js';

describe("Gas Consumption Analysis - Security-Hardened Political Donation Bond System", function () {
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, donor1, donor2, beneficiary, admin, seitdAdmin;
    let ethers, networkHelpers;
    let gasReport = {};

    before(async function () {
        ({ ethers, networkHelpers } = await hre.network.connect());
        [owner, donor1, donor2, beneficiary, admin, seitdAdmin] = await ethers.getSigners();

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║   GAS CONSUMPTION ANALYSIS - SECURITY-HARDENED VERSION         ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        // Deploy contracts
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

        console.log("=== CONTRACT DEPLOYMENT ===");
        console.log(`UserRegistry:    ${await userRegistry.getAddress()}`);
        console.log(`KYCVerifier:     ${await kycVerifier.getAddress()}`);
        console.log(`SEITD:           ${await seitd.getAddress()}`);
        console.log(`Issuer:          ${await issuer.getAddress()}`);
        console.log(`BondManagement:  ${await bondManagement.getAddress()}`);
    });

    describe("1. User Registration (with Role Validation)", function () {
        it("Register Individual Donor", async function () {
            const tx = await userRegistry.connect(donor1).registerUser("IndividualDonor", "Alice Donor");
            const receipt = await tx.wait();
            gasReport.registerIndividualDonor = receipt.gasUsed;
            console.log(`\n✓ Register Individual Donor:    ${receipt.gasUsed.toString()} gas`);
        });

        it("Register Corporate Donor", async function () {
            const tx = await userRegistry.connect(donor2).registerUser("CorporateDonor", "Corp Donor Inc");
            const receipt = await tx.wait();
            gasReport.registerCorporateDonor = receipt.gasUsed;
            console.log(`✓ Register Corporate Donor:     ${receipt.gasUsed.toString()} gas`);
        });

        it("Register Beneficiary (Political Party)", async function () {
            const tx = await userRegistry.connect(beneficiary).registerUser("Beneficiary", "Political Party A");
            const receipt = await tx.wait();
            gasReport.registerBeneficiary = receipt.gasUsed;
            console.log(`✓ Register Beneficiary:         ${receipt.gasUsed.toString()} gas`);
        });

        it("Assign Privileged Role (Admin Only)", async function () {
            const tx = await userRegistry.connect(owner).assignPrivilegedRole(admin.address, "KYCAdmin", "KYC Administrator");
            const receipt = await tx.wait();
            gasReport.assignPrivilegedRole = receipt.gasUsed;
            console.log(`✓ Assign Privileged Role:       ${receipt.gasUsed.toString()} gas`);
        });
    });

    describe("2. KYC Verification (with Input Validation)", function () {
        it("Request KYC", async function () {
            const tx = await kycVerifier.connect(donor1).requestKYC(DOC_HASH, FAKE_CID);
            const receipt = await tx.wait();
            gasReport.requestKYC = receipt.gasUsed;
            console.log(`\n✓ Request KYC:                  ${receipt.gasUsed.toString()} gas`);
        });

        it("Approve KYC", async function () {
            const tx = await kycVerifier.connect(admin).approveKYC(donor1.address);
            const receipt = await tx.wait();
            gasReport.approveKYC = receipt.gasUsed;
            console.log(`✓ Approve KYC:                  ${receipt.gasUsed.toString()} gas`);
        });

        it("Request KYC for donor2", async function () {
            await kycVerifier.connect(donor2).requestKYC(DOC_HASH, FAKE_CID);
        });

        it("Reject KYC", async function () {
            const tx = await kycVerifier.connect(admin).rejectKYC(donor2.address);
            const receipt = await tx.wait();
            gasReport.rejectKYC = receipt.gasUsed;
            console.log(`✓ Reject KYC:                   ${receipt.gasUsed.toString()} gas`);
        });

        it("Update KYC Details and Re-request", async function () {
            const tx = await kycVerifier.connect(donor2).updateKYCDetails(DOC_HASH_2, FAKE_CID_2);
            const receipt = await tx.wait();
            gasReport.updateKYCDetails = receipt.gasUsed;
            console.log(`✓ Update KYC Details:           ${receipt.gasUsed.toString()} gas`);

            await kycVerifier.connect(admin).approveKYC(donor2.address);
        });
    });

    describe("3. SEITD Approval (with Income Validation)", function () {
        // Setup, not measured: SEITD approvals require the SEITDAdmin role (admin already holds KYCAdmin,
        // assigned in the measured "Assign Privileged Role" row; a user has one role)
        it("Assign SEITDAdmin role (setup)", async function () {
            await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Administrator")).wait();
        });

        it("Request SEITD Approval", async function () {
            const netIncome = ethers.parseEther("100"); // 100 ETH
            const tx = await seitd.connect(donor1).requestApproval(DOC_HASH, FAKE_CID, netIncome);
            const receipt = await tx.wait();
            gasReport.requestSEITDApproval = receipt.gasUsed;
            console.log(`\n✓ Request SEITD Approval:       ${receipt.gasUsed.toString()} gas`);
        });

        it("Approve SEITD", async function () {
            const tx = await seitd.connect(seitdAdmin).approveApproval(donor1.address);
            const receipt = await tx.wait();
            gasReport.approveSEITD = receipt.gasUsed;
            console.log(`✓ Approve SEITD:                ${receipt.gasUsed.toString()} gas`);
        });

        it("Set Donation Cap (owner)", async function () {
            const tx = await seitd.connect(owner).setDonationCap(2000); // 10% -> 20%
            const receipt = await tx.wait();
            gasReport.setDonationCap = receipt.gasUsed;
            console.log(`✓ Set Donation Cap:             ${receipt.gasUsed.toString()} gas`);
            await seitd.connect(owner).setDonationCap(1000); // restore default 10%
        });

        it("Request and Approve SEITD for donor2", async function () {
            const netIncome = ethers.parseEther("200");
            await seitd.connect(donor2).requestApproval(DOC_HASH, FAKE_CID, netIncome);
            await seitd.connect(seitdAdmin).approveApproval(donor2.address);
        });
    });

    describe("4. Bond Lifecycle via BondManagement (with Reentrancy Protection)", function () {
        // GAS MEASUREMENT POLICY (shared with the latency tests via test-helpers/coldBondRequest.js):
        // "Request Bond" is always a donor's FIRST bond request with ALL storage cold (fresh
        // deployment: empty bonds arrays, zero totalDonations/totalAmount). Using one scenario
        // everywhere keeps GasConsumption.js and the latency reports consistent. It is NOT the
        // steady-state cost: later requests on a populated system differ (see helper doc comment).
        let bondId1, bondId2, bondId3;

        it("Request Bond (donor's first request, cold storage)", async function () {
            const coldGas = await measureColdFirstBondRequestGas(ethers);

            // Same scenario measured in this suite: donor1's first request, first bond on these contracts
            const tx = await bondManagement.connect(donor1).requestBond(beneficiary.address, {
                value: ethers.parseEther("5") // 10% cap of 100 ETH income = 10 ETH
            });
            const receipt = await tx.wait();
            bondId1 = 0;

            if (receipt.gasUsed !== coldGas) {
                throw new Error(`Cold-scenario mismatch: in-suite ${receipt.gasUsed} vs helper ${coldGas}`);
            }
            gasReport.requestBond = receipt.gasUsed;
            console.log(`\n✓ Request Bond (first, cold):   ${receipt.gasUsed.toString()} gas (matches latency-test scenario)`);
        });

        it("Transfer Bond", async function () {
            const tx = await bondManagement.connect(donor1).transferBond(bondId1);
            const receipt = await tx.wait();
            gasReport.transferBond = receipt.gasUsed;
            console.log(`✓ Transfer Bond:                ${receipt.gasUsed.toString()} gas`);
        });

        it("Redeem Bond (includes automatic disbursement)", async function () {
            const tx = await bondManagement.connect(beneficiary).redeemBond(bondId1);
            const receipt = await tx.wait();
            gasReport.redeemBond = receipt.gasUsed;
            console.log(`✓ Redeem Bond (with auto disburse): ${receipt.gasUsed.toString()} gas`);
        });

        it("Cancel Bond (before transfer)", async function () {
            await bondManagement.connect(donor1).requestBond(beneficiary.address, { value: ethers.parseEther("2") });
            bondId2 = 1;
            const tx = await bondManagement.connect(donor1).cancelBond(bondId2);
            const receipt = await tx.wait();
            gasReport.cancelBond = receipt.gasUsed;
            console.log(`✓ Cancel Bond:                  ${receipt.gasUsed.toString()} gas`);
        });

        it("Reclaim Expired Bond (after 15 days)", async function () {
            await bondManagement.connect(donor1).requestBond(beneficiary.address, { value: ethers.parseEther("2") });
            bondId3 = 2;
            await networkHelpers.time.increase(15 * 24 * 60 * 60 + 1);
            const tx = await bondManagement.connect(donor1).reclaimExpiredBond(bondId3);
            const receipt = await tx.wait();
            gasReport.reclaimExpiredBond = receipt.gasUsed;
            console.log(`✓ Reclaim Expired Bond:         ${receipt.gasUsed.toString()} gas`);
        });
    });

    describe("5. View Functions (Gas Efficiency)", function () {
        it("Get Bond Details", async function () {
            const tx = await bondManagement.getBond(0);
            console.log(`\n✓ Get Bond Details:             View function (no gas cost)`);
        });

        it("Get Donor Bonds", async function () {
            const bonds = await bondManagement.getDonorBonds(donor1.address);
            console.log(`✓ Get Donor Bonds:              View function (${bonds.length} bonds)`);
        });

        it("Get Remaining Donation Capacity", async function () {
            const remaining = await bondManagement.getRemainingDonationCapacity(donor1.address);
            console.log(`✓ Remaining Capacity:           ${ethers.formatEther(remaining)} ETH (View function)`);
        });

        it("Check KYC Status", async function () {
            const status = await kycVerifier.isKYCVerified(donor1.address);
            console.log(`✓ Check KYC Status:             ${status} (View function)`);
        });

        it("Check SEITD Eligibility", async function () {
            const eligible = await seitd.isUserEligible(donor1.address, ethers.parseEther("50"));
            console.log(`✓ Check SEITD Eligibility:      ${eligible} (View function)`);
        });
    });

    describe("6. Security Features Gas Cost", function () {
        it("Access Control: Try Invalid Role Registration", async function () {
            try {
                const tx = await userRegistry.connect(donor1).registerUser("KYCAdmin", "Hacker");
                await tx.wait();
            } catch (error) {
                console.log(`\n✓ Access Control Reverted:      Transaction prevented (Invalid role)`);
            }
        });

        it("SEITD Limit Enforcement", async function () {
            try {
                // Try to donate more than remaining capacity
                const tx = await bondManagement.connect(donor1).requestBond(beneficiary.address, {
                    value: ethers.parseEther("6") // 5 ETH already donated + 6 > 10 ETH cap (10% of 100 ETH)
                });
                await tx.wait();
            } catch (error) {
                console.log(`✓ SEITD Limit Enforced:         Transaction prevented (Exceeds limit)`);
            }
        });

        it("Minimum Bond Amount Enforcement", async function () {
            try {
                const tx = await bondManagement.connect(donor2).requestBond(beneficiary.address, {
                    value: ethers.parseEther("0.001") // Below minimum
                });
                await tx.wait();
            } catch (error) {
                console.log(`✓ Minimum Amount Enforced:      Transaction prevented (Below min)`);
            }
        });
    });

    after(async function () {
        // Configuration - editable for different network conditions
        const GAS_PRICE_GWEI = 0.374; // Average gas price: 0.374 gwei (1 gwei = 10^-9 ETH)
        const ETH_PRICE_USD = 3910.87; // Default: $3,910.87 (edit in CSV cell B2 to update all costs)

        const timestamp = new Date().toISOString();

        // Categorize operations
        const categorizedOps = {
            "User Registration": [
                { name: "Individual Donor Registration", key: "registerIndividualDonor" },
                { name: "Corporate Donor Registration", key: "registerCorporateDonor" },
                { name: "Beneficiary Registration", key: "registerBeneficiary" },
                { name: "Privileged Role Assignment", key: "assignPrivilegedRole" }
            ],
            "KYC Verification": [
                { name: "Request KYC", key: "requestKYC" },
                { name: "Approve KYC", key: "approveKYC" },
                { name: "Reject KYC", key: "rejectKYC" },
                { name: "Update KYC Details", key: "updateKYCDetails" }
            ],
            "SEITD Approval": [
                { name: "Request SEITD Approval", key: "requestSEITDApproval" },
                { name: "Approve SEITD Request", key: "approveSEITD" },
                { name: "Set Donation Cap", key: "setDonationCap" }
            ],
            "Bond Lifecycle": [
                { name: "Request Bond (first request; cold storage)", key: "requestBond" },
                { name: "Transfer Bond", key: "transferBond" },
                { name: "Redeem Bond (with automatic disbursement)", key: "redeemBond" },
                { name: "Cancel Bond (before transfer)", key: "cancelBond" },
                { name: "Reclaim Expired Bond", key: "reclaimExpiredBond" }
            ]
        };

        // Define complete flows
        const completeFlows = [
            {
                name: "Complete Onboarding",
                description: "Registration + KYC + SEITD",
                operations: ["registerIndividualDonor", "requestKYC", "approveKYC", "requestSEITDApproval", "approveSEITD"]
            },
            {
                name: "Complete Bond Cycle",
                description: "Request + Transfer + Redeem",
                operations: ["requestBond", "transferBond", "redeemBond"]
            },
            {
                name: "End-to-End Flow",
                description: "Onboarding + Complete Bond",
                operations: ["registerIndividualDonor", "requestKYC", "approveKYC", "requestSEITDApproval", "approveSEITD", "requestBond", "transferBond", "redeemBond"]
            }
        ];

        // Helper function to format numbers
        const formatNumber = (num) => num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
        const formatEth = (eth) => eth.toLocaleString('en-US', { minimumFractionDigits: 9, maximumFractionDigits: 9 });
        const formatUsd = (usd) => usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        // Calculate costs
        // Cost in ETH = (Gas Used × Gas Price in Gwei) / 1,000,000,000
        // Cost in USD = Cost in ETH × ETH Price in USD
        const calculateCosts = (gasUsed) => {
            const costInEth = (Number(gasUsed) * GAS_PRICE_GWEI) / 1e9;
            const costInUsd = costInEth * ETH_PRICE_USD;
            return { costInEth, costInUsd };
        };

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║          GAS CONSUMPTION REPORT - POLITICAL DONATION BOND      ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");
        console.log(`Generated: ${timestamp}\n`);

        console.log("═══════════════════════════════════════════════════════════════");
        console.log("CONFIGURATION (Edit ETH_PRICE_USD in CSV to update all costs)");
        console.log("═══════════════════════════════════════════════════════════════");
        console.log(`Gas Price:     ${GAS_PRICE_GWEI} gwei`);
        console.log(`ETH Price:     $${formatNumber(ETH_PRICE_USD)} USD`);
        console.log(`Formula:       Cost(ETH) = Gas × ${GAS_PRICE_GWEI} / 1,000,000,000\n`);

        // Console output - categorized operations
        console.log("═══════════════════════════════════════════════════════════════");
        console.log("DETAILED GAS CONSUMPTION BY CATEGORY");
        console.log("═══════════════════════════════════════════════════════════════\n");

        // CSV with configurable ETH_PRICE_USD
        let csvRows = [];
        csvRows.push("Gas Consumption Report - Political Donation Bond System");
        csvRows.push(`Generated: ${timestamp}`);
        csvRows.push("Scenario: bond request = donor's first request, all storage cold (same as latency reports)");
        csvRows.push("CONFIGURATION (Edit ETH_PRICE_USD to update all costs)");
        csvRows.push("Parameter,Value,Unit");
        csvRows.push(`Gas Price,${GAS_PRICE_GWEI},Gwei`);
        csvRows.push(`ETH_PRICE_USD,${ETH_PRICE_USD},USD`);
        csvRows.push("");
        csvRows.push("");

        // Start data at row 10 (after headers)
        let currentRow = 10;
        csvRows.push("Category,Operation,Gas Used,Cost (ETH),Cost (USD)");
        currentRow++;

        for (const [category, operations] of Object.entries(categorizedOps)) {
            console.log(`\n${category}:`);
            console.log("─────────────────────────────────────────────────────────────");
            console.log("Operation                                  Gas Used    Cost (ETH)      Cost (USD)");
            console.log("─────────────────────────────────────────────────────────────");

            for (const op of operations) {
                const gasUsed = gasReport[op.key];
                if (gasUsed) {
                    const { costInEth, costInUsd } = calculateCosts(gasUsed);
                    console.log(`${op.name.padEnd(42)} ${formatNumber(gasUsed).padStart(8)}    ${formatEth(costInEth).padStart(12)}    $${formatUsd(costInUsd).padStart(8)}`);

                    // CSV with Excel formulas: Cost(ETH) = Gas * $B$6 / 1000000000, Cost(USD) = Cost(ETH) * $B$7
                    csvRows.push(`${category},${op.name},${gasUsed},=(C${currentRow}*$B$6)/1000000000,=D${currentRow}*$B$7`);
                    currentRow++;
                }
            }
        }

        // Complete flows
        console.log("\n\n═══════════════════════════════════════════════════════════════");
        console.log("COMPLETE FLOWS (End-to-End Scenarios)");
        console.log("═══════════════════════════════════════════════════════════════\n");
        console.log("Flow                           Description                       Gas Used    Cost (ETH)      Cost (USD)");
        console.log("──────────────────────────────────────────────────────────────────────────────────────────────────────────");

        csvRows.push("");
        csvRows.push("COMPLETE FLOWS");
        currentRow += 2;
        csvRows.push("Flow,Description,Gas Used,Cost (ETH),Cost (USD)");
        currentRow++;

        for (const flow of completeFlows) {
            const totalGas = flow.operations.reduce((sum, opKey) => {
                return sum + (gasReport[opKey] ? Number(gasReport[opKey]) : 0);
            }, 0);
            const { costInEth, costInUsd } = calculateCosts(totalGas);

            console.log(`${flow.name.padEnd(30)} ${flow.description.padEnd(33)} ${formatNumber(totalGas).padStart(8)}    ${formatEth(costInEth).padStart(12)}    $${formatUsd(costInUsd).padStart(8)}`);

            // CSV with Excel formulas
            csvRows.push(`${flow.name},${flow.description},${totalGas},=(C${currentRow}*$B$6)/1000000000,=D${currentRow}*$B$7`);
            currentRow++;
        }

        // Summary statistics
        const allGasValues = Object.values(gasReport).map(g => Number(g));
        const totalGas = allGasValues.reduce((sum, g) => sum + g, 0);
        const avgGas = Math.round(totalGas / allGasValues.length);
        const maxGas = Math.max(...allGasValues);
        const minGas = Math.min(...allGasValues);

        const totalCosts = calculateCosts(totalGas);
        const avgCosts = calculateCosts(avgGas);

        console.log("\n\n═══════════════════════════════════════════════════════════════");
        console.log("SUMMARY STATISTICS");
        console.log("═══════════════════════════════════════════════════════════════");
        console.log(`Total Operations:      ${allGasValues.length}`);
        console.log(`Total Gas Used:        ${formatNumber(totalGas)} gas`);
        console.log(`Average Gas/Op:        ${formatNumber(avgGas)} gas`);
        console.log(`Highest Gas Cost:      ${formatNumber(maxGas)} gas`);
        console.log(`Lowest Gas Cost:       ${formatNumber(minGas)} gas`);
        console.log(`\nTotal Cost:            ${formatEth(totalCosts.costInEth)} ETH ($${formatUsd(totalCosts.costInUsd)})`);
        console.log(`Average Cost/Op:       ${formatEth(avgCosts.costInEth)} ETH ($${formatUsd(avgCosts.costInUsd)})`);

        csvRows.push("");
        csvRows.push("SUMMARY STATISTICS");
        currentRow += 2;
        csvRows.push(`Metric,Value,Gas Used,Cost (ETH),Cost (USD)`);
        currentRow++;
        csvRows.push(`Total Operations,${allGasValues.length},,,`);
        currentRow++;
        csvRows.push(`Total Gas Used,,${totalGas},=(C${currentRow}*$B$6)/1000000000,=D${currentRow}*$B$7`);
        currentRow++;
        csvRows.push(`Average Gas per Operation,,${avgGas},=(C${currentRow}*$B$6)/1000000000,=D${currentRow}*$B$7`);
        currentRow++;
        csvRows.push(`Highest Gas Cost,,${maxGas},,`);
        currentRow++;
        csvRows.push(`Lowest Gas Cost,,${minGas},,`);

        // Write CSV
        const csvContent = csvRows.join("\n");
        fs.mkdirSync("results", { recursive: true });
        fs.writeFileSync("results/gas_consumption_report.csv", csvContent);

        console.log("\n\n✓ Detailed gas consumption report saved to: results/gas_consumption_report.csv");
        console.log("✓ Edit ETH_PRICE_USD in cell B7 of CSV to update all USD costs automatically\n");
    });
});
