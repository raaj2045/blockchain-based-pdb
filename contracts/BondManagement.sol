// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./UserRegistry.sol";
import "./KYCVerifier.sol";
import "./SEITD.sol";
import "./Issuer.sol";
import "./BondConstants.sol";

/// @title Bond Management Contract for Political Donation Bonds
/// @author Political Donation Bond Research Team
/// @notice Manages the lifecycle of political donation bonds with privacy preservation
/// @dev Implements CEI pattern, reentrancy guards, and SEITD limit enforcement
contract BondManagementContract {

    /// @notice User registry contract for role validation
    UserRegistryContract public immutable userRegistryContract;
    
    /// @notice KYC verification contract
    KYCVerifierContract public immutable kycVerifierContract;
    
    /// @notice SEITD contract for donation limit enforcement
    SEITDContract public immutable seitdContract;
    
    /// @notice Government issuer contract managing bond lifecycle
    IssuerContract public immutable issuerContract;

    /// @notice Contract owner address
    address public immutable owner;

    /// @notice Minimum bond amount to prevent spam (0.00000001 ETH)
    uint public constant MIN_BOND_AMOUNT = 0.00000001 ether;

    /// @dev Reentrancy guard constants
    uint private constant _NOT_ENTERED = 1;
    uint private constant _ENTERED = 2;
    
    /// @dev Current reentrancy status
    uint private _status;

    /// @notice Emitted when contract is deployed
    /// @param owner The address of the contract owner
    event ContractDeployed(address indexed owner);

    /// @notice Emitted when a bond is requested
    /// @param bondId The bond management contract bond ID
    /// @param issuerBondId The issuer contract bond ID
    /// @param donor The donor's address
    /// @param amount The bond amount in wei
    event BondRequested(uint indexed bondId, uint indexed issuerBondId, address indexed donor, uint amount);
    
    /// @notice Emitted when a bond is transferred
    /// @param bondId The bond ID
    /// @param beneficiary The beneficiary's address
    event BondTransferred(uint indexed bondId, address indexed beneficiary);
    
    /// @notice Emitted when a bond is redeemed
    /// @param bondId The bond ID
    event BondRedeemed(uint indexed bondId);
    
    /// @notice Emitted when a bond is disbursed
    /// @param bondId The bond ID
    /// @param beneficiary The beneficiary's address
    /// @param amount The disbursed amount in wei
    event BondDisbursed(uint indexed bondId, address indexed beneficiary, uint amount);

    /// @notice Emitted when a donor reclaims an expired, unredeemed bond
    /// @param bondId The bond ID
    /// @param donor The donor who received the refund
    /// @param amount The refunded amount in wei
    event BondReclaimed(uint indexed bondId, address indexed donor, uint amount);

    /// @notice Emitted when a donor cancels a bond before transferring it
    /// @param bondId The bond ID
    /// @param donor The donor who received the refund
    /// @param amount The refunded amount in wei
    event BondCancelled(uint indexed bondId, address indexed donor, uint amount);

    /// @dev Struct representing a bond request with optimized field packing
    struct BondRequest {
        uint id;                // Bond ID in this contract
        uint issuerBondId;      // Bond ID in issuer contract
        uint amount;            // Bond amount
        uint issueDate;         // Timestamp of bond creation
        address donor;          // Donor's address
        address beneficiary;    // Beneficiary's address
        bool isTransfered;      // Transfer status
        bool isRedeemed;        // Redemption status
        bool isDisbursed;       // Disbursement status
        bool isRefunded;        // Refund status (reclaimed after expiry or cancelled)
    }

    /// @notice Array of all bond requests
    BondRequest[] public bonds;

    /// @notice Track total donations per donor to enforce SEITD limits
    mapping(address donor => uint totalDonated) public totalDonations;

    /// @dev Mapping from donor to their bond IDs
    mapping(address donor => uint[] bondIds) private _donorBonds;

    /// @dev Mapping from beneficiary to their bond IDs
    mapping(address beneficiary => uint[] bondIds) private _beneficiaryBonds;

    /// @dev Mapping from issuer bond ID to bond management bond ID
    mapping(uint issuerBondId => uint bondManagementBondId) private _issuerBondIdToBondId;

    /// @notice Restricts function access to contract owner only
    /// @dev Reverts if caller is not the owner
    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    /// @notice Prevents reentrancy attacks
    /// @dev Uses state variable to track execution status
    modifier nonReentrant() {
        require(_status != _ENTERED, "Reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    /// @notice Initializes the bond management contract
    /// @dev Links to external contracts and sets owner
    /// @param _UserRegistryContractAddress Address of user registry contract
    /// @param _KYCVerifierContractAddress Address of KYC verifier contract
    /// @param _SEITDContractAddress Address of SEITD contract
    /// @param _IssuerContractAddress Address of issuer contract
    constructor(
        address _UserRegistryContractAddress,
        address _KYCVerifierContractAddress,
        address _SEITDContractAddress,
        address _IssuerContractAddress
    ) payable {
        require(_UserRegistryContractAddress != address(0), "Invalid UserRegistry");
        require(_KYCVerifierContractAddress != address(0), "Invalid KYCVerifier");
        require(_SEITDContractAddress != address(0), "Invalid SEITD");
        require(_IssuerContractAddress != address(0), "Invalid Issuer");

        userRegistryContract = UserRegistryContract(_UserRegistryContractAddress);
        kycVerifierContract = KYCVerifierContract(_KYCVerifierContractAddress);
        seitdContract = SEITDContract(_SEITDContractAddress);
        issuerContract = IssuerContract(payable(_IssuerContractAddress));
        owner = msg.sender;
        _status = _NOT_ENTERED;
        
        emit ContractDeployed(msg.sender);
    }

    /// @notice Request a bond with beneficiary address
    /// @dev Implements CEI pattern and validates all requirements before state changes
    /// @param _beneficiary The address of the political beneficiary
    /// @return bondId The ID of the created bond
    function requestBond(address _beneficiary) external payable nonReentrant returns (uint bondId) {
        // CHECKS - All validation first
        require(msg.value >= MIN_BOND_AMOUNT, "Amount too low");

        // Cache values and storage reads
        uint newTotalDonation = totalDonations[msg.sender] + msg.value;
        bondId = bonds.length;
        uint issuerBondId = issuerContract.getBondCount();

        // External view calls for validation (read-only, safe)
        require(userRegistryContract.isValidDonor(msg.sender), "Not valid donor");
        require(kycVerifierContract.isKYCVerified(msg.sender), "KYC not verified");
        require(userRegistryContract.isValidBeneficiary(_beneficiary), "Invalid beneficiary");
        require(
            seitdContract.isUserEligible(msg.sender, newTotalDonation),
            "Exceeds SEITD limit"
        );

        // EFFECTS - Update state before external calls (optimized struct assignment)
        bonds.push();
        BondRequest storage newBond = bonds[bondId];
        newBond.id = bondId;
        newBond.issuerBondId = issuerBondId;
        newBond.amount = msg.value;
        newBond.issueDate = block.timestamp;
        newBond.donor = msg.sender;
        newBond.beneficiary = _beneficiary;
        // booleans default to false, no need to set

        totalDonations[msg.sender] = newTotalDonation;
        _donorBonds[msg.sender].push(bondId);
        _beneficiaryBonds[_beneficiary].push(bondId);
        _issuerBondIdToBondId[issuerBondId] = bondId;

        emit BondRequested(bondId, issuerBondId, msg.sender, msg.value);

        // INTERACTIONS - External state-changing call last
        issuerContract.requestBond{value: msg.value}();
    }

    /// @notice Transfer bond ownership from donor to this contract
    /// @dev Donor authorizes the transfer, issuer executes it
    /// @param _bondId The ID of the bond to transfer
    function transferBond(uint _bondId) external {
        // CHECKS - Cache storage reads
        require(_bondId < bonds.length, "Invalid bond ID");
        BondRequest storage bond = bonds[_bondId];
        require(msg.sender == bond.donor, "Not bond donor");
        require(!bond.isRefunded, "Bond refunded");
        require(!bond.isTransfered, "Already transferred");

        // EFFECTS - Update state before external call
        bond.isTransfered = true;
        emit BondTransferred(_bondId, bond.beneficiary);

        // INTERACTIONS - External call last
        issuerContract.transferBond(bond.issuerBondId, address(this));
    }

    /// @notice Redeem and disburse bond in single atomic operation
    /// @dev Maintains privacy by forwarding funds through this contract
    /// @param _bondId The ID of the bond to redeem
    function redeemBond(uint _bondId) external nonReentrant {
        require(_bondId < bonds.length, "Invalid bond ID");
        BondRequest storage bond = bonds[_bondId];

        // CHECKS - Cache storage reads
        address beneficiary = bond.beneficiary;
        uint amount = bond.amount;
        uint issueDate = bond.issueDate;
        
        require(msg.sender == beneficiary, "Not beneficiary");
        require(!bond.isRefunded, "Already refunded");
        require(bond.isTransfered, "Not transferred");
        require(!bond.isRedeemed, "Already redeemed");
        require(block.timestamp <= (issueDate + BOND_VALIDITY_PERIOD), "Bond expired");

        // EFFECTS - Update state BEFORE external calls
        bond.isRedeemed = true;
        bond.isDisbursed = true;

        emit BondRedeemed(_bondId);
        emit BondDisbursed(_bondId, beneficiary, amount);

        // INTERACTIONS - External calls LAST
        // Redeem and disburse from issuer contract to this contract
        issuerContract.redeemBond(bond.issuerBondId);
        issuerContract.disburse(bond.issuerBondId);

        // Forward funds to beneficiary (privacy: issuer doesn't see beneficiary)
        (bool success, ) = payable(beneficiary).call{value: amount}("");
        require(success, "Transfer failed");
    }

    /// @notice Reclaim the funds of an expired bond that was never redeemed
    /// @dev Donor only. Restores the donor's SEITD donation capacity. Refund path:
    ///      Issuer -> BondManagement -> donor.
    /// @param _bondId The ID of the bond to reclaim
    function reclaimExpiredBond(uint _bondId) external nonReentrant {
        require(_bondId < bonds.length, "Invalid bond ID");
        BondRequest storage bond = bonds[_bondId];

        // CHECKS
        require(msg.sender == bond.donor, "Not bond donor");
        require(!bond.isRedeemed, "Already redeemed");
        require(!bond.isRefunded, "Already refunded");
        require(block.timestamp > bond.issueDate + BOND_VALIDITY_PERIOD, "Bond not expired");

        _refund(_bondId, bond, false);
    }

    /// @notice Cancel a bond before it has been transferred to the beneficiary
    /// @dev Donor only. Restores the donor's SEITD donation capacity. Refund path:
    ///      Issuer -> BondManagement -> donor.
    /// @param _bondId The ID of the bond to cancel
    function cancelBond(uint _bondId) external nonReentrant {
        require(_bondId < bonds.length, "Invalid bond ID");
        BondRequest storage bond = bonds[_bondId];

        // CHECKS
        require(msg.sender == bond.donor, "Not bond donor");
        require(!bond.isTransfered, "Already transferred");
        require(!bond.isRefunded, "Already refunded");

        _refund(_bondId, bond, true);
    }

    /// @dev Shared refund path for reclaimExpiredBond and cancelBond. Callers must have
    ///      validated all preconditions and hold the reentrancy lock.
    /// @param _bondId The bond ID
    /// @param bond Storage pointer to the bond
    /// @param _cancelled True emits BondCancelled, false emits BondReclaimed
    function _refund(uint _bondId, BondRequest storage bond, bool _cancelled) private {
        // Cache storage reads
        address donor = bond.donor;
        uint amount = bond.amount;
        uint issuerBondId = bond.issuerBondId;

        // EFFECTS - Update state BEFORE external calls
        bond.isRefunded = true;
        totalDonations[donor] -= amount;

        if (_cancelled) {
            emit BondCancelled(_bondId, donor, amount);
        } else {
            emit BondReclaimed(_bondId, donor, amount);
        }

        // INTERACTIONS - External calls LAST
        // Issuer sends funds to this contract (bond.owner), then we forward to the donor
        issuerContract.refund(issuerBondId);

        (bool success, ) = payable(donor).call{value: amount}("");
        require(success, "Transfer failed");
    }

    /// @notice Get total number of bonds
    /// @return uint The total bond count
    function getBondCount() external view returns (uint) {
        return bonds.length;
    }

    /// @notice Get bond details by ID
    /// @dev Returns all bond information
    /// @param _bondId The bond ID to query
    /// @return id The bond ID
    /// @return issuerBondId The issuer contract bond ID
    /// @return amount The bond amount in wei
    /// @return donor The donor's address
    /// @return beneficiary The beneficiary's address
    /// @return isTransfered Whether the bond has been transferred
    /// @return isRedeemed Whether the bond has been redeemed
    /// @return isDisbursed Whether the bond has been disbursed
    /// @return isRefunded Whether the bond has been refunded (reclaimed or cancelled)
    /// @return issueDate The timestamp when the bond was issued
    function getBond(uint _bondId) external view returns (
        uint id,
        uint issuerBondId,
        uint amount,
        address donor,
        address beneficiary,
        bool isTransfered,
        bool isRedeemed,
        bool isDisbursed,
        bool isRefunded,
        uint issueDate
    ) {
        require(_bondId < bonds.length, "Invalid bond ID");
        BondRequest storage bond = bonds[_bondId];
        return (
            bond.id,
            bond.issuerBondId,
            bond.amount,
            bond.donor,
            bond.beneficiary,
            bond.isTransfered,
            bond.isRedeemed,
            bond.isDisbursed,
            bond.isRefunded,
            bond.issueDate
        );
    }

    /// @notice Get all bond IDs for a specific donor
    /// @param _donor The donor's address
    /// @return uint[] Array of bond IDs
    function getDonorBonds(address _donor) external view returns (uint[] memory) {
        return _donorBonds[_donor];
    }

    /// @notice Get all bond IDs for a specific beneficiary
    /// @param _beneficiary The beneficiary's address
    /// @return uint[] Array of bond IDs
    function getBeneficiaryBonds(address _beneficiary) external view returns (uint[] memory) {
        return _beneficiaryBonds[_beneficiary];
    }

    /// @notice Get bond management bond ID from issuer bond ID
    /// @param _issuerBondId The issuer contract bond ID
    /// @return uint The corresponding bond management bond ID
    function getBondIdByIssuerBondId(uint _issuerBondId) external view returns (uint) {
        return _issuerBondIdToBondId[_issuerBondId];
    }

    /// @notice Get remaining donation capacity for a donor
    /// @dev Calculates how much more a donor can donate
    /// @param _donor The donor's address
    /// @return uint The remaining donation capacity in wei
    function getRemainingDonationCapacity(address _donor) external view returns (uint) {
        uint maxCapacity = seitdContract.getMaxDonationCapacity(_donor);
        uint donated = totalDonations[_donor];

        if (donated >= maxCapacity) {
            return 0;
        }

        return maxCapacity - donated;
    }

    /// @notice Allows contract to receive ETH for bond redemptions
    /// @dev Required for receiving funds from issuer contract
    receive() external payable {}
}
