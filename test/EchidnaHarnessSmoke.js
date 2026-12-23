import hre from 'hardhat';
import { expect } from 'chai';

// NOT fuzzing. A deterministic smoke test of the Echidna harness, run under Hardhat so that the harness
// itself is known to work (donor/beneficiary registered, bonds actually get created, invariants hold along
// a hand-written path covering every action). It cannot exercise hevm.warp (an Echidna-only cheat code),
// so the time jump is done with Hardhat's time helper and `warpToExpiry` is passed as false.
// The harness wraps calls in try/catch. eth_estimateGas can return too little gas for the inner call
// (63/64 rule) which then fails silently, so give every action an explicit gas limit (Echidna does too).
const GAS = { gasLimit: 5_000_000 };

describe("Echidna harness smoke test (deterministic, not a fuzzing run)", function () {
    let ethers, networkHelpers, harness;

    async function allInvariants() {
        const results = {};
        for (const frag of harness.interface.fragments) {
            if (frag.type === "function" && frag.name.startsWith("echidna_")) {
                results[frag.name] = await harness[frag.name]();
            }
        }
        return results;
    }

    before(async function () {
        ({ ethers, networkHelpers } = await hre.network.connect("echidnaSmoke"));
        const F = await ethers.getContractFactory("EchidnaTestBondManagement");
        harness = await F.deploy({ value: ethers.parseEther("1000") });
        await harness.waitForDeployment();
    });

    it("exposes all 15 properties and they hold on a fresh deployment", async function () {
        const r = await allInvariants();
        expect(Object.keys(r).length).to.equal(15);
        for (const [name, ok] of Object.entries(r)) expect(ok, name).to.equal(true);
    });

    it("creates real bonds (the harness is a registered donor) and invariants hold through every action", async function () {
        const bm = await ethers.getContractAt("BondManagementContract", await harness.bondManagement());

        await harness.requestBond(ethers.parseEther("2"), GAS);   // bond 0 -> transferred + redeemed
        await harness.requestBond(ethers.parseEther("3"), GAS);   // bond 1 -> cancelled
        await harness.requestBond(ethers.parseEther("2"), GAS);   // bond 2 -> expires, reclaimed
        expect(await bm.getBondCount()).to.equal(3n);        // would be 0 if the donor were unregistered

        await harness.transferBond(0, GAS);
        await harness.redeemBond(0, GAS);
        await harness.cancelBond(1, GAS);
        await harness.cancelBond(0, GAS);                          // must fail: already transferred
        await harness.reclaimExpiredBond(2, false, GAS);           // must fail: not expired yet
        expect(await harness.totalBondsRefunded()).to.equal(1n);

        const b2 = await bm.getBond(2);
        await networkHelpers.time.increaseTo(Number(b2.issueDate) + 15 * 24 * 3600 + 1);
        await harness.reclaimExpiredBond(2, false, GAS);
        await harness.reclaimExpiredBond(2, false, GAS);           // second attempt must fail
        await harness.cancelBond(2, GAS);                          // must fail: already refunded
        await harness.transferBond(1, GAS);                        // must fail: bond 1 was cancelled ("Bond refunded")
        await harness.transferBond(2, GAS);                        // must fail: bond 2 was reclaimed ("Bond refunded")
        expect(await harness.totalBondsTransferred()).to.equal(1n);
        expect(await harness.transferSucceededAfterRefund()).to.equal(false);

        expect(await harness.totalBondsRefunded()).to.equal(2n);
        expect(await harness.refundSuccessCount(1)).to.equal(1n);
        expect(await harness.refundSuccessCount(2)).to.equal(1n);
        expect(await harness.refundSuccessCount(0)).to.equal(0n);

        const r = await allInvariants();
        for (const [name, ok] of Object.entries(r)) expect(ok, name).to.equal(true);
    });
});
