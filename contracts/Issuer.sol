// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import "./UserRegistry.sol";
import "./KYCVerifier.sol";
import "./SEITD.sol";
import "./BondConstants.sol";

/// @title Government Issuer Contract for Political Donation Bonds
/// @author Political Donation Bond Research Team
/// @notice Manages bond issuance, transfer, redemption, and disbursement
/// @dev Implements CEI pattern and reentrancy protection for secure fund management
contract IssuerContract {
    /// @notice Total amount currently held in bonds
    uint public totalAmount;

    /// @notice User registry contract reference
    UserRegistryContract public immutable userRegistryContract;
    
    /// @notice KYC verifier contract reference
    KYCVerifierContract public immutable kycVerifierContract;
    
    /// @notice SEITD contract reference
    SEITDContract public immutable seitdContract;

    /// @notice Contract owner address
    address public immutable owner;
    
    /// @notice Bond management contract address
    address public bondManagementContract;

    /// @dev Reentrancy guard constants
    uint private constant _NOT_ENTERED = 1;
    uint private constant _ENTERED = 2;
    
    /// @dev Current reentrancy status
    uint private _status;

    /// @notice Initializes the issuer contract with external contract references
    /// @dev Sets owner and initializes reentrancy guard
    /// @param _UserRegistryContractAddress Address of user registry contract
    /// @param _KYCVerifierContractAddress Address of KYC verifier contract
    /// @param _SEITDContractAddress Address of SEITD contract
    constructor(address _UserRegistryContractAddress, address _KYCVerifierContractAddress, address _SEITDContractAddress) payable {
        require(_UserRegistryContractAddress != address(0), "Invalid UserRegistry address");
        require(_KYCVerifierContractAddress != address(0), "Invalid KYCVerifier address");
        require(_SEITDContractAddress != address(0), "Invalid SEITD address");

        userRegistryContract = UserRegistryContract(_UserRegistryContractAddress);
        kycVerifierContract = KYCVerifierContract(_KYCVerifierContractAddress);
        seitdContract = SEITDContract(_SEITDContractAddress);
        owner = msg.sender;
        _status = _NOT_ENTERED;
        
        emit ContractDeployed(msg.sender);
    }

    /// @notice Restricts function access to contract owner only
    /// @dev Reverts if caller is not the owner
    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    /// @notice Restricts function access to bond management contract only
    /// @dev Reverts if caller is not the bond management contract
    modifier onlyBondManagement() {
        require(msg.sender == bondManagementContract, "Only BondManagement");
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

    /// @dev Struct representing a bond with optimized field packing
    struct BondRequest {
        uint id;            // Bond ID
        uint amount;        // Bond amount
        uint issueDate;     // Timestamp of creation
        address donor;      // Donor's address
        address owner;      // Current owner's address
        bool isRedeemed;    // Redemption status
        bool isTransfered;  // Transfer status
        bool isDisbursed;   // Disbursement status
        bool isRefunded;    // Refund status (expired or cancelled bond returned to donor)
    }

    /// @notice Array of all bond requests
    BondRequest[] public bonds;

    /// @notice Track total donations per donor
    mapping(address donor => uint totalDonated) public totalDonations;

    /// @notice Emitted when contract is deployed
    /// @param owner The address of the contract owner
    event ContractDeployed(address indexed owner);
    
    /// @notice Emitted when bond management contract is set
    /// @param bondManagementContract The address of the bond management contract
    /// @param setBy The admin who set the contract
    event BondManagementContractSet(address indexed bondManagementContract, address indexed setBy);
    
    /// @notice Emitted when a bond is requested
    /// @param bondId The bond ID
    /// @param requester The requester's address
    /// @param amount The bond amount in wei
    event BondRequested(uint indexed bondId, address indexed requester, uint amount);
    
    /// @notice Emitted when a bond is transferred
    /// @param bondId The bond ID
    /// @param newOwner The new owner's address
    event BondTransferred(uint indexed bondId, address indexed newOwner);
    
    /// @notice Emitted when a bond is redeemed
    /// @param bondId The bond ID
    event BondRedeemed(uint indexed bondId);
    
    /// @notice Emitted when a bond is disbursed
    /// @param bondId The bond ID
    /// @param amount The disbursed amount in wei
    event BondDisbursed(uint indexed bondId, uint amount);

    /// @notice Emitted when a bond is refunded to the bond management contract
    /// @param bondId The bond ID
    /// @param amount The refunded amount in wei
    event BondRefunded(uint indexed bondId, uint amount);

    /// @notice Set the bond management contract address
    /// @dev Can only be called once by owner
    /// @param _bondManagementContract The bond management contract address
    function setBondManagementContract(address _bondManagementContract) external payable onlyOwner {
        require(_bondManagementContract != address(0), "Invalid address");
        require(bondManagementContract == address(0), "Already set");
        bondManagementContract = _bondManagementContract;
        
        emit BondManagementContractSet(_bondManagementContract, msg.sender);
    }

    /// @notice Request a bond (called by BondManagement contract)
    /// @dev Implements CEI pattern with reentrancy protection
    function requestBond() external payable nonReentrant onlyBondManagement {
        require(msg.value > 0, "Amount must be > 0");

        // EFFECTS - Update state BEFORE any external calls
        uint bondId = bonds.length;
        
        bonds.push();
        BondRequest storage newBond = bonds[bondId];
        newBond.id = bondId;
        newBond.amount = msg.value;
        newBond.donor = msg.sender;
        newBond.owner = msg.sender;
        newBond.issueDate = block.timestamp;
        // booleans default to false
        
        totalAmount += msg.value;

        emit BondRequested(bondId, msg.sender, msg.value);
    }

    /// @notice Get total number of bonds
    /// @return uint The bond count
    function getBondCount() external view returns (uint) {
        return bonds.length;
    }

    /// @notice Get bond details by index
    /// @param _index The bond index
    /// @return amount The bond amount
    /// @return donor The donor's address
    /// @return owner The current owner's address
    /// @return isRedeemed Whether redeemed
    /// @return isTransfered Whether transferred
    /// @return isDisbursed Whether disbursed
    /// @return isRefunded Whether refunded
    /// @return issueDate The issue timestamp
    function getBond(uint _index) external view returns (uint, address, address, bool, bool, bool, bool, uint) {
        require(_index < bonds.length, "Invalid index");
        BondRequest storage bond = bonds[_index];
        return (
            bond.amount,
            bond.donor,
            bond.owner,
            bond.isRedeemed,
            bond.isTransfered,
            bond.isDisbursed,
            bond.isRefunded,
            bond.issueDate
        );
    }

    /// @notice Transfer bond to beneficiary (called by BondManagement contract)
    /// @param _index The bond index
    /// @param _beneficiary The beneficiary's address
    function transferBond(uint _index, address _beneficiary) external onlyBondManagement {
        require(_index < bonds.length, "Invalid index");
        require(_beneficiary != address(0), "Invalid address");
        
        // Cache storage pointer
        BondRequest storage bond = bonds[_index];
        require(!bond.isRefunded, "Bond refunded");
        require(!bond.isTransfered, "Already transferred");

        bond.owner = _beneficiary;
        bond.isTransfered = true;

        emit BondTransferred(_index, _beneficiary);
    }

    /// @notice Redeem a bond (called by BondManagement contract)
    /// @param _index The bond index
    function redeemBond(uint _index) external onlyBondManagement {
        require(_index < bonds.length, "Invalid index");
        
        // Cache storage pointer
        BondRequest storage bond = bonds[_index];
        uint issueDate = bond.issueDate;
        
        require(bond.isTransfered, "Not transferred");
        require(block.timestamp <= (issueDate + BOND_VALIDITY_PERIOD), "Bond expired");
        require(!bond.isRedeemed, "Already redeemed");
        require(!bond.isRefunded, "Already refunded");

        bond.isRedeemed = true;

        emit BondRedeemed(_index);
    }

    /// @notice Disburse bond funds to beneficiary (called by BondManagement contract)
    /// @dev Implements CEI pattern with reentrancy protection
    /// @param _index The bond index
    function disburse(uint _index) external payable nonReentrant onlyBondManagement {
        require(_index < bonds.length, "Invalid index");
        
        // Cache storage pointer and values
        BondRequest storage bond = bonds[_index];
        require(!bond.isDisbursed, "Already disbursed");
        require(bond.isRedeemed, "Not redeemed");
        require(!bond.isRefunded, "Already refunded");

        // EFFECTS - Update state BEFORE external calls
        uint amount = bond.amount;
        address recipient = bond.owner;

        totalAmount -= amount;
        bond.isDisbursed = true;

        emit BondDisbursed(_index, amount);

        // INTERACTIONS - External call LAST
        (bool success, ) = payable(recipient).call{value: amount}("");
        require(success, "Transfer failed");
    }

    /// @notice Refund an unredeemed bond to the bond management contract
    /// @dev Called by BondManagement for expired or cancelled bonds. `bond.owner` is always the
    ///      BondManagement address (the only caller of this contract), so funds flow
    ///      Issuer -> BondManagement -> donor. Implements CEI with reentrancy protection.
    /// @param _index The bond index
    function refund(uint _index) external nonReentrant onlyBondManagement {
        require(_index < bonds.length, "Invalid index");

        // Cache storage pointer and values
        BondRequest storage bond = bonds[_index];
        require(!bond.isRedeemed, "Already redeemed");
        require(!bond.isDisbursed, "Already disbursed");
        require(!bond.isRefunded, "Already refunded");

        // EFFECTS - Update state BEFORE external calls
        uint amount = bond.amount;
        address recipient = bond.owner;

        bond.isRefunded = true;
        totalAmount -= amount;

        emit BondRefunded(_index, amount);

        // INTERACTIONS - External call LAST
        (bool success, ) = payable(recipient).call{value: amount}("");
        require(success, "Transfer failed");
    }

    /// @notice Allows contract to receive ETH
    receive() external payable {}
}
