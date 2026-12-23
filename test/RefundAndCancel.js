import hre from 'hardhat';
import { expect } from 'chai';
import { DOC_HASH, DOC_HASH_2, FAKE_CID, FAKE_CID_2 } from '../test-helpers/documents.js';

const DAY = 24 * 60 * 60;
const VALIDITY = 15 * DAY;

describe("Refund, Cancel, Donation Cap and Off-chain Document Tests", function () {
    let ethers, networkHelpers;
    let userRegistry, kycVerifier, seitd, issuer, bondManagement;
    let owner, donor, beneficiary, stranger, kycAdmin, seitdAdmin;

    // Fresh, fully onboarded system for every test (donor income 100 ETH => 10 ETH cap at the default 10%)
    async function deployFixture() {
        const deploy = async (name, ...args) => {
            const c = await (await ethers.getContractFactory(name)).deploy(...args);
            await c.waitForDeployment();
            return c;
        };
        userRegistry = await deploy("UserRegistryContract");
        kycVerifier = await deploy("KYCVerifierContract", await userRegistry.getAddress());
        seitd = await deploy("SEITDContract", await userRegistry.getAddress());
        issuer = await deploy("IssuerContract",
            await userRegistry.getAddress(), await kycVerifier.getAddress(), await seitd.getAddress());
        bondManagement = await deploy("BondManagementContract",
            await userRegistry.getAddress(), await kycVerifier.getAddress(),
            await seitd.getAddress(), await issuer.getAddress());
        await issuer.setBondManagementContract(await bondManagement.getAddress());
        // KYC / SEITD approvals are restricted to the UserRegistry admin roles (not the contract owner)
        await (await userRegistry.connect(owner).assignPrivilegedRole(kycAdmin.address, "KYCAdmin", "KYC Admin")).wait();
        await (await userRegistry.connect(owner).assignPrivilegedRole(seitdAdmin.address, "SEITDAdmin", "SEITD Admin")).wait();

        await userRegistry.connect(donor).registerUser("IndividualDonor", "Alice Donor");
        await userRegistry.connect(beneficiary).registerUser("Beneficiary", "Party A");
        await kycVerifier.connect(donor).requestKYC(DOC_HASH, FAKE_CID);
        await kycVerifier.connect(kycAdmin).approveKYC(donor.address);
        await seitd.connect(donor).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("100"));
        await seitd.connect(seitdAdmin).approveApproval(donor.address);
    }

    before(async function () {
        ({ ethers, networkHelpers } = await hre.network.connect());
        [owner, donor, beneficiary, stranger, kycAdmin, seitdAdmin] = await ethers.getSigners();
    });

    beforeEach(async function () {
        await deployFixture();
    });

    async function request(amountEth, from = donor) {
        const id = await bondManagement.getBondCount();
        await (await bondManagement.connect(from).requestBond(beneficiary.address, {
            value: ethers.parseEther(amountEth)
        })).wait();
        return id;
    }

    async function expire(bondId) {
        const bond = await bondManagement.getBond(bondId);
        await networkHelpers.time.increaseTo(Number(bond.issueDate) + VALIDITY + 1);
    }

    async function netGasCost(tx) {
        const receipt = await (await tx).wait();
        return receipt.gasUsed * receipt.gasPrice;
    }

    describe("reclaimExpiredBond", function () {
        it("refunds the donor (amount - gas) after 15 days and updates all state", async function () {
            const amount = ethers.parseEther("5");
            const id = await request("5");
            await bondManagement.connect(donor).transferBond(id); // transferred but never redeemed
            await expire(id);

            const before = await ethers.provider.getBalance(donor.address);
            const tx = await bondManagement.connect(donor).reclaimExpiredBond(id);
            const gas = await netGasCost(tx);
            const after = await ethers.provider.getBalance(donor.address);

            expect(after - before).to.equal(amount - gas);
            await expect(tx).to.emit(bondManagement, "BondReclaimed").withArgs(id, donor.address, amount);
            await expect(tx).to.emit(issuer, "BondRefunded").withArgs(id, amount);

            const bond = await bondManagement.getBond(id);
            expect(bond.isRefunded).to.equal(true);
            expect(bond.isRedeemed).to.equal(false);
            const issuerBond = await issuer.getBond(id);
            expect(issuerBond[6]).to.equal(true); // isRefunded
            expect(await issuer.totalAmount()).to.equal(0n);
            expect(await ethers.provider.getBalance(await issuer.getAddress())).to.equal(0n);
            expect(await ethers.provider.getBalance(await bondManagement.getAddress())).to.equal(0n);
        });

        it("reverts before expiry, including exactly at issueDate + 15 days", async function () {
            const id = await request("1");
            await expect(bondManagement.connect(donor).reclaimExpiredBond(id))
                .to.be.revertedWith("Bond not expired");

            // The next block will be mined at exactly issueDate + 15 days: still redeemable, not reclaimable
            const bond = await bondManagement.getBond(id);
            await networkHelpers.time.increaseTo(Number(bond.issueDate) + VALIDITY - 1);
            await expect(bondManagement.connect(donor).reclaimExpiredBond(id))
                .to.be.revertedWith("Bond not expired");
        });

        it("reverts for a non-donor (stranger and beneficiary)", async function () {
            const id = await request("1");
            await expire(id);
            await expect(bondManagement.connect(stranger).reclaimExpiredBond(id)).to.be.revertedWith("Not bond donor");
            await expect(bondManagement.connect(beneficiary).reclaimExpiredBond(id)).to.be.revertedWith("Not bond donor");
        });

        it("reverts after the bond was redeemed", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).transferBond(id);
            await bondManagement.connect(beneficiary).redeemBond(id);
            await expire(id);
            await expect(bondManagement.connect(donor).reclaimExpiredBond(id)).to.be.revertedWith("Already redeemed");
        });

        it("reverts on a second reclaim and cannot be double-paid", async function () {
            const id = await request("2");
            await expire(id);
            await bondManagement.connect(donor).reclaimExpiredBond(id);
            await expect(bondManagement.connect(donor).reclaimExpiredBond(id)).to.be.revertedWith("Already refunded");
            await expect(bondManagement.connect(donor).cancelBond(id)).to.be.revertedWith("Already refunded");
        });

        it("reverts for an invalid bond id", async function () {
            await expect(bondManagement.connect(donor).reclaimExpiredBond(99)).to.be.revertedWith("Invalid bond ID");
        });

        it("only BondManagement can call Issuer.refund", async function () {
            const id = await request("1");
            await expire(id);
            await expect(issuer.connect(donor).refund(id)).to.be.revertedWith("Only BondManagement");
            await expect(issuer.connect(owner).refund(id)).to.be.revertedWith("Only BondManagement");
        });
    });

    describe("cancelBond", function () {
        it("refunds the donor (amount - gas) before transfer", async function () {
            const amount = ethers.parseEther("4");
            const id = await request("4");

            const before = await ethers.provider.getBalance(donor.address);
            const tx = await bondManagement.connect(donor).cancelBond(id);
            const gas = await netGasCost(tx);
            const after = await ethers.provider.getBalance(donor.address);

            expect(after - before).to.equal(amount - gas);
            await expect(tx).to.emit(bondManagement, "BondCancelled").withArgs(id, donor.address, amount);
            await expect(tx).to.emit(issuer, "BondRefunded").withArgs(id, amount);
            expect((await bondManagement.getBond(id)).isRefunded).to.equal(true);
            expect(await issuer.totalAmount()).to.equal(0n);
            expect(await ethers.provider.getBalance(await issuer.getAddress())).to.equal(0n);
        });

        it("reverts after transferBond", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).transferBond(id);
            await expect(bondManagement.connect(donor).cancelBond(id)).to.be.revertedWith("Already transferred");
        });

        it("reverts for a non-donor and on a second cancel", async function () {
            const id = await request("1");
            await expect(bondManagement.connect(stranger).cancelBond(id)).to.be.revertedWith("Not bond donor");
            await expect(bondManagement.connect(beneficiary).cancelBond(id)).to.be.revertedWith("Not bond donor");
            await bondManagement.connect(donor).cancelBond(id);
            await expect(bondManagement.connect(donor).cancelBond(id)).to.be.revertedWith("Already refunded");
            await expire(id);
            await expect(bondManagement.connect(donor).reclaimExpiredBond(id)).to.be.revertedWith("Already refunded");
        });

        it("reverts for an invalid bond id", async function () {
            await expect(bondManagement.connect(donor).cancelBond(0)).to.be.revertedWith("Invalid bond ID");
        });
    });

    describe("Refunded bonds cannot be redeemed or transferred", function () {
        it("a cancelled bond cannot be redeemed", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).cancelBond(id);
            await expect(bondManagement.connect(beneficiary).redeemBond(id)).to.be.revertedWith("Already refunded");
        });

        it("a reclaimed bond cannot be redeemed", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).transferBond(id);
            await expire(id);
            await bondManagement.connect(donor).reclaimExpiredBond(id);
            await expect(bondManagement.connect(beneficiary).redeemBond(id)).to.be.revertedWith("Already refunded");
        });

        it("redemption inside the window is unaffected and a redeemed bond cannot be refunded", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).transferBond(id);
            const before = await ethers.provider.getBalance(beneficiary.address);
            const gas = await netGasCost(bondManagement.connect(beneficiary).redeemBond(id));
            const after = await ethers.provider.getBalance(beneficiary.address);
            expect(after - before).to.equal(ethers.parseEther("1") - gas);
            await expect(bondManagement.connect(donor).cancelBond(id)).to.be.revertedWith("Already transferred");
        });

        it("a cancelled bond cannot be transferred", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).cancelBond(id);
            await expect(bondManagement.connect(donor).transferBond(id)).to.be.revertedWith("Bond refunded");
            expect((await bondManagement.getBond(id)).isTransfered).to.equal(false);
        });

        it("a reclaimed (never transferred) bond cannot be transferred", async function () {
            const id = await request("1");
            await expire(id);
            await bondManagement.connect(donor).reclaimExpiredBond(id);
            await expect(bondManagement.connect(donor).transferBond(id)).to.be.revertedWith("Bond refunded");
            expect((await bondManagement.getBond(id)).isTransfered).to.equal(false);
        });

        it("Issuer.transferBond also rejects a refunded bond (defence in depth)", async function () {
            const id = await request("1");
            await bondManagement.connect(donor).cancelBond(id);
            const issuerBondId = (await bondManagement.getBond(id)).issuerBondId;
            // call Issuer directly as BondManagement (the only allowed caller), bypassing BondManagement's own check
            const bmAddress = await bondManagement.getAddress();
            await networkHelpers.impersonateAccount(bmAddress);
            await networkHelpers.setBalance(bmAddress, ethers.parseEther("1"));
            const bm = await ethers.getSigner(bmAddress);
            await expect(issuer.connect(bm).transferBond(issuerBondId, bmAddress)).to.be.revertedWith("Bond refunded");
            await networkHelpers.stopImpersonatingAccount(bmAddress);
        });
    });

    describe("Role-based KYC / SEITD approval (UserRegistry admin roles, not contract ownership)", function () {
        // stranger registers as a donor and submits KYC + SEITD requests so approve/reject have a pending target
        async function pendingRequests() {
            await userRegistry.connect(stranger).registerUser("IndividualDonor", "Bob Donor");
            await kycVerifier.connect(stranger).requestKYC(DOC_HASH, FAKE_CID);
            await seitd.connect(stranger).requestApproval(DOC_HASH, FAKE_CID, ethers.parseEther("50"));
        }

        it("UserRegistry exposes isKYCAdmin / isSEITDAdmin for the assigned roles only", async function () {
            expect(await userRegistry.isKYCAdmin(kycAdmin.address)).to.equal(true);
            expect(await userRegistry.isSEITDAdmin(seitdAdmin.address)).to.equal(true);
            expect(await userRegistry.isKYCAdmin(seitdAdmin.address)).to.equal(false);
            expect(await userRegistry.isSEITDAdmin(kycAdmin.address)).to.equal(false);
            expect(await userRegistry.isKYCAdmin(owner.address)).to.equal(false);
            expect(await userRegistry.isSEITDAdmin(donor.address)).to.equal(false);
        });

        it("the owner (without the role), a donor and an SEITDAdmin cannot approve or reject KYC", async function () {
            await pendingRequests();
            for (const signer of [owner, donor, stranger, seitdAdmin]) {
                await expect(kycVerifier.connect(signer).approveKYC(stranger.address)).to.be.revertedWith("Not KYC admin");
                await expect(kycVerifier.connect(signer).rejectKYC(stranger.address)).to.be.revertedWith("Not KYC admin");
            }
            expect(await kycVerifier.getKYCStatus(stranger.address)).to.equal(1); // still Pending
        });

        it("a KYCAdmin can approve and reject KYC", async function () {
            await pendingRequests();
            await expect(kycVerifier.connect(kycAdmin).rejectKYC(stranger.address))
                .to.emit(kycVerifier, "KYCRejected").withArgs(stranger.address, kycAdmin.address);
            expect(await kycVerifier.getKYCStatus(stranger.address)).to.equal(3);
            await kycVerifier.connect(stranger).updateKYCDetails(DOC_HASH_2, FAKE_CID_2);
            await expect(kycVerifier.connect(kycAdmin).approveKYC(stranger.address))
                .to.emit(kycVerifier, "KYCApproved").withArgs(stranger.address, kycAdmin.address);
            expect(await kycVerifier.isKYCVerified(stranger.address)).to.equal(true);
        });

        it("the owner (without the role), a donor and a KYCAdmin cannot approve or reject SEITD", async function () {
            await pendingRequests();
            for (const signer of [owner, donor, stranger, kycAdmin]) {
                await expect(seitd.connect(signer).approveApproval(stranger.address)).to.be.revertedWith("Not SEITD admin");
                await expect(seitd.connect(signer).rejectApproval(stranger.address)).to.be.revertedWith("Not SEITD admin");
            }
            expect(await seitd.isUserApproved(stranger.address)).to.equal(false);
        });

        it("an SEITDAdmin can approve and reject SEITD", async function () {
            await pendingRequests();
            await expect(seitd.connect(seitdAdmin).rejectApproval(stranger.address))
                .to.emit(seitd, "ApprovalRejected").withArgs(stranger.address, seitdAdmin.address);
            await seitd.connect(stranger).updateApprovalDetails(DOC_HASH_2, FAKE_CID_2, ethers.parseEther("50"));
            await expect(seitd.connect(seitdAdmin).approveApproval(stranger.address))
                .to.emit(seitd, "ApprovalApproved").withArgs(stranger.address, ethers.parseEther("50"), seitdAdmin.address);
            expect(await seitd.isUserApproved(stranger.address)).to.equal(true);
        });

        it("approval rights follow the role: removing the role revokes them", async function () {
            await pendingRequests();
            await userRegistry.connect(owner).updateUserRole(kycAdmin.address, "Beneficiary");
            await expect(kycVerifier.connect(kycAdmin).approveKYC(stranger.address)).to.be.revertedWith("Not KYC admin");
            await userRegistry.connect(owner).updateUserRole(kycAdmin.address, "KYCAdmin");
            await kycVerifier.connect(kycAdmin).approveKYC(stranger.address);
        });

        it("setDonationCap stays owner-only: an SEITDAdmin cannot change it", async function () {
            await expect(seitd.connect(seitdAdmin).setDonationCap(2000)).to.be.revertedWith("Access denied");
            await seitd.connect(owner).setDonationCap(2000);
            expect(await seitd.donationCapBps()).to.equal(2000n);
        });

        it("KYCVerifier and SEITD reject a zero UserRegistry address", async function () {
            await expect((await ethers.getContractFactory("KYCVerifierContract")).deploy(ethers.ZeroAddress)).to.be.revertedWith("Invalid UserRegistry");
            await expect((await ethers.getContractFactory("SEITDContract")).deploy(ethers.ZeroAddress)).to.be.revertedWith("Invalid UserRegistry");
        });
    });

    describe("Donation capacity is restored after a refund", function () {
        for (const path of ["cancelBond", "reclaimExpiredBond"]) {
            it(`${path} reduces totalDonations and frees SEITD capacity`, async function () {
                const cap = ethers.parseEther("10"); // 10% of 100 ETH
                const id = await request("10");      // exactly at the cap
                expect(await bondManagement.totalDonations(donor.address)).to.equal(cap);
                expect(await bondManagement.getRemainingDonationCapacity(donor.address)).to.equal(0n);
                await expect(bondManagement.connect(donor).requestBond(beneficiary.address, { value: 1n * 10n ** 18n }))
                    .to.be.revertedWith("Exceeds SEITD limit");

                if (path === "reclaimExpiredBond") await expire(id);
                await bondManagement.connect(donor)[path](id);

                expect(await bondManagement.totalDonations(donor.address)).to.equal(0n);
                expect(await bondManagement.getRemainingDonationCapacity(donor.address)).to.equal(cap);
                // capacity is genuinely usable again
                await request("10");
                expect(await bondManagement.totalDonations(donor.address)).to.equal(cap);
            });
        }

        it("a redeemed bond keeps consuming capacity (donation was actually made)", async function () {
            const id = await request("10");
            await bondManagement.connect(donor).transferBond(id);
            await bondManagement.connect(beneficiary).redeemBond(id);
            expect(await bondManagement.getRemainingDonationCapacity(donor.address)).to.equal(0n);
        });
    });

    describe("Configurable donation cap (SEITD)", function () {
        it("defaults to 1000 bps (10%)", async function () {
            expect(await seitd.donationCapBps()).to.equal(1000n);
            expect(await seitd.getMaxDonationCapacity(donor.address)).to.equal(ethers.parseEther("10"));
            expect(await seitd.isUserEligible(donor.address, ethers.parseEther("10"))).to.equal(true);
            expect(await seitd.isUserEligible(donor.address, ethers.parseEther("10") + 1n)).to.equal(false);
        });

        it("owner can update it, emits DonationCapUpdated, and the new cap applies", async function () {
            await expect(seitd.connect(owner).setDonationCap(2500))
                .to.emit(seitd, "DonationCapUpdated").withArgs(1000, 2500);
            expect(await seitd.donationCapBps()).to.equal(2500n);
            expect(await seitd.getMaxDonationCapacity(donor.address)).to.equal(ethers.parseEther("25"));
            expect(await seitd.isUserEligible(donor.address, ethers.parseEther("25"))).to.equal(true);
            expect(await seitd.isUserEligible(donor.address, ethers.parseEther("26"))).to.equal(false);
        });

        it("is owner-only", async function () {
            await expect(seitd.connect(donor).setDonationCap(500)).to.be.revertedWith("Access denied");
            await expect(seitd.connect(stranger).setDonationCap(500)).to.be.revertedWith("Access denied");
        });

        it("enforces 0 < bps <= 10_000", async function () {
            await expect(seitd.connect(owner).setDonationCap(0)).to.be.revertedWith("Invalid cap");
            await expect(seitd.connect(owner).setDonationCap(10_001)).to.be.revertedWith("Invalid cap");
            await seitd.connect(owner).setDonationCap(1);
            expect(await seitd.getMaxDonationCapacity(donor.address)).to.equal(ethers.parseEther("0.01"));
            await seitd.connect(owner).setDonationCap(10_000);
            expect(await seitd.getMaxDonationCapacity(donor.address)).to.equal(ethers.parseEther("100"));
        });

        it("returns zero capacity for unapproved users", async function () {
            expect(await seitd.getMaxDonationCapacity(stranger.address)).to.equal(0n);
            expect(await seitd.isUserEligible(stranger.address, 1n)).to.equal(false);
        });
    });

    describe("KYC / SEITD store only a hash and a CID (documents live off-chain)", function () {
        it("KYC rejects a zero hash and an empty CID", async function () {
            const ZERO = ethers.ZeroHash;
            await expect(kycVerifier.connect(stranger).requestKYC(ZERO, FAKE_CID)).to.be.revertedWith("Hash empty");
            await expect(kycVerifier.connect(stranger).requestKYC(DOC_HASH, "")).to.be.revertedWith("CID empty");
            await expect(kycVerifier.connect(stranger).requestKYC(DOC_HASH, "x".repeat(129))).to.be.revertedWith("CID too long");
        });

        it("KYC stores the hash + CID, emits them, and update validates the same way", async function () {
            await expect(kycVerifier.connect(stranger).requestKYC(DOC_HASH, FAKE_CID))
                .to.emit(kycVerifier, "KYCRequested").withArgs(stranger.address, DOC_HASH, FAKE_CID);
            const rec = await kycVerifier.kycRecordsMap(stranger.address);
            expect(rec.documentHash).to.equal(DOC_HASH);
            expect(rec.ipfsCid).to.equal(FAKE_CID);

            await expect(kycVerifier.connect(stranger).updateKYCDetails(ethers.ZeroHash, FAKE_CID_2)).to.be.revertedWith("Hash empty");
            await expect(kycVerifier.connect(stranger).updateKYCDetails(DOC_HASH_2, "")).to.be.revertedWith("CID empty");
            await kycVerifier.connect(stranger).updateKYCDetails(DOC_HASH_2, FAKE_CID_2);
            const upd = await kycVerifier.kycRecordsMap(stranger.address);
            expect(upd.documentHash).to.equal(DOC_HASH_2);
            expect(upd.ipfsCid).to.equal(FAKE_CID_2);
        });

        it("SEITD rejects a zero hash and an empty CID but still validates income", async function () {
            const income = ethers.parseEther("100");
            await expect(seitd.connect(stranger).requestApproval(ethers.ZeroHash, FAKE_CID, income)).to.be.revertedWith("Hash empty");
            await expect(seitd.connect(stranger).requestApproval(DOC_HASH, "", income)).to.be.revertedWith("CID empty");
            await expect(seitd.connect(stranger).requestApproval(DOC_HASH, FAKE_CID, 1n)).to.be.revertedWith("Income too low");
        });

        it("SEITD stores the hash + CID, emits them, and update validates the same way", async function () {
            const income = ethers.parseEther("100");
            await expect(seitd.connect(stranger).requestApproval(DOC_HASH, FAKE_CID, income))
                .to.emit(seitd, "ApprovalRequested").withArgs(stranger.address, income, DOC_HASH, FAKE_CID);
            const rec = await seitd.approvalRecordsMap(stranger.address);
            expect(rec.documentHash).to.equal(DOC_HASH);
            expect(rec.ipfsCid).to.equal(FAKE_CID);
            expect(rec.netIncome).to.equal(income);

            await expect(seitd.connect(stranger).updateApprovalDetails(ethers.ZeroHash, FAKE_CID_2, income)).to.be.revertedWith("Hash empty");
            await expect(seitd.connect(stranger).updateApprovalDetails(DOC_HASH_2, "", income)).to.be.revertedWith("CID empty");
            await seitd.connect(stranger).updateApprovalDetails(DOC_HASH_2, FAKE_CID_2, income);
            const upd = await seitd.approvalRecordsMap(stranger.address);
            expect(upd.documentHash).to.equal(DOC_HASH_2);
            expect(upd.ipfsCid).to.equal(FAKE_CID_2);
        });
    });
});
