import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const config = {
    plugins: [hardhatToolboxMochaEthers],
    solidity: "0.8.30",
    paths: {
        artifacts: "./src/artifacts"
    },
    networks: {
        // ═══════════════════════════════════════════════════════════
        // ETHEREUM MAINNET SIMULATIONS (Proof of Stake)
        // Based on current real-world data from Etherscan (Jan 2025)
        // All networks use 12-second block time (PoS consensus)
        // ═══════════════════════════════════════════════════════════

        // Default Hardhat network - instant mining (no delays)
        // Use for: Fast development and unit testing
        hardhat: {
            chainId: 1337,
            type: 'edr-simulated',
            mining: {
                auto: true,
                interval: 0 // Instant mining for fast tests
            },
            allowBlocksWithSameTimestamp: true, // Required for interval < 1000ms
            blockGasLimit: 100000000, // 100M gas limit for large parallel tests
            accounts: {
                mnemonic: "test test test test test test test test test test test junk",
                path: "m/44'/60'/0'/0",
                initialIndex: 0,
                count: 20,
                accountsBalance: "100000000000000000000000" // 100,000 ETH per account
            }
        },

        // Only for test/EchidnaHarnessSmoke.js: the Echidna harness embeds the creation code of every
        // contract, so its initcode exceeds the 49,152-byte EIP-3860 limit. The production contracts
        // are deployed on the default network, which keeps the size limits enforced.
        echidnaSmoke: {
            chainId: 31337,
            type: 'edr-simulated',
            allowUnlimitedContractSize: true,
            blockGasLimit: 100000000
        },

        // Ethereum Mainnet - Low Congestion (Current Conditions)
        // Block time: ~12 seconds (PoS slot time)
        // Gas price: ~1 gwei (realistic for low congestion with EIP-1559)
        // Current Etherscan average: 0.382 gwei
        // Use for: Testing with current realistic mainnet conditions
        mainnet: {
            chainId: 1337,
            type: 'edr-simulated',
            mining: {
                auto: true,
                interval: 12000 // 12 seconds per block
            },
            gasPrice: 1000000000, // 1 gwei
            blockGasLimit: 100000000, // 100M gas limit for large parallel tests
            hardfork: "cancun" // Latest Ethereum hardfork (2024)
        },

        // Ethereum Mainnet - Medium Congestion
        // Gas price: ~10 gwei (moderate network activity)
        // Use for: Testing with typical mainnet congestion
        mainnetMedium: {
            chainId: 1337,
            type: 'edr-simulated',
            mining: {
                auto: true,
                interval: 12000 // 12 seconds per block
            },
            gasPrice: 10000000000, // 10 gwei
            blockGasLimit: 100000000, // 100M gas limit for large parallel tests
            hardfork: "cancun"
        },

        // Ethereum Mainnet - High Congestion
        // Gas price: ~50 gwei (high network activity)
        // Occurs during: NFT drops, DeFi peaks, major events
        // Use for: Testing worst-case mainnet conditions
        mainnetHigh: {
            chainId: 1337,
            type: 'edr-simulated',
            mining: {
                auto: true,
                interval: 12000 // 12 seconds per block
            },
            gasPrice: 50000000000, // 50 gwei
            blockGasLimit: 100000000, // 100M gas limit for large parallel tests
            hardfork: "cancun"
        }
    }
};

export default config;