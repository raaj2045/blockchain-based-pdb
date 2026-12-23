/**
 * One-line CSV header describing the simulated network a latency run used.
 * Derived from the ACTIVE network config so the header can never claim a block interval / gas
 * price the run did not use. For `--network mainnet` this yields exactly:
 *   "Hardhat EDR simulated network, 12s block interval, 1 gwei"
 */
export function simulatedNetworkHeader(hre) {
    const cfg = hre.config.networks[hre.network.name] ?? {};
    const interval = Number(cfg.mining?.interval ?? 0);
    const blockPart = interval > 0 ? `${interval / 1000}s block interval` : "instant mining (no block interval)";
    const gp = cfg.gasPrice;
    const gasPart = (gp === undefined || gp === "auto") ? "default gas price" : `${Number(gp) / 1e9} gwei`;
    return `Hardhat EDR simulated network, ${blockPart}, ${gasPart}`;
}
