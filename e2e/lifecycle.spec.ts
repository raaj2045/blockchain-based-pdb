import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { AbiCoder, Interface, dataSlice } from "ethers";
import { account, actAs, installMockWallet, RPC_URL } from "./mock-wallet";

/**
 * Full bond lifecycle through the UI, with screenshots (results/screenshots, 1280x800).
 * Accounts (Hardhat defaults, see scripts/seed-demo.ts): #1 KYC admin, #2 SEITD admin,
 * #4 Party A, #5 Party B; #6 is a fresh donor ("Donor-7F3A") that signs up in this test.
 * The app is built with NEXT_PUBLIC_SCREENSHOT_MODE=1 (playwright.config.ts), so the time-travel bar is
 * hidden and the test advances chain time over JSON-RPC.
 */
const OWNER = account(0);
const KYC_ADMIN = account(1);
const SEITD_ADMIN = account(2);
const PARTY_A = account(4);
const DONOR = account(6);
const DONOR_NAME = "Donor-7F3A";

/** Gas used per mined transaction, read from its toast ("gas used N"); written to results/toast-gas.json. */
const toastGas: Record<string, number> = {};

/**
 * Screenshot: keep only the newest transaction toast so it does not cover the content,
 * or none with `keepToast: false`.
 */
async function shot(page: Page, name: string, { keepToast = true } = {}) {
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  const keep = keepToast ? 1 : 0;
  while ((await dismiss.count()) > keep) await dismiss.first().click();
  if (!keepToast) await expect(page.locator('[role="status"][data-tx-status]')).toHaveCount(0);
  await page.screenshot({ path: `results/screenshots/${name}.png` });
}

/** Wait for the toast of a transaction to settle and require that it was mined. */
async function expectMined(page: Page, label: string | RegExp, gasKey = String(label)) {
  const toast = page.locator('[role="status"][data-tx-status="mined"], [role="status"][data-tx-status="reverted"]', { hasText: label }).last();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  const status = await toast.getAttribute("data-tx-status");
  const text = await toast.innerText();
  expect(status, `transaction "${label}" ${status}: ${text}`).toBe("mined");
  const gas = text.match(/gas used ([\d,]+)/);
  if (gas) toastGas[gasKey] = Number(gas[1].replace(/,/g, ""));
}

/** Advance chain time through the node's JSON-RPC (the time-travel bar is hidden in screenshot mode). */
async function increaseTime(seconds: number) {
  for (const [method, params] of [["evm_increaseTime", [seconds]], ["evm_mine", []]] as const) {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
  }
}

async function selectOption(page: Page, comboboxName: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: comboboxName }).click();
  await page.getByRole("option", { name: option }).click();
}

async function requestBond(page: Page, beneficiary: RegExp, amount: string) {
  await selectOption(page, "Beneficiary", beneficiary);
  await page.getByLabel("Amount (ETH)").fill(amount);
  await page.getByRole("button", { name: "Request bond" }).click();
  await expectMined(page, `Request ${amount} ETH bond`);
}

/** Scroll so the card whose title starts with `title` sits just below the sticky header. */
async function scrollToCard(page: Page, title: string) {
  const found = await page.evaluate((t) => {
    const heading = [...document.querySelectorAll("h3")].find((h) => h.textContent?.trim().startsWith(t));
    const card = heading?.closest(".rounded-lg") ?? heading;
    if (!card) return false;
    window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 76);
    return true;
  }, title);
  expect(found, `card "${title}"`).toBe(true);
  await page.waitForTimeout(150); // let the scroll settle before capturing
}

/**
 * Simulate a BondManagement call from `from` on the node and return its revert string (null if it succeeds).
 * Uses debug_traceCall because the Hardhat 3.0.x node drops revert data from eth_call.
 */
async function simulateRevert(from: string, signature: string, args: unknown[]): Promise<string | null> {
  const addresses = JSON.parse(readFileSync("ignition/deployments/chain-31337/deployed_addresses.json", "utf8"));
  const iface = new Interface([`function ${signature}`]);
  const data = iface.encodeFunctionData(signature.slice(0, signature.indexOf("(")), args);
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "debug_traceCall",
      params: [{ from, to: addresses["BDBModule#BondManagementContract"], data }, "latest",
        { disableStorage: true, disableMemory: true, disableStack: true }],
    }),
  });
  const { result } = await res.json();
  if (!result.failed) return null;
  const ret = result.returnValue.startsWith("0x") ? result.returnValue : `0x${result.returnValue}`;
  return AbiCoder.defaultAbiCoder().decode(["string"], dataSlice(ret, 4))[0];
}

