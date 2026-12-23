// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./BondManagement.sol";
import "./UserRegistry.sol";
import "./KYCVerifier.sol";
import "./SEITD.sol";
import "./Issuer.sol";
import "./BondConstants.sol";

/// @dev Echidna cheat-code interface (HEVM). Only available under Echidna, not on Hardhat.
interface IHevm {
    function warp(uint256 newTimestamp) external;
}

/// @notice Registered beneficiary that the fuzzing harness controls (the harness itself is the donor).
/// @dev BondManagement.redeemBond requires msg.sender == beneficiary, so redemption must come from here.
contract EchidnaBeneficiary {
    constructor(UserRegistryContract registry) {
        registry.registerUser("Beneficiary", "EchidnaParty");
    }

    function redeem(BondManagementContract bm, uint bondId) external {
        bm.redeemBond(bondId);
    }

    receive() external payable {}
}

/// @notice Holder of an admin role (KYCAdmin or SEITDAdmin). Approvals are role-gated, and a UserRegistry
///         user has exactly one role, so the harness (owner + donor) cannot approve its own requests.
contract EchidnaAdmin {
    function approveKYC(KYCVerifierContract kyc, address user) external {
        kyc.approveKYC(user);
    }

    function approveApproval(SEITDContract seitd, address user) external {
        seitd.approveApproval(user);
    }
}

