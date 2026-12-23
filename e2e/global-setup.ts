import { execSync } from "node:child_process";

/**
 * Recompile (forced: src/artifacts holds git-tracked files, and a branch switch can restore an older
 * artifact while Hardhat's cache still reports "Nothing to compile"), then deploy the contracts with
 * Ignition and seed the demo accounts on the node Playwright just started.
 */
export default async function globalSetup() {
  execSync("npx hardhat build --force --quiet", { stdio: "inherit" });
  execSync("npx hardhat run scripts/seed-demo.ts --network localhost", { stdio: "inherit" });
}
