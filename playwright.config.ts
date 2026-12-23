import { defineConfig } from "@playwright/test";

/**
 * E2E against a fresh local Hardhat node (chain 31337) and the production Next.js build.
 * Playwright starts both servers, then e2e/global-setup.ts deploys + seeds via scripts/seed-demo.ts.
 * Requires Node >= 22 (Hardhat 3).
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 300_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3000",
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
  globalSetup: "./e2e/global-setup.ts",
  webServer: [
    {
      command: "npx hardhat node --chain-id 31337",
      port: 8545,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npm run build && npx next start -p 3000",
      // baked into the build: hides the time-travel bar in the screenshots
      env: { NEXT_PUBLIC_SCREENSHOT_MODE: "1" },
      url: "http://localhost:3000",
      reuseExistingServer: false,
      timeout: 600_000,
    },
  ],
});