const row = (page: Page, id: number) => page.getByTestId(`bond-row-${id}`);

test("bond lifecycle: onboard, issue, transfer, redeem, cancel, expire, reclaim", async ({ page, context }) => {
  await installMockWallet(context);

  // 1. Sign up as a new individual donor
  await actAs(page, DONOR, "/signup");
  await page.getByLabel("Display name").fill(DONOR_NAME);
  await selectOption(page, "Role", "IndividualDonor");
  await expect(page.getByText("Use a pseudonym; your legal identity is verified only through E-KYC.")).toBeVisible();
  await scrollToCard(page, "Sign up");
  await shot(page, "01_signup");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expectMined(page, "Register as IndividualDonor");
  await expect(page).toHaveURL(/\/donor$/);

  // the contract's own rejection is shown readably (second registration)
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Donor-7F3A-again");
  await selectOption(page, "Role", "Beneficiary");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.locator('[data-tx-status="reverted"]', { hasText: "This address is already registered. (Already registered)" })).toBeVisible();

  // 2. KYC request: document fingerprinted in the browser (keccak256 + CIDv1), not uploaded
  await page.goto("/donor");
  await page.locator("#kyc-doc").setInputFiles({ name: "passport.pdf", mimeType: "application/pdf", buffer: Buffer.from("Donor-7F3A identity document (demo)") });
  await expect(page.getByTestId("kyc-doc-fingerprint")).toContainText("bafkrei");
  await page.getByRole("button", { name: "Request KYC" }).click();
  await expectMined(page, "Request KYC");
  await expect(page.getByTestId("kyc-status")).toHaveText("Pending");
  await scrollToCard(page, "KYC verification");
  // no toast: its gas (a non-first KYC request, the seed already filed one) differs from the report's first request
  await shot(page, "02_kyc_request", { keepToast: false });

  // 3. KYC admin reviews the pending request (screenshot before approving), then approves
  await actAs(page, KYC_ADMIN, "/admin/kyc");
  const kycRow = page.getByTestId(`request-${DONOR}`).first();
  await expect(kycRow).toContainText("Pending");
  await expect(kycRow.getByRole("button", { name: "Approve" })).toBeVisible();
  await scrollToCard(page, "Pending requests");
  await shot(page, "03_admin_approval");
  await kycRow.getByRole("button", { name: "Approve" }).click();
  await expectMined(page, `Approve ${DONOR_NAME}`, "Approve KYC");
  await expect(page.getByTestId(`request-${DONOR}`)).toContainText("Approved");

  // SEITD request (income 100 ETH -> 10 ETH capacity at the default 10% cap) and approval
  await actAs(page, DONOR, "/donor");
  await expect(page.getByTestId("kyc-status")).toHaveText("Approved");
  await page.locator("#seitd-doc").setInputFiles({ name: "income-2026.pdf", mimeType: "application/pdf", buffer: Buffer.from("Donor-7F3A income statement (demo)") });
  await page.getByLabel("Declared net income (ETH)").fill("100");
  await page.getByRole("button", { name: "Request SEITD approval" }).click();
  await expectMined(page, "Request SEITD approval");
  await expect(page.getByTestId("seitd-status")).toHaveText("Pending");

  await actAs(page, SEITD_ADMIN, "/admin/seitd");
  await page.getByTestId(`request-${DONOR}`).first().getByRole("button", { name: "Approve" }).click();
  await expectMined(page, `Approve ${DONOR_NAME}`, "Approve SEITD");

  // 4. Bond request, with the UI capacity check
  await actAs(page, DONOR, "/donor");
  await expect(page.getByTestId("remaining-capacity")).toHaveText("10.0 ETH");
  await selectOption(page, "Beneficiary", /^Party A/);
  await page.getByLabel("Amount (ETH)").fill("12");
  await expect(page.getByTestId("amount-error")).toContainText("Exceeds your remaining capacity of 10.0 ETH");
  await expect(page.getByRole("button", { name: "Request bond" })).toBeDisabled();
  await page.getByLabel("Amount (ETH)").fill("3");
  await page.getByRole("button", { name: "Request bond" }).click();
  await expectMined(page, "Request 3 ETH bond");
  await expect(row(page, 0)).toContainText("Issued");
  await expect(page.getByTestId("remaining-capacity")).toHaveText("7.0 ETH");
  await scrollToCard(page, "Request a bond");
  await shot(page, "04_bond_request");

  // 5. Transfer to the beneficiary
  await row(page, 0).getByRole("button", { name: "Transfer" }).click();
  await expectMined(page, "Transfer bond #0");
  await expect(row(page, 0)).toContainText("Transferred");
  await expect(row(page, 0).getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await scrollToCard(page, "My bonds");
  await shot(page, "05_my_bonds");

  // 6. Beneficiary redeems within the validity period
  await actAs(page, PARTY_A, "/beneficiary");
  await row(page, 0).getByRole("button", { name: "Redeem" }).click();
  await expectMined(page, "Redeem bond #0");
  await expect(row(page, 0)).toContainText("Redeemed");
  await expect(page.getByTestId("received")).toHaveText("3.0 ETH");
  await scrollToCard(page, "Incoming bonds");
  await shot(page, "06_beneficiary_redeem");

  // Second bond: cancelled before transfer, capacity restored
  await actAs(page, DONOR, "/donor");
  await requestBond(page, /^Party B/, "2");
  await expect(page.getByTestId("remaining-capacity")).toHaveText("5.0 ETH");
  await row(page, 1).getByRole("button", { name: "Cancel" }).click();
  await expectMined(page, "Cancel bond #1");
  await expect(row(page, 1)).toContainText("Cancelled");
  await expect(row(page, 1).getByRole("button", { name: "Transfer" })).toHaveCount(0);
  // and on-chain: BondManagement.transferBond reverts for a refunded bond (simulated as the donor)
  expect(await simulateRevert(DONOR, "transferBond(uint256)", [1n])).toBe("Bond refunded");
  await expect(page.getByTestId("remaining-capacity")).toHaveText("7.0 ETH");

  // Third bond: transferred but never redeemed; it expires and the donor reclaims it
  await requestBond(page, /^Party A/, "1");
  await row(page, 2).getByRole("button", { name: "Transfer" }).click();
  await expectMined(page, "Transfer bond #2");
  await expect(row(page, 2).getByRole("button", { name: "Reclaim" })).toHaveCount(0);

  await expect(page.getByTestId("time-travel")).toHaveCount(0); // screenshot mode
  await increaseTime(16 * 86400);
  await page.reload();
  await expect(row(page, 2)).toContainText("Expired");
  await row(page, 2).getByRole("button", { name: "Reclaim" }).click();
  await expectMined(page, "Reclaim bond #2");
  await expect(row(page, 2)).toContainText("Reclaimed");
  await expect(row(page, 0)).toContainText("Redeemed");
  await expect(row(page, 1)).toContainText("Cancelled");
  await expect(page.getByTestId("remaining-capacity")).toHaveText("7.0 ETH");
  await scrollToCard(page, "My bonds");
  await shot(page, "07_reclaim_after_expiry");

  // Approvals are role-based: the contract owner without the KYCAdmin role cannot open the KYC queue
  await actAs(page, OWNER, "/admin/kyc");
  await expect(page.getByText("which cannot open this page")).toBeVisible();

  // 8. Public audit view, no wallet connected
  await actAs(page, null, "/audit");
  await expect(page.getByTestId("audit-bond-count")).toHaveText("3");
  await expect(page.getByTestId("escrow-check")).toHaveText("Balanced");
  await expect(page.getByRole("button", { name: "Connect wallet" })).toBeVisible();
  // the summary cards (bond count, escrow, balance check) are the first content: keep the page at the top
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "08_audit");

  mkdirSync("results", { recursive: true });
  writeFileSync("results/toast-gas.json", JSON.stringify(toastGas, null, 2));
  console.log("toast gas:", JSON.stringify(toastGas));
});
