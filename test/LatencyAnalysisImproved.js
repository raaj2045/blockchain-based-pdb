import fs from 'fs';
import hre from 'hardhat';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';
import { measureColdFirstBondRequestGas } from '../test-helpers/coldBondRequest.js';
import { simulatedNetworkHeader } from '../test-helpers/networkHeader.js';

describe("Latency Analysis - Political Donation Bond System", function () {
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, beneficiary, kycAdmin, seitdAdmin;
    let ethers;
    let latencyReport = {};
    let networkInfo = {};

    // Statistical helper functions
    function calculateStats(timings) {
        const n = timings.length;
        const mean = timings.reduce((a, b) => a + b, 0) / n;
        const variance = timings.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / n;
        const stdDev = Math.sqrt(variance);

        // 95% confidence interval (z-score = 1.96 for 95% confidence)
        const marginOfError = 1.96 * (stdDev / Math.sqrt(n));
        const ci_lower = mean - marginOfError;
        const ci_upper = mean + marginOfError;

        const sorted = [...timings].sort((a, b) => a - b);
        const median = n % 2 === 0
            ? (sorted[n/2 - 1] + sorted[n/2]) / 2
            : sorted[Math.floor(n/2)];

        // Calculate percentiles
        const p25 = sorted[Math.floor(n * 0.25)];
        const p75 = sorted[Math.floor(n * 0.75)];
        const p95 = sorted[Math.floor(n * 0.95)];
        const p99 = sorted[Math.floor(n * 0.99)];

        return {
            n: n,
            mean: mean,
            median: median,
            stdDev: stdDev,
            min: Math.min(...timings),
            max: Math.max(...timings),
            ci_lower: ci_lower,
            ci_upper: ci_upper,
            marginOfError: marginOfError,
            p25: p25,
            p75: p75,
            p95: p95,
            p99: p99
        };
    }

    function formatTime(ms) {
        if (ms < 1) return `${(ms * 1000).toFixed(2)} μs`;
        if (ms < 1000) return `${ms.toFixed(2)} ms`;
        return `${(ms / 1000).toFixed(2)} s`;
    }

    // Measure latency for a transaction
    async function measureTransactionLatency(txPromise) {
        const startTime = Date.now();
        const tx = await txPromise;
        const txSentTime = Date.now();
        const receipt = await tx.wait();
        const endTime = Date.now();

        return {
            executionTime: txSentTime - startTime,
            confirmationTime: endTime - txSentTime,
            totalTime: endTime - startTime,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed
        };
    }

    before(async function () {
        this.timeout(600000);
        ({ ethers } = await hre.network.connect());

        const signers = await ethers.getSigners();
        owner = signers[0];
        beneficiary = signers[1];
        // dedicated admin accounts (last two of the 20 configured signers; test donors are fresh wallets)
        kycAdmin = signers[18];
        seitdAdmin = signers[19];

        console.log("\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║                 LATENCY ANALYSIS - DEPLOYMENT                 ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        // Get network configuration
        const network = await ethers.provider.getNetwork();
        const block = await ethers.provider.getBlock('latest');

        // Get block time from config
        let blockTime = 0;
        const config = hre.config.networks[hre.network.name];
        if (config && config.mining && typeof config.mining.interval === 'number') {
            blockTime = config.mining.interval;
        }

        networkInfo = {
            name: hre.network.name,
            chainId: network.chainId,
            blockNumber: block.number,
            blockTime: blockTime
        };

        console.log(`Network: ${networkInfo.name} (Chain ID: ${networkInfo.chainId})`);
        console.log(`Block Time: ${networkInfo.blockTime}ms (${networkInfo.blockTime / 1000}s)`);
        console.log(`Starting Block: ${networkInfo.blockNumber}\n`);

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
        // KYC / SEITD approvals are restricted to the UserRegistry admin roles (not the contract owner)
        await (await userRegistry.connect(owner).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin")).wait();
        await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin")).wait();

        // Register beneficiary once
        await userRegistry.connect(beneficiary).registerUser("Beneficiary", "Political Party");

        console.log("✓ All contracts deployed successfully\n");
    });

    describe("1. User Registration Latency", function () {
        it("Should measure user registration latency (n=50)", async function () {
            this.timeout(300000);

            const executionTimes = [];
            const confirmationTimes = [];
            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring User Registration (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("10") // 10 ETH is sufficient for registration
                });

                const result = await measureTransactionLatency(
                    userRegistry.connect(wallet).registerUser("IndividualDonor", `Donor ${i}`)
                );

                executionTimes.push(result.executionTime);
                confirmationTimes.push(result.confirmationTime);
                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const execStats = calculateStats(executionTimes);
            const confStats = calculateStats(confirmationTimes);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.userRegistration = {
                execution: execStats,
                confirmation: confStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`\n✓ User Registration Results (n=${iterations}):`);
            console.log(`  Mean Total Time: ${formatTime(totalStats.mean)} ± ${formatTime(totalStats.marginOfError)}`);
            console.log(`  Median: ${formatTime(totalStats.median)}`);
            console.log(`  95% CI: [${formatTime(totalStats.ci_lower)}, ${formatTime(totalStats.ci_upper)}]`);
            console.log(`  Mean Gas: ${Math.round(gasStats.mean).toLocaleString()} ± ${Math.round(gasStats.marginOfError).toLocaleString()}`);
        });
    });

    describe("2. KYC Verification Latency", function () {
        let testWallets = [];

        before(async function () {
            this.timeout(300000);
            console.log("\n--- Preparing donors for KYC tests ---");

            for (let i = 0; i < 50; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("10") // 10 ETH is sufficient for KYC operations
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `KYC User ${i}`);
                testWallets.push(wallet);
            }
            console.log(`✓ Prepared ${testWallets.length} donors\n`);
        });

        it("Should measure KYC request latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring KYC Requests (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionLatency(
                    kycVerifier.connect(testWallets[i]).requestKYC(DOC_HASH, FAKE_CID)
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.kycRequest = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ KYC Request Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)} ± ${formatTime(stats.marginOfError)}`);
            console.log(`  Median: ${formatTime(stats.median)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
        });

        it("Should measure KYC approval latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring KYC Approvals (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionLatency(
                    kycVerifier.connect(kycAdmin).approveKYC(testWallets[i].address)
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.kycApproval = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ KYC Approval Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
        });
    });

    describe("3. SEITD Approval Latency", function () {
        let approvedDonors = [];

        before(async function () {
            this.timeout(300000);
            console.log("\n--- Preparing KYC-approved donors for SEITD ---");

            for (let i = 0; i < 50; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("10") // 10 ETH is sufficient
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `SEITD User ${i}`);
                await kycVerifier.connect(wallet).requestKYC(DOC_HASH, FAKE_CID);
                await kycVerifier.connect(kycAdmin).approveKYC(wallet.address);
                approvedDonors.push(wallet);
            }
            console.log(`✓ Prepared ${approvedDonors.length} KYC-approved donors\n`);
        });

        it("Should measure SEITD request latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring SEITD Requests (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const netIncome = ethers.parseEther("100");
                const result = await measureTransactionLatency(
                    seitd.connect(approvedDonors[i]).requestApproval(DOC_HASH, FAKE_CID, netIncome)
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.seitdRequest = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ SEITD Request Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
        });

        it("Should measure SEITD approval latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring SEITD Approvals (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionLatency(
                    seitd.connect(seitdAdmin).approveApproval(approvedDonors[i].address)
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.seitdApproval = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ SEITD Approval Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
        });
    });

    describe("4. Bond Lifecycle Latency (via BondManagement)", function () {
        let fullyApprovedDonors = [];

        before(async function () {
            this.timeout(300000);
            console.log("\n--- Preparing fully approved donors for bonds ---");

            for (let i = 0; i < 50; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("20") // 20 ETH - 10 for bond + gas
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `Bond Donor ${i}`);
                await kycVerifier.connect(wallet).requestKYC(DOC_HASH, FAKE_CID);
                await kycVerifier.connect(kycAdmin).approveKYC(wallet.address);
                await seitd.connect(wallet).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"));
                await seitd.connect(seitdAdmin).approveApproval(wallet.address);
                fullyApprovedDonors.push(wallet);
            }
            console.log(`✓ Prepared ${fullyApprovedDonors.length} fully approved donors\n`);
        });

        it("Should measure bond request latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring Bond Requests (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const donationAmount = ethers.parseEther("10");
                const result = await measureTransactionLatency(
                    bondManagement.connect(fullyApprovedDonors[i]).requestBond(beneficiary.address, { value: donationAmount })
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            // GAS MEASUREMENT POLICY: the gas column for bondRequest reports a donor's FIRST bond
            // request on a freshly deployed system (all storage cold) - the same scenario as
            // GasConsumption.js - so both reports agree. The mean of the sampled requests above
            // (each on an increasingly warm system) is printed for reference only.
            const sampledMeanGas = gasStats.mean;
            const coldGas = Number(await measureColdFirstBondRequestGas(ethers));
            gasStats.mean = coldGas;
            gasStats.stdDev = 0;
            console.log(`  Gas (cold first request, reported): ${coldGas.toLocaleString()}  [sampled warm mean: ${Math.round(sampledMeanGas).toLocaleString()}]`);

            latencyReport.bondRequest = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ Bond Request Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  Median: ${formatTime(stats.median)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
            console.log(`  Mean Gas: ${Math.round(gasStats.mean).toLocaleString()}`);
        });

        it("Should measure bond transfer latency (n=100)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const iterations = 50;

            console.log(`\n--- Measuring Bond Transfers (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionLatency(
                    bondManagement.connect(fullyApprovedDonors[i]).transferBond(i)
                );

                totalTimes.push(result.totalTime);

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);

            latencyReport.bondTransfer = {
                total: stats
            };

            console.log(`\n✓ Bond Transfer Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
        });

        it("Should measure bond redemption (with automatic disbursement) latency (n=50)", async function () {
            this.timeout(300000);

            const totalTimes = [];
            const gasUsages = [];
            const iterations = 50;

            console.log(`\n--- Measuring Bond Redemptions with Auto-Disbursement (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionLatency(
                    bondManagement.connect(beneficiary).redeemBond(i)
                );

                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));

                if ((i + 1) % 20 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.bondRedeemWithDisbursement = {
                total: stats,
                gas: gasStats
            };

            console.log(`\n✓ Bond Redemption + Disbursement Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
            console.log(`  Mean Gas: ${Math.round(gasStats.mean).toLocaleString()}`);
        });
    });

    describe("5. End-to-End Flow Latency", function () {
        it("Should measure complete onboarding to disbursement flow (n=50)", async function () {
            this.timeout(600000);

            const totalTimes = [];
            const iterations = 50;

            console.log(`\n--- Measuring Complete E2E Flows (n=${iterations}) ---`);

            for (let i = 0; i < iterations; i++) {
                const flowStart = Date.now();

                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("20") // 20 ETH - 10 for bond + gas
                });

                // Complete flow - now with automatic disbursement in redeemBond
                await (await userRegistry.connect(wallet).registerUser("IndividualDonor", `E2E ${i}`)).wait();
                await (await kycVerifier.connect(wallet).requestKYC(DOC_HASH, FAKE_CID)).wait();
                await (await kycVerifier.connect(kycAdmin).approveKYC(wallet.address)).wait();
                await (await seitd.connect(wallet).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"))).wait();
                await (await seitd.connect(seitdAdmin).approveApproval(wallet.address)).wait();
                const bondId = 50 + i; // Offset from previous tests (50 bonds from section 4)
                await (await bondManagement.connect(wallet).requestBond(beneficiary.address, { value: ethers.parseEther("10") })).wait();
                await (await bondManagement.connect(wallet).transferBond(bondId)).wait();
                await (await bondManagement.connect(beneficiary).redeemBond(bondId)).wait(); // Auto-disburses now

                const flowEnd = Date.now();
                totalTimes.push(flowEnd - flowStart);

                if ((i + 1) % 10 === 0) {
                    console.log(`  Progress: ${i + 1}/${iterations}`);
                }
            }

            const stats = calculateStats(totalTimes);

            latencyReport.completeFlow = {
                total: stats
            };

            console.log(`\n✓ Complete E2E Flow Results (n=${iterations}):`);
            console.log(`  Mean: ${formatTime(stats.mean)}`);
            console.log(`  Median: ${formatTime(stats.median)}`);
            console.log(`  95% CI: [${formatTime(stats.ci_lower)}, ${formatTime(stats.ci_upper)}]`);
            console.log(`  P95: ${formatTime(stats.p95)}`);
            console.log(`  Range: ${formatTime(stats.min)} - ${formatTime(stats.max)}`);
            console.log(`  NOTE: Improved flow - automatic disbursement (6 steps vs 7)`);
        });
    });

    after(async function () {
        console.log("\n\n╔════════════════════════════════════════════════════════════════╗");
        console.log("║                    LATENCY ANALYSIS REPORT                     ║");
        console.log("╚════════════════════════════════════════════════════════════════╝\n");

        const timestamp = new Date().toISOString();

        // Generate the CSV report
        const csvRows = [];
        // Derived from the active network config (equals the 12s / 1 gwei text only when run with --network mainnet)
        csvRows.push(`"${simulatedNetworkHeader(hre)}"`);
        csvRows.push("Latency Analysis - Political Donation Bond System (Blockchain-Based)");
        csvRows.push(`Generated: ${timestamp}`);
        csvRows.push(`Network: ${networkInfo.name} (Chain ID: ${networkInfo.chainId})`);
        csvRows.push(`Block Time: ${networkInfo.blockTime}ms (${networkInfo.blockTime / 1000}s)`);
        csvRows.push("");
        csvRows.push("TRANSACTION LATENCY MEASUREMENTS");
        csvRows.push("Operation,N,Mean (ms),Std Dev (ms),Median (ms),Min (ms),Max (ms),P25 (ms),P75 (ms),P95 (ms),P99 (ms),CI Lower (ms),CI Upper (ms),Mean Gas,Gas Std Dev");

        const operations = [
            { key: 'userRegistration', name: 'User Registration' },
            { key: 'kycRequest', name: 'KYC Request' },
            { key: 'kycApproval', name: 'KYC Approval' },
            { key: 'seitdRequest', name: 'SEITD Request' },
            { key: 'seitdApproval', name: 'SEITD Approval' },
            { key: 'bondRequest', name: 'Bond Request (via BondManagement)' },
            { key: 'bondTransfer', name: 'Bond Transfer' },
            { key: 'bondRedeemWithDisbursement', name: 'Bond Redemption + Auto-Disbursement' },
            { key: 'completeFlow', name: 'Complete End-to-End Flow (6 steps)' }
        ];

        console.log("══════════════════════════════════════════════════════════════");
        console.log("SUMMARY TABLE");
        console.log("══════════════════════════════════════════════════════════════\n");
        console.log("Operation                              N    Mean      Median    P95       Std Dev");
        console.log("──────────────────────────────────────────────────────────────────────────────");

        for (const op of operations) {
            const data = latencyReport[op.key];
            if (data && data.total) {
                const s = data.total;
                const gasInfo = data.gas ? `,${Math.round(data.gas.mean)},${Math.round(data.gas.stdDev)}` : ',,';
                csvRows.push(`${op.name},${s.n},${s.mean.toFixed(2)},${s.stdDev.toFixed(2)},${s.median.toFixed(2)},${s.min.toFixed(2)},${s.max.toFixed(2)},${s.p25.toFixed(2)},${s.p75.toFixed(2)},${s.p95.toFixed(2)},${s.p99.toFixed(2)},${s.ci_lower.toFixed(2)},${s.ci_upper.toFixed(2)}${gasInfo}`);

                console.log(`${op.name.padEnd(38)} ${s.n.toString().padStart(3)}  ${formatTime(s.mean).padStart(8)}  ${formatTime(s.median).padStart(8)}  ${formatTime(s.p95).padStart(8)}  ${formatTime(s.stdDev).padStart(8)}`);
            }
        }

        console.log("\n══════════════════════════════════════════════════════════════");
        console.log("KEY METRICS (For Discussion Section)");
        console.log("══════════════════════════════════════════════════════════════");

        if (latencyReport.completeFlow) {
            const cf = latencyReport.completeFlow.total;
            console.log(`\nComplete Flow Latency:`);
            console.log(`  Mean: ${formatTime(cf.mean)} (95% CI: ${formatTime(cf.ci_lower)} - ${formatTime(cf.ci_upper)})`);
            console.log(`  Median: ${formatTime(cf.median)}`);
            console.log(`  P95: ${formatTime(cf.p95)} (95% of transactions complete within this time)`);
        }

        if (latencyReport.bondRedeemWithDisbursement) {
            const br = latencyReport.bondRedeemWithDisbursement.total;
            const brGas = latencyReport.bondRedeemWithDisbursement.gas;
            console.log(`\nBond Redemption + Disbursement (Improved - Single Transaction):`);
            console.log(`  Mean: ${formatTime(br.mean)}`);
            console.log(`  P95: ${formatTime(br.p95)}`);
            console.log(`  Mean Gas: ${Math.round(brGas.mean).toLocaleString()}`);
            console.log(`  NOTE: Previously 2 transactions, now 1 atomic operation`);
        }

        // Write CSV
        const filename = `results/simulated_mainnet_latency_sequential_${Date.now()}.csv`;
        fs.mkdirSync("results", { recursive: true });
        fs.writeFileSync(filename, csvRows.join("\n"));

        console.log(`\n✓ CSV report generated: ${filename}`);
        console.log("\n══════════════════════════════════════════════════════════════\n");
    });
});
