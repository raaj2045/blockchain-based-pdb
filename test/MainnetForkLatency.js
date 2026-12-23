import hre from 'hardhat';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';
import { measureColdFirstBondRequestGas } from '../test-helpers/coldBondRequest.js';
import fs from 'fs';

describe("Mainnet Fork Latency Analysis", function () {
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, donor, beneficiary, kycAdmin, seitdAdmin;
    let ethers;

    // Network propagation delay simulation functions
    // Based on real-world Ethereum network measurements

    /**
     * Poisson delay: Models random arrival of events (packets)
     * Used in network theory to model independent random events
     * Lambda = average rate (events per second)
     */
    function poissonDelay(lambda = 4) {
        // Generate random delay following exponential distribution (Poisson process)
        // lambda = 4 means average 4 events per second, or 250ms average delay
        const u = Math.random();
        return (-Math.log(1 - u) / lambda) * 1000; // Convert to ms
    }

    /**
     * Exponential delay: Simple exponential distribution
     * Models time between independent events in a memoryless process
     */
    function exponentialDelay(mean = 200) {
        const u = Math.random();
        return -mean * Math.log(1 - u);
    }

    /**
     * Gaussian/Normal delay: Models network jitter
     * Most propagation delays cluster around a mean with some variance
     */
    function gaussianDelay(mean = 200, stdDev = 50) {
        // Box-Muller transform for generating normal distribution
        const u1 = Math.random();
        const u2 = Math.random();
        const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        return Math.max(0, mean + z0 * stdDev); // Ensure non-negative
    }

    /**
     * Pareto delay: Heavy-tailed distribution
     * Models occasional large delays (network congestion, routing issues)
     * Alpha = shape parameter (smaller = heavier tail)
     */
    function paretoDelay(scale = 100, alpha = 2) {
        const u = Math.random();
        return scale / Math.pow(u, 1 / alpha);
    }

    /**
     * Composite realistic delay: Combines multiple delay sources
     * - Base propagation: Gaussian (physical network latency)
     * - Queueing delay: Exponential (router/node processing)
     * - Congestion events: Pareto (occasional spikes)
     */
    function realisticNetworkDelay() {
        const basePropagation = gaussianDelay(150, 40);  // Physical network: 150ms ± 40ms
        const queueingDelay = exponentialDelay(50);       // Router processing: avg 50ms
        const congestionSpike = Math.random() < 0.1 ? paretoDelay(50, 3) : 0; // 10% chance of congestion

        return basePropagation + queueingDelay + congestionSpike;
    }

    /**
     * Block inclusion delay: Time waiting for next block
     * Centered at 12 seconds with variance to simulate block timing uncertainty
     * Uses Gaussian distribution: mean=12s, stdDev=2s
     */
    function blockInclusionDelay() {
        return Math.max(0, gaussianDelay(12000, 2000)); // 12s ± 2s, minimum 0
    }

    /**
     * Complete transaction delay simulation
     * Returns breakdown of all delay components
     */
    async function measureTransactionWithNetworkDelay(txPromise) {
        // Step 1: Contract execution (actual processing time)
        const execStart = Date.now();
        const tx = await txPromise;
        const receipt = await tx.wait();
        const execTime = Date.now() - execStart;

        // Step 2: Network propagation delay (mempool broadcast)
        const propagationDelay = realisticNetworkDelay();

        // Step 3: Block inclusion delay (waiting for next block)
        const blockDelay = blockInclusionDelay();

        // Step 4: Simulate the delays
        await new Promise(resolve => setTimeout(resolve, propagationDelay + blockDelay));

        const totalTime = execTime + propagationDelay + blockDelay;

        return {
            executionTime: execTime,
            propagationDelay: Math.round(propagationDelay),
            blockDelay: Math.round(blockDelay),
            totalTime: Math.round(totalTime),
            gasUsed: receipt.gasUsed,
            blockNumber: receipt.blockNumber
        };
    }

    // Calculate statistics
    function calculateStats(values) {
        const sorted = [...values].sort((a, b) => a - b);
        const sum = sorted.reduce((a, b) => a + b, 0);
        const mean = sum / sorted.length;
        const p50 = sorted[Math.floor(sorted.length * 0.5)];
        const p95 = sorted[Math.floor(sorted.length * 0.95)];
        const p99 = sorted[Math.floor(sorted.length * 0.99)];
        const min = sorted[0];
        const max = sorted[sorted.length - 1];

        return { mean, p50, p95, p99, min, max };
    }

    before(async function () {
        this.timeout(0); // Disable timeout for setup
        const network = await hre.network.connect();
        ({ ethers } = network);
        [owner, donor, beneficiary, kycAdmin, seitdAdmin] = await ethers.getSigners();

        console.log("\n╔══════════════════════════════════════════════════════════╗");
        console.log("║   MAINNET LATENCY ANALYSIS WITH NETWORK SIMULATION       ║");
        console.log("║   Network Configuration:                                 ║");
        console.log(`║   Network: ${(hre.network.name || 'mainnet').padEnd(43)}║`);
        console.log(`║   Block Time: 12 seconds (PoS)                           ║`);
        console.log(`║   Propagation Model: Realistic Composite                 ║`);
        console.log("╚══════════════════════════════════════════════════════════╝\n");

        // Deploy contracts
        console.log("Deploying contracts...");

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

        console.log("✓ All contracts deployed successfully\n");
    });

    describe("Mainnet Performance Analysis with Network Delays", function () {
        const latencyReport = {
            network: hre.network.name || 'mainnet',
            blockTime: "12 seconds (PoS)",
            propagationModel: "Realistic Composite (Gaussian + Exponential + Pareto)",
            timestamp: new Date().toISOString()
        };

        let testDonors = [];
        const bondIdToDonorMap = new Map(); // Maps bond ID to donor wallet index

        it("Should measure user registration with network delays (n=50)", async function () {
            this.timeout(0); // 10 minutes

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10; // Parallel requests per batch

            console.log(`\n--- User Registration (n=${iterations}, parallel batches of ${batchSize}) ---`);

            // Process in parallel batches
            for (let batch = 0; batch < iterations / batchSize; batch++) {
                const batchPromises = [];

                for (let i = 0; i < batchSize; i++) {
                    const idx = batch * batchSize + i;
                    const wallet = ethers.Wallet.createRandom().connect(ethers.provider);

                    // Create promise for this transaction
                    const promise = (async () => {
                        await owner.sendTransaction({
                            to: wallet.address,
                            value: ethers.parseEther("1.0")
                        });

                        const result = await measureTransactionWithNetworkDelay(
                            userRegistry.connect(wallet).registerUser("IndividualDonor", `User${idx}`)
                        );

                        return result;
                    })();

                    batchPromises.push(promise);
                }

                // Execute batch in parallel
                const batchResults = await Promise.all(batchPromises);

                // Collect results
                batchResults.forEach(result => {
                    execTimes.push(result.executionTime);
                    propDelays.push(result.propagationDelay);
                    blockDelays.push(result.blockDelay);
                    totalTimes.push(result.totalTime);
                    gasUsages.push(Number(result.gasUsed));
                });

                console.log(`  Batch ${batch + 1}/${iterations/batchSize} completed (${(batch + 1) * batchSize}/${iterations})`);
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.userRegistration = {
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
        });

        it("Should measure KYC request with network delays (n=50)", async function () {
            this.timeout(0);

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10;
            const testUsers = [];

            console.log(`\n--- KYC Requests (n=${iterations}, parallel batches of ${batchSize}) ---`);

            // Setup users first
            for (let i = 0; i < iterations; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("1.0")
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `KYCUser${i}`);
                testUsers.push(wallet);
            }

            // Process KYC requests in parallel batches
            for (let batch = 0; batch < iterations / batchSize; batch++) {
                const batchPromises = [];

                for (let i = 0; i < batchSize; i++) {
                    const idx = batch * batchSize + i;
                    const promise = measureTransactionWithNetworkDelay(
                        kycVerifier.connect(testUsers[idx]).requestKYC(DOC_HASH, FAKE_CID)
                    );
                    batchPromises.push(promise);
                }

                const batchResults = await Promise.all(batchPromises);
                batchResults.forEach(result => {
                    execTimes.push(result.executionTime);
                    propDelays.push(result.propagationDelay);
                    blockDelays.push(result.blockDelay);
                    totalTimes.push(result.totalTime);
                    gasUsages.push(Number(result.gasUsed));
                });

                console.log(`  Batch ${batch + 1}/${iterations/batchSize} completed (${(batch + 1) * batchSize}/${iterations})`);
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.kycRequest = {
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
        });

        it("Should measure SEITD request with network delays (n=50)", async function () {
            this.timeout(0);

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10;
            const testUsers = [];

            console.log(`\n--- SEITD Requests (n=${iterations}, parallel batches of ${batchSize}) ---`);

            // Setup users
            for (let i = 0; i < iterations; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("1.0")
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `SEITDUser${i}`);
                await kycVerifier.connect(wallet).requestKYC(DOC_HASH, FAKE_CID);
                await kycVerifier.connect(kycAdmin).approveKYC(wallet.address);
                testUsers.push(wallet);
            }

            // Process SEITD requests in parallel batches
            for (let batch = 0; batch < iterations / batchSize; batch++) {
                const batchPromises = [];

                for (let i = 0; i < batchSize; i++) {
                    const idx = batch * batchSize + i;
                    const promise = measureTransactionWithNetworkDelay(
                        seitd.connect(testUsers[idx]).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"))
                    );
                    batchPromises.push(promise);
                }

                const batchResults = await Promise.all(batchPromises);
                batchResults.forEach(result => {
                    execTimes.push(result.executionTime);
                    propDelays.push(result.propagationDelay);
                    blockDelays.push(result.blockDelay);
                    totalTimes.push(result.totalTime);
                    gasUsages.push(Number(result.gasUsed));
                });

                console.log(`  Batch ${batch + 1}/${iterations/batchSize} completed (${(batch + 1) * batchSize}/${iterations})`);
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.seitdRequest = {
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
        });

        it("Should measure bond request with network delays (n=50)", async function () {
            this.timeout(0);

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10;

            console.log(`\n--- Bond Requests (n=${iterations}, parallel batches of ${batchSize}) ---`);

            await userRegistry.connect(beneficiary).registerUser("Beneficiary", "TestBeneficiary");

            // Setup donors sequentially to maintain order
            console.log(`  Setting up ${iterations} donors...`);
            for (let i = 0; i < iterations; i++) {
                const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
                await owner.sendTransaction({
                    to: wallet.address,
                    value: ethers.parseEther("10.0")
                });
                await userRegistry.connect(wallet).registerUser("IndividualDonor", `Donor${i}`);
                await kycVerifier.connect(wallet).requestKYC(DOC_HASH, FAKE_CID);
                await kycVerifier.connect(kycAdmin).approveKYC(wallet.address);
                await seitd.connect(wallet).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"));
                await seitd.connect(seitdAdmin).approveApproval(wallet.address);
                testDonors.push(wallet);
            }
            console.log(`  ✓ All donors set up`);

            // Process bond requests sequentially to ensure bondId matches donor index
            console.log(`  Creating bonds sequentially to ensure alignment...`);
            for (let i = 0; i < iterations; i++) {
                const result = await measureTransactionWithNetworkDelay(
                    bondManagement.connect(testDonors[i]).requestBond(beneficiary.address, {
                        value: ethers.parseEther("1.0"),
                        gasLimit: 5000000
                    })
                );
                
                execTimes.push(result.executionTime);
                propDelays.push(result.propagationDelay);
                blockDelays.push(result.blockDelay);
                totalTimes.push(result.totalTime);
                gasUsages.push(Number(result.gasUsed));
                
                if ((i + 1) % batchSize === 0) {
                    console.log(`  Batch ${(i + 1)/batchSize}/${iterations/batchSize} completed (${i + 1}/${iterations})`);
                }
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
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
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
            
            // After all bonds are created, verify and build the correct mapping
            console.log(`\nVerifying bond-to-donor mapping...`);
            const totalBonds = Number(await bondManagement.getBondCount());
            bondIdToDonorMap.clear(); // Clear and rebuild
            
            for (let bondId = 0; bondId < totalBonds; bondId++) {
                const bond = await bondManagement.getBond(bondId);
                const donorAddress = bond.donor;
                
                // Find which donor wallet matches this address
                const donorIdx = testDonors.findIndex(d => d.address.toLowerCase() === donorAddress.toLowerCase());
                if (donorIdx >= 0) {
                    bondIdToDonorMap.set(bondId, donorIdx);
                } else {
                    console.log(`Warning: Could not find donor for bond ${bondId} (donor: ${donorAddress})`);
                }
            }
            console.log(`✓ Mapped ${bondIdToDonorMap.size} bonds to donors`);
        });

        it("Should measure bond transfer with network delays (n=50)", async function () {
            this.timeout(0);

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10;

            console.log(`\n--- Bond Transfers (n=${iterations}, parallel batches of ${batchSize}) ---`);
            
            // Verify testDonors is populated and bonds exist
            const bondCount = Number(await bondManagement.getBondCount());
            console.log(`  Total bonds created: ${bondCount}`);
            console.log(`  Total donors available: ${testDonors.length}`);
            
            if (testDonors.length === 0) {
                throw new Error("testDonors array is empty - bond request test may have failed");
            }
            
            if (bondCount < iterations) {
                throw new Error(`Not enough bonds created: expected ${iterations}, got ${bondCount}`);
            }

            // Process bond transfers in parallel batches
            for (let batch = 0; batch < iterations / batchSize; batch++) {
                const batchPromises = [];

                for (let i = 0; i < batchSize; i++) {
                    const bondId = batch * batchSize + i;
                    const donorIdx = bondIdToDonorMap.get(bondId);
                    
                    if (donorIdx === undefined) {
                        throw new Error(`No donor mapping found for bond ${bondId}`);
                    }
                    
                    const promise = measureTransactionWithNetworkDelay(
                        bondManagement.connect(testDonors[donorIdx]).transferBond(bondId, {
                            gasLimit: 5000000
                        })
                    );
                    batchPromises.push(promise);
                }

                const batchResults = await Promise.all(batchPromises);
                batchResults.forEach(result => {
                    execTimes.push(result.executionTime);
                    propDelays.push(result.propagationDelay);
                    blockDelays.push(result.blockDelay);
                    totalTimes.push(result.totalTime);
                    gasUsages.push(Number(result.gasUsed));
                });

                console.log(`  Batch ${batch + 1}/${iterations/batchSize} completed (${(batch + 1) * batchSize}/${iterations})`);
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.bondTransfer = {
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
        });

        it("Should measure bond redemption with network delays (n=50)", async function () {
            this.timeout(0); // Disable timeout - let test run as long as needed

            const execTimes = [], propDelays = [], blockDelays = [], totalTimes = [], gasUsages = [];
            const iterations = 50;
            const batchSize = 10;

            console.log(`\n--- Bond Redemptions (n=${iterations}, parallel batches of ${batchSize}) ---`);

                        // Process bond redemptions in parallel batches
            for (let batch = 0; batch < iterations / batchSize; batch++) {
                const batchPromises = [];

                for (let i = 0; i < batchSize; i++) {
                    const bondId = batch * batchSize + i;
                    const promise = measureTransactionWithNetworkDelay(
                        bondManagement.connect(beneficiary).redeemBond(bondId, {
                            gasLimit: 5000000
                        })
                    );
                    batchPromises.push(promise);
                }

                const batchResults = await Promise.all(batchPromises);
                batchResults.forEach(result => {
                    execTimes.push(result.executionTime);
                    propDelays.push(result.propagationDelay);
                    blockDelays.push(result.blockDelay);
                    totalTimes.push(result.totalTime);
                    gasUsages.push(Number(result.gasUsed));
                });

                console.log(`  Batch ${batch + 1}/${iterations/batchSize} completed (${(batch + 1) * batchSize}/${iterations})`);
            }

            const execStats = calculateStats(execTimes);
            const propStats = calculateStats(propDelays);
            const blockStats = calculateStats(blockDelays);
            const totalStats = calculateStats(totalTimes);
            const gasStats = calculateStats(gasUsages);

            latencyReport.bondRedemption = {
                execution: execStats,
                propagation: propStats,
                blockInclusion: blockStats,
                total: totalStats,
                gas: gasStats
            };

            console.log(`✓ Results:`);
            console.log(`  Execution: ${execStats.mean.toFixed(0)}ms (P95: ${execStats.p95}ms)`);
            console.log(`  Propagation: ${propStats.mean.toFixed(0)}ms (P95: ${propStats.p95}ms)`);
            console.log(`  Block Wait: ${(blockStats.mean/1000).toFixed(1)}s (P95: ${(blockStats.p95/1000).toFixed(1)}s)`);
            console.log(`  Total: ${(totalStats.mean/1000).toFixed(1)}s (P95: ${(totalStats.p95/1000).toFixed(1)}s)`);
        });

        after(function () {
            // Generate detailed CSV report
            const csvData = [
                // Quoted so the commas stay inside one CSV field
                ['"Hardhat EDR (instant mining); propagation and block inclusion (12±2 s, Gaussian) modeled"'],
                ['"Note: propagation (composite Gaussian/Exponential/Pareto) and block-inclusion (Gaussian 12s +/- 2s) delays are modelled by this test; gas is measured on the EDR simulated chain"'],
                ["Network", "Operation", "Component", "Mean_ms", "P50_ms", "P95_ms", "P99_ms", "Min_ms", "Max_ms", "Mean_Gas"]
            ];

            const networkName = hre.network.name || 'mainnet';

            Object.entries(latencyReport).forEach(([key, value]) => {
                if (key !== 'network' && key !== 'blockTime' && key !== 'propagationModel' && key !== 'timestamp' && value.total) {
                    // Execution time row
                    csvData.push([
                        networkName,
                        key,
                        "execution",
                        value.execution.mean.toFixed(2),
                        value.execution.p50,
                        value.execution.p95,
                        value.execution.p99,
                        value.execution.min,
                        value.execution.max,
                        Math.round(value.gas.mean)
                    ]);
                    // Propagation delay row
                    csvData.push([
                        networkName,
                        key,
                        "propagation",
                        value.propagation.mean.toFixed(2),
                        value.propagation.p50,
                        value.propagation.p95,
                        value.propagation.p99,
                        value.propagation.min,
                        value.propagation.max,
                        ""
                    ]);
                    // Block inclusion row
                    csvData.push([
                        networkName,
                        key,
                        "blockInclusion",
                        value.blockInclusion.mean.toFixed(2),
                        value.blockInclusion.p50,
                        value.blockInclusion.p95,
                        value.blockInclusion.p99,
                        value.blockInclusion.min,
                        value.blockInclusion.max,
                        ""
                    ]);
                    // Total time row
                    csvData.push([
                        networkName,
                        key,
                        "total",
                        value.total.mean.toFixed(2),
                        value.total.p50,
                        value.total.p95,
                        value.total.p99,
                        value.total.min,
                        value.total.max,
                        ""
                    ]);
                }
            });

            const csvContent = csvData.map(row => row.join(",")).join("\n");
            const filename = `results/simulated_mainnet_latency_${Date.now()}.csv`;
            fs.mkdirSync("results", { recursive: true });
            fs.writeFileSync(filename, csvContent);

            console.log(`\n╔══════════════════════════════════════════════════════════╗`);
            console.log(`║   MAINNET LATENCY ANALYSIS COMPLETE                      ║`);
            console.log(`║   Report saved to: ${filename.padEnd(35)}║`);
            console.log(`╚══════════════════════════════════════════════════════════╝\n`);
        });
    });
});