/// @title Echidna Fuzzing Test for Bond Management System
/// @notice Tests invariants and properties using Echidna fuzzer
/// @dev Run with: echidna contracts/EchidnaTestBondManagement.sol --contract EchidnaTestBondManagement --config echidna.yaml
contract EchidnaTestBondManagement {
    BondManagementContract public bondManagement;
    UserRegistryContract public userRegistry;
    KYCVerifierContract public kycVerifier;
    SEITDContract public seitd;
    IssuerContract public issuer;
    
    /// @dev Echidna's HEVM cheat-code address
    IHevm private constant hevm = IHevm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    EchidnaBeneficiary public beneficiaryActor;
    address public testBeneficiary;

    uint public totalBondsCreated;
    uint public totalBondsTransferred;
    uint public totalBondsRedeemed;
    uint public totalBondsRefunded;

    /// @dev Ghost state: how many refunds (cancel or reclaim) SUCCEEDED per bond. Must never exceed 1.
    mapping(uint bondId => uint count) public refundSuccessCount;

    /// @dev Ghost state for INV15: was the bond already transferred when its refund succeeded?
    mapping(uint bondId => bool transferred) public transferredAtRefund;

    /// @dev Ghost state for INV15: set if transferBond ever succeeds on a bond that was already refunded
    bool public transferSucceededAfterRefund;

    EchidnaAdmin public kycAdminActor;
    EchidnaAdmin public seitdAdminActor;
    
    constructor() payable {
        // Deploy contracts
        userRegistry = new UserRegistryContract();
        kycVerifier = new KYCVerifierContract(address(userRegistry));
        seitd = new SEITDContract(address(userRegistry));
        issuer = new IssuerContract(
            address(userRegistry),
            address(kycVerifier),
            address(seitd)
        );
        bondManagement = new BondManagementContract(
            address(userRegistry),
            address(kycVerifier),
            address(seitd),
            address(issuer)
        );
        
        issuer.setBondManagementContract(address(bondManagement));
        
        // This harness contract IS the donor (Echidna cannot impersonate other senders inside the
        // constructor) and the owner of every contract. Approvals are role-gated (KYCAdmin / SEITDAdmin),
        // so they are made by two separate admin actors that the harness assigns roles to.
        // NOTE: the donor must be registered in UserRegistry or every requestBond reverts with
        // "Not valid donor" and all invariants pass vacuously.
        userRegistry.registerUser("IndividualDonor", "EchidnaDonor");

        // Registered beneficiary controlled by the harness (needed for redeemBond)
        beneficiaryActor = new EchidnaBeneficiary(userRegistry);
        testBeneficiary = address(beneficiaryActor);

        // Off-chain documents: only a hash and a CID are stored on-chain
        kycAdminActor = new EchidnaAdmin();
        seitdAdminActor = new EchidnaAdmin();
        userRegistry.assignPrivilegedRole(address(kycAdminActor), "KYCAdmin", "EchidnaKYCAdmin");
        userRegistry.assignPrivilegedRole(address(seitdAdminActor), "SEITDAdmin", "EchidnaSEITDAdmin");

        kycVerifier.requestKYC(keccak256("EchidnaDonorKYC"), "bafyechidnadonorkyc");
        kycAdminActor.approveKYC(kycVerifier, address(this));

        // 100 ETH net income => 10 ETH donation capacity at the default 10% cap
        seitd.requestApproval(keccak256("EchidnaDonorITR"), "bafyechidnadonoritr", 100 ether);
        seitdAdminActor.approveApproval(seitd, address(this));
    }

    //=============================================================================
    // INVARIANT TESTS - Must always return true
    //=============================================================================
    
    /// @notice INV1: Total bonds in BondManagement must match Issuer
    function echidna_bond_count_consistency() public view returns (bool) {
        return bondManagement.getBondCount() == issuer.getBondCount();
    }
    
    /// @notice INV2: Redeemed bonds must have been transferred first
    function echidna_redemption_requires_transfer() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        
        for (uint i = 0; i < bondCount && i < 50; i++) { // Limit to prevent gas issues
            (, , , , , bool isTransferred, bool isRedeemed, , , ) = bondManagement.getBond(i);
            if (isRedeemed && !isTransferred) {
                return false; // Found violation!
            }
        }
        return true;
    }
    
    /// @notice INV3: Donor total donations must not exceed SEITD limit
    function echidna_seitd_limit_enforcement() public view returns (bool) {
        uint donorTotal = bondManagement.totalDonations(address(this));
        uint donorMax = seitd.getMaxDonationCapacity(address(this));
        
        return donorTotal <= donorMax;
    }
    
    /// @notice INV4: Bond amounts must be >= minimum
    function echidna_minimum_bond_amount() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        uint minAmount = bondManagement.MIN_BOND_AMOUNT();
        
        for (uint i = 0; i < bondCount && i < 50; i++) {
            (, , uint amount, , , , , , , ) = bondManagement.getBond(i);
            if (amount < minAmount) {
                return false;
            }
        }
        return true;
    }
    
    /// @notice INV5: Bond ID must match array index
    function echidna_bond_id_consistency() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        
        for (uint i = 0; i < bondCount && i < 50; i++) {
            (uint id, , , , , , , , , ) = bondManagement.getBond(i);
            if (id != i) {
                return false; // Bond ID mismatch!
            }
        }
        return true;
    }
    
    /// @notice INV6: Transfer count must not exceed creation count
    function echidna_transfer_count_valid() public view returns (bool) {
        return totalBondsTransferred <= totalBondsCreated;
    }
    
    /// @notice INV7: Redemption count must not exceed transfer count
    function echidna_redemption_count_valid() public view returns (bool) {
        return totalBondsRedeemed <= totalBondsTransferred;
    }
    
    /// @notice INV8: Bond addresses must not be zero
    function echidna_valid_addresses() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        
        for (uint i = 0; i < bondCount && i < 50; i++) {
            (, , , address donor, address beneficiary, , , , , ) = bondManagement.getBond(i);
            if (donor == address(0) || beneficiary == address(0)) {
                return false;
            }
        }
        return true;
    }
    
    /// @notice INV9: Contract balance must cover all outstanding (not redeemed, not refunded) bonds
    function echidna_sufficient_balance() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        uint totalUnredeemed = 0;
        
        for (uint i = 0; i < bondCount && i < 50; i++) {
            (, , uint amount, , , , bool isRedeemed, , bool isRefunded, ) = bondManagement.getBond(i);
            if (!isRedeemed && !isRefunded) {
                totalUnredeemed += amount;
            }
        }
        
        return address(issuer).balance >= totalUnredeemed;
    }
    
    /// @notice INV10: No double redemption
    function echidna_no_double_redemption() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        
        for (uint i = 0; i < bondCount && i < 50; i++) {
            (, , , , , , bool isRedeemed, bool isDisbursed, , ) = bondManagement.getBond(i);
            // If redeemed, must be disbursed (atomic operation)
            if (isRedeemed && !isDisbursed) {
                return false;
            }
        }
        return true;
    }
    
    //=============================================================================
    // REFUND / CANCEL INVARIANTS
    //=============================================================================

    /// @notice INV11: No double refund - at most one refund (cancel OR reclaim) ever succeeds per bond,
    ///         and the on-chain refunded flag agrees with the ghost counter
    function echidna_no_double_refund() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        for (uint i = 0; i < bondCount; i++) {
            uint c = refundSuccessCount[i];
            if (c > 1) return false;
            (, , , , , , , , bool isRefunded, ) = bondManagement.getBond(i);
            if (isRefunded != (c == 1)) return false;
        }
        return true;
    }

    /// @notice INV12: A bond is never both redeemed and refunded (nor disbursed and refunded)
    function echidna_never_redeemed_and_refunded() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        for (uint i = 0; i < bondCount; i++) {
            (, , , , , , bool isRedeemed, bool isDisbursed, bool isRefunded, ) = bondManagement.getBond(i);
            if (isRefunded && (isRedeemed || isDisbursed)) return false;
        }
        return true;
    }

    /// @notice INV13: Escrow balance equals the sum of the amounts of bonds that are neither redeemed nor
    ///         refunded. Issuer holds exactly that amount (and tracks it in totalAmount); BondManagement
    ///         is a pass-through and must hold nothing.
    /// @dev Iterates ALL bonds (no cap) - equality would be falsely broken by skipping any.
    function echidna_balance_equals_outstanding() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        uint outstanding = 0;
        for (uint i = 0; i < bondCount; i++) {
            (, , uint amount, , , , bool isRedeemed, , bool isRefunded, ) = bondManagement.getBond(i);
            if (!isRedeemed && !isRefunded) {
                outstanding += amount;
            }
        }
        return address(issuer).balance == outstanding
            && issuer.totalAmount() == outstanding
            && address(bondManagement).balance == 0;
    }

    /// @notice INV14: totalDonations(donor) equals the sum of the amounts of non-refunded bonds, so a
    ///         refund restores exactly the donor's SEITD capacity (no more, no less)
    function echidna_donations_match_unrefunded_bonds() public view returns (bool) {
        uint bondCount = bondManagement.getBondCount();
        uint sum = 0;
        for (uint i = 0; i < bondCount; i++) {
            (, , uint amount, , , , , , bool isRefunded, ) = bondManagement.getBond(i);
            if (!isRefunded) sum += amount;
        }
        return bondManagement.totalDonations(address(this)) == sum;
    }

    /// @notice INV15: A refunded bond is never transferred after its refund. transferBond never succeeds
    ///         on an already-refunded bond, and a refunded bond that shows isTransfered was transferred
    ///         BEFORE the refund (only possible for a reclaimed bond, never a cancelled one).
    function echidna_refunded_never_transferred_after_refund() public view returns (bool) {
        if (transferSucceededAfterRefund) return false;
        uint bondCount = bondManagement.getBondCount();
        for (uint i = 0; i < bondCount; i++) {
            (, , , , , bool isTransferred, , , bool isRefunded, ) = bondManagement.getBond(i);
            if (isRefunded && isTransferred && !transferredAtRefund[i]) return false;
        }
        return true;
    }

    //=============================================================================
    // FUZZ ACTIONS - Echidna will call these with random inputs
    //=============================================================================
    
    /// @notice Action: Request bond with bounded amount
    function requestBond(uint96 amount) public payable {
        // Bound amount: 0.01 ETH to 10 ETH
        if (amount < 0.01 ether) amount = 0.01 ether;
        if (amount > 10 ether) amount = 10 ether;
        
        try bondManagement.requestBond{value: amount}(testBeneficiary) {
            totalBondsCreated++;
        } catch {
            // Expected to fail if limits exceeded
        }
    }
    
    /// @notice Action: Transfer random bond
    function transferBond(uint8 bondIndex) public {
        uint bondCount = bondManagement.getBondCount();
        if (bondCount == 0) return;
        
        uint bondId = uint(bondIndex) % bondCount;
        (, , , , , , , , bool refundedBefore, ) = bondManagement.getBond(bondId);

        try bondManagement.transferBond(bondId) {
            totalBondsTransferred++;
            if (refundedBefore) transferSucceededAfterRefund = true;
        } catch {
            // Expected to fail if unauthorized or already transferred
        }
    }
    
    /// @notice Action: Redeem random bond
    function redeemBond(uint8 bondIndex) public {
        uint bondCount = bondManagement.getBondCount();
        if (bondCount == 0) return;
        
        uint bondId = uint(bondIndex) % bondCount;
        
        try beneficiaryActor.redeem(bondManagement, bondId) {
            totalBondsRedeemed++;
        } catch {
            // Expected to fail if not transferred or already redeemed
        }
    }
    
    /// @notice Action: Donor cancels a random bond (only valid before transfer)
    function cancelBond(uint8 bondIndex) public {
        uint bondCount = bondManagement.getBondCount();
        if (bondCount == 0) return;

        uint bondId = uint(bondIndex) % bondCount;

        (, , , , , bool transferredBefore, , , , ) = bondManagement.getBond(bondId);

        try bondManagement.cancelBond(bondId) {
            transferredAtRefund[bondId] = transferredBefore;
            refundSuccessCount[bondId]++;
            totalBondsRefunded++;
        } catch {
            // Expected to fail if transferred, already refunded, or not the donor
        }
    }

    /// @notice Action: Donor reclaims a random bond; optionally warps time past the validity window first
    /// @dev hevm.warp only moves forward, so earlier redemptions in a sequence stay reachable
    function reclaimExpiredBond(uint8 bondIndex, bool warpToExpiry) public {
        uint bondCount = bondManagement.getBondCount();
        if (bondCount == 0) return;

        uint bondId = uint(bondIndex) % bondCount;

        if (warpToExpiry) {
            (, , , , , , , , , uint issueDate) = bondManagement.getBond(bondId);
            uint expiry = issueDate + BOND_VALIDITY_PERIOD + 1;
            if (block.timestamp < expiry) {
                hevm.warp(expiry);
            }
        }

        (, , , , , bool transferredBefore, , , , ) = bondManagement.getBond(bondId);

        try bondManagement.reclaimExpiredBond(bondId) {
            transferredAtRefund[bondId] = transferredBefore;
            refundSuccessCount[bondId]++;
            totalBondsRefunded++;
        } catch {
            // Expected to fail if not expired, redeemed, already refunded, or not the donor
        }
    }

    /// @notice Action: Try edge case amounts
    function requestBondEdgeCase(uint8 scenario) public payable {
        uint amount;
        
        if (scenario % 4 == 0) {
            amount = bondManagement.MIN_BOND_AMOUNT(); // Exact minimum
        } else if (scenario % 4 == 1) {
            amount = bondManagement.MIN_BOND_AMOUNT() - 1; // Below minimum (should fail)
        } else if (scenario % 4 == 2) {
            amount = 1 ether; // Standard amount
        } else {
            amount = 1 wei; // Dust (should fail)
        }
        
        try bondManagement.requestBond{value: amount}(testBeneficiary) {
            totalBondsCreated++;
        } catch {
            // Expected for invalid amounts
        }
    }
    
    // Receive ETH for testing
    receive() external payable {}
}
