// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {UserRegistryContract} from "./UserRegistry.sol";

/// @title SEITD (IT Department and SEBI) Approval Contract
/// @author Political Donation Bond Research Team
/// @notice Manages income verification and donation limit enforcement
/// @dev Implements two-step ownership transfer and income-based donation caps.
///      Approve / reject are restricted to holders of the UserRegistry "SEITDAdmin" role;
///      setDonationCap stays owner-only.
contract SEITDContract {
    /// @notice The current owner with administrative privileges
    address public owner;
    
    /// @notice The pending owner during ownership transfer
    address public pendingOwner;

    /// @notice Minimum net income required (1 ETH)
    uint public constant MIN_NET_INCOME = 1 ether;
    
    /// @notice Maximum net income cap (1M ETH)
    uint public constant MAX_NET_INCOME = 1000000 ether;

    /// @notice Basis-points denominator (100% = 10_000)
    uint public constant BPS_DENOMINATOR = 10_000;

    /// @notice Maximum length of an IPFS CID string stored on-chain
    uint public constant MAX_CID_LENGTH = 128;

    /// @notice Share of declared net income that may be donated, in basis points (default 10%)
    uint public donationCapBps = 1000;

    /// @notice UserRegistry consulted for the SEITDAdmin role
    UserRegistryContract public immutable userRegistry;

    /// @notice Initializes the contract and sets the deployer as owner
    /// @dev Constructor marked as payable to save deployment gas
    /// @param _userRegistry Address of the UserRegistry holding the SEITDAdmin role assignments
    constructor(address _userRegistry) payable {
        require(_userRegistry != address(0), "Invalid UserRegistry");
        userRegistry = UserRegistryContract(_userRegistry);
        owner = msg.sender;
        emit ContractDeployed(msg.sender);
    }

    /// @dev Enum to define approval status
    enum UserApproval { None, Pending, Approved, Rejected }

    /// @dev Struct to represent approval information
    struct ApprovalInfo {
        UserApproval status;
        bytes32 documentHash;  // keccak256 of the off-chain supporting document
        string ipfsCid;        // IPFS CID of the off-chain document (documents are NOT stored on-chain)
        uint netIncome;        // donationCapBps / 10_000 of this can be donated
    }

    /// @notice Mapping to store approval information for each user
    mapping(address user => ApprovalInfo approvalInfo) public approvalRecordsMap;

    /// @notice Array of addresses that have requested approval
    address[] public approvalRequestors;

    /// @dev Track if address is already in requestors array
    mapping(address user => bool exists) private _isInRequestorsArray;

    /// @notice Emitted when contract is deployed
    /// @param initialOwner The address set as the initial owner
    event ContractDeployed(address indexed initialOwner);
    
    /// @notice Emitted when approval is requested
    /// @param user The user requesting approval
    /// @param netIncome The declared net income
    /// @param documentHash Hash of the off-chain supporting document
    /// @param ipfsCid IPFS CID of the off-chain supporting document
    event ApprovalRequested(address indexed user, uint netIncome, bytes32 documentHash, string ipfsCid);
    
    /// @notice Emitted when approval is granted
    /// @param user The approved user
    /// @param netIncome The verified net income
    /// @param approvedBy The admin who approved
    event ApprovalApproved(address indexed user, uint netIncome, address indexed approvedBy);
    
    /// @notice Emitted when approval is rejected
    /// @param user The rejected user
    /// @param rejectedBy The admin who rejected
    event ApprovalRejected(address indexed user, address indexed rejectedBy);
    
    /// @notice Emitted when income is updated
    /// @param user The user updating income
    /// @param oldIncome Previous income value
    /// @param newIncome New income value
    event IncomeUpdated(address indexed user, uint oldIncome, uint newIncome);
    
    /// @notice Emitted when approval details are updated
    /// @param user The user updating their details
    /// @param newStatus The status after update
    event ApprovalDetailsUpdated(address indexed user, UserApproval newStatus);
    
    /// @notice Emitted when ownership transfer is initiated
    /// @param previousOwner The current owner
    /// @param newOwner The proposed new owner
    event OwnershipTransferInitiated(address indexed previousOwner, address indexed newOwner);
    
    /// @notice Emitted when ownership transfer is completed
    /// @param previousOwner The previous owner
    /// @param newOwner The new owner
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    /// @notice Emitted when the donation cap is changed
    /// @param oldBps Previous cap in basis points
    /// @param newBps New cap in basis points
    event DonationCapUpdated(uint oldBps, uint newBps);

    /// @notice Restricts function access to contract owner only
    /// @dev Reverts if caller is not the owner
    modifier onlyOwner() {
        require(msg.sender == owner, "Access denied");
        _;
    }

    /// @notice Restricts function access to holders of the SEITDAdmin role in UserRegistry
    /// @dev Reverts with "Not SEITD admin" otherwise (the owner has no implicit approval rights)
    modifier onlySEITDAdmin() {
        require(userRegistry.isSEITDAdmin(msg.sender), "Not SEITD admin");
        _;
    }

    /// @notice Request IT Department and SEBI approval
    /// @dev Validates income and stores only the document hash and IPFS CID (documents live off-chain)
    /// @param _documentHash Non-zero hash of the off-chain supporting document
    /// @param _ipfsCid Non-empty IPFS CID of the off-chain supporting document
    /// @param _netIncome Declared net income (donationCapBps / 10_000 can be donated)
    function requestApproval(bytes32 _documentHash, string calldata _ipfsCid, uint _netIncome) external {
        // Cache storage reads
        ApprovalInfo storage userApproval = approvalRecordsMap[msg.sender];
        UserApproval currentStatus = userApproval.status;

        _validateDocument(_documentHash, _ipfsCid);
        require(_netIncome >= MIN_NET_INCOME, "Income too low");
        require(_netIncome < MAX_NET_INCOME + 1, "Income exceeds max");
        require(currentStatus != UserApproval.Approved, "Already approved");
        require(currentStatus != UserApproval.Pending, "Already pending");

        userApproval.status = UserApproval.Pending;
        userApproval.documentHash = _documentHash;
        userApproval.ipfsCid = _ipfsCid;
        userApproval.netIncome = _netIncome;

        // Only add to array if not already there
        if (!_isInRequestorsArray[msg.sender]) {
            approvalRequestors.push(msg.sender);
            _isInRequestorsArray[msg.sender] = true;
        }

        emit ApprovalRequested(msg.sender, _netIncome, _documentHash, _ipfsCid);
    }

    /// @notice Update approval details for pending or rejected applications
    /// @dev Automatically changes status back to Pending if currently Rejected
    /// @param _documentHash Updated non-zero document hash
    /// @param _ipfsCid Updated non-empty IPFS CID
    /// @param _netIncome Updated net income
    function updateApprovalDetails(bytes32 _documentHash, string calldata _ipfsCid, uint _netIncome) external {
        _validateDocument(_documentHash, _ipfsCid);
        require(_netIncome >= MIN_NET_INCOME, "Income too low");
        require(_netIncome < MAX_NET_INCOME + 1, "Income exceeds max");
        
        // Cache storage variables
        ApprovalInfo storage userApproval = approvalRecordsMap[msg.sender];
        UserApproval currentStatus = userApproval.status;
        
        require(
            currentStatus == UserApproval.Pending ||
            currentStatus == UserApproval.Rejected,
            "Only pending/rejected"
        );

        uint oldIncome = userApproval.netIncome;
        
        // Only update if different to save gas
        if (userApproval.documentHash != _documentHash) {
            userApproval.documentHash = _documentHash;
        }
        if (keccak256(bytes(userApproval.ipfsCid)) != keccak256(bytes(_ipfsCid))) {
            userApproval.ipfsCid = _ipfsCid;
        }
        
        if (oldIncome != _netIncome) {
            userApproval.netIncome = _netIncome;
            emit IncomeUpdated(msg.sender, oldIncome, _netIncome);
        }

        // If rejected, change back to pending
        if (currentStatus == UserApproval.Rejected) {
            userApproval.status = UserApproval.Pending;
            emit ApprovalRequested(msg.sender, _netIncome, _documentHash, _ipfsCid);
        }
        
        emit ApprovalDetailsUpdated(msg.sender, userApproval.status);
    }

    /// @notice Approve a user's income verification request
    /// @dev Only callable by an SEITDAdmin, requires request to be in Pending status
    /// @param _user The address of the user to approve
    function approveApproval(address _user) external payable onlySEITDAdmin {
        require(_user != address(0), "Invalid address");
        
        // Cache storage variables
        ApprovalInfo storage userApproval = approvalRecordsMap[_user];
        UserApproval oldStatus = userApproval.status;
        uint netIncome = userApproval.netIncome;
        
        require(oldStatus == UserApproval.Pending, "Not pending");
        require(netIncome >= MIN_NET_INCOME, "Invalid income");

        // Only update if different to save gas
        if (oldStatus != UserApproval.Approved) {
            userApproval.status = UserApproval.Approved;
            emit ApprovalApproved(_user, netIncome, msg.sender);
        }
    }

    /// @notice Reject a user's income verification request
    /// @dev Only callable by an SEITDAdmin, requires request to be in Pending status
    /// @param _user The address of the user to reject
    function rejectApproval(address _user) external payable onlySEITDAdmin {
        require(_user != address(0), "Invalid address");
        
        // Cache storage variables
        ApprovalInfo storage userApproval = approvalRecordsMap[_user];
        UserApproval oldStatus = userApproval.status;
        
        require(oldStatus == UserApproval.Pending, "Not pending");

        // Only update if different to save gas
        if (oldStatus != UserApproval.Rejected) {
            userApproval.status = UserApproval.Rejected;
            emit ApprovalRejected(_user, msg.sender);
        }
    }

    /// @notice Check if a user is approved
    /// @param _user The address to check
    /// @return bool True if user is approved
    function isUserApproved(address _user) external view returns (bool) {
        return approvalRecordsMap[_user].status == UserApproval.Approved;
    }

    /// @notice Get the caller's approval status
    /// @return ApprovalInfo The caller's approval information
    function getApprovalStatus() external view returns (ApprovalInfo memory){
        return approvalRecordsMap[msg.sender];
    }

    /// @notice Get total number of approval requestors
    /// @return uint The count of users who requested approval
    function getApprovalRequestorsCount() external view returns (uint){
        return approvalRequestors.length;
    }

    /// @notice Get an approval requestor by index
    /// @param index The index in the requestors array
    /// @return address The requestor's address
    function getApprovalRequestor(uint index) external view returns (address){
        require(index < approvalRequestors.length, "Index out of bounds");
        return approvalRequestors[index];
    }

    /// @notice Check if a user can donate a specific amount
    /// @dev Validates approval status and donation limit (donationCapBps of net income)
    /// @param _userAddress The user's address
    /// @param _amount The amount to donate
    /// @return bool True if user is eligible for this donation amount
    function isUserEligible(address _userAddress, uint _amount) external view returns (bool){
        if (approvalRecordsMap[_userAddress].status != UserApproval.Approved) {
            return false;
        }

        uint maxDonation = approvalRecordsMap[_userAddress].netIncome * donationCapBps / BPS_DENOMINATOR;
        return _amount <= maxDonation;
    }

    /// @notice Get user's maximum donation capacity
    /// @dev Returns donationCapBps of approved net income, or 0 if not approved
    /// @param _user The user's address
    /// @return uint The maximum donation capacity in wei
    function getMaxDonationCapacity(address _user) external view returns (uint) {
        if (approvalRecordsMap[_user].status != UserApproval.Approved) {
            return 0;
        }
        return approvalRecordsMap[_user].netIncome * donationCapBps / BPS_DENOMINATOR;
    }

    /// @notice Set the share of net income that may be donated
    /// @dev Owner only. Applies to all users immediately (existing donations are not clawed back;
    ///      lowering the cap simply leaves a donor with zero remaining capacity).
    /// @param _bps New cap in basis points, 0 < _bps <= 10_000
    function setDonationCap(uint _bps) external onlyOwner {
        require(_bps > 0 && _bps <= BPS_DENOMINATOR, "Invalid cap");

        uint oldBps = donationCapBps;
        donationCapBps = _bps;

        emit DonationCapUpdated(oldBps, _bps);
    }

    /// @dev Validates a document reference: non-zero hash, non-empty and bounded CID
    function _validateDocument(bytes32 _documentHash, string calldata _ipfsCid) private pure {
        require(_documentHash != bytes32(0), "Hash empty");
        uint cidLength = bytes(_ipfsCid).length;
        require(cidLength > 0, "CID empty");
        require(cidLength <= MAX_CID_LENGTH, "CID too long");
    }

    /// @notice Initiate ownership transfer to a new address
    /// @dev First step of two-step ownership transfer
    /// @param _newOwner The address of the proposed new owner
    function transferOwnership(address _newOwner) external payable onlyOwner {
        require(_newOwner != address(0), "Invalid address");
        
        // Cache storage read
        address currentOwner = owner;
        require(_newOwner != currentOwner, "Already owner");
        
        // Only update if different to save gas
        if (pendingOwner != _newOwner) {
            pendingOwner = _newOwner;
            emit OwnershipTransferInitiated(currentOwner, _newOwner);
        }
    }

    /// @notice Accept ownership transfer
    /// @dev Second step of two-step ownership transfer, must be called by pending owner
    function acceptOwnership() external {
        // Cache storage reads
        address pending = pendingOwner;
        require(msg.sender == pending, "Not pending owner");
        
        address previousOwner = owner;
        // Safety check: only update if different to save gas
        require(previousOwner != pending, "Already owner");
        
        owner = pending;
        delete pendingOwner;
        
        emit OwnershipTransferred(previousOwner, pending);
    }
}
