// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {UserRegistryContract} from "./UserRegistry.sol";

/// @title KYC Verification Contract for Political Donation Bond System
/// @author Political Donation Bond Research Team
/// @notice This contract manages Know Your Customer (KYC) verification for donors and beneficiaries
/// @dev Implements a two-step ownership transfer pattern and event-driven KYC workflow.
///      Approve / reject are restricted to holders of the UserRegistry "KYCAdmin" role.
contract KYCVerifierContract {

    /// @notice The current owner of the contract with administrative privileges
    address public owner;
    
    /// @notice The pending owner during ownership transfer process
    address public pendingOwner;

    /// @notice Maximum length of an IPFS CID string stored on-chain
    uint public constant MAX_CID_LENGTH = 128;

    /// @notice UserRegistry consulted for the KYCAdmin role
    UserRegistryContract public immutable userRegistry;

    /// @notice Initializes the contract and sets the deployer as owner
    /// @dev Emits ContractDeployed event upon creation
    /// @param _userRegistry Address of the UserRegistry holding the KYCAdmin role assignments
    constructor(address _userRegistry) payable {
        require(_userRegistry != address(0), "Invalid UserRegistry");
        userRegistry = UserRegistryContract(_userRegistry);
        owner = msg.sender;
        emit ContractDeployed(msg.sender);
    }

    /// @dev Enum to define KYC verification status
    enum KYCStatus { None, Pending, Approved, Rejected }

    /// @dev Struct to represent KYC information for a user
    struct KYCInfo {
        KYCStatus status;
        bytes32 documentHash;  // keccak256 of the off-chain KYC document
        string ipfsCid;        // IPFS CID of the off-chain document (documents are NOT stored on-chain)
    }

    /// @notice Mapping to store KYC information for each user address
    mapping(address user => KYCInfo kycInfo) public kycRecordsMap;

    /// @notice Array of addresses that have requested KYC
    address[] public kycRequestors;

    /// @dev Track if address is already in requestors array to prevent duplicates
    mapping(address user => bool exists) private _isInRequestorsArray;

    /// @notice Emitted when contract is deployed
    /// @param initialOwner The address set as the initial owner
    event ContractDeployed(address indexed initialOwner);
    
    /// @notice Emitted when a user requests KYC verification
    /// @param user The address of the user requesting KYC
    /// @param documentHash Hash of the off-chain KYC document
    /// @param ipfsCid IPFS CID of the off-chain KYC document
    event KYCRequested(address indexed user, bytes32 documentHash, string ipfsCid);
    
    /// @notice Emitted when KYC is approved by admin
    /// @param user The address of the user whose KYC was approved
    /// @param approvedBy The admin who approved the KYC
    event KYCApproved(address indexed user, address indexed approvedBy);
    
    /// @notice Emitted when KYC is rejected by admin
    /// @param user The address of the user whose KYC was rejected
    /// @param rejectedBy The admin who rejected the KYC
    event KYCRejected(address indexed user, address indexed rejectedBy);

    /// @notice Emitted when ownership transfer is initiated
    /// @param previousOwner The current owner
    /// @param newOwner The proposed new owner
    event OwnershipTransferInitiated(address indexed previousOwner, address indexed newOwner);
    
    /// @notice Emitted when ownership transfer is completed
    /// @param previousOwner The previous owner
    /// @param newOwner The new owner
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    
    /// @notice Emitted when KYC details are updated
    /// @param user The address of the user updating their KYC
    /// @param newStatus The new status after update
    event KYCDetailsUpdated(address indexed user, KYCStatus newStatus);

    /// @notice Restricts function access to contract owner only
    /// @dev Reverts with "Access denied" if caller is not the owner
    modifier onlyOwner() {
        require(msg.sender == owner, "Access denied");
        _;
    }

    /// @notice Restricts function access to holders of the KYCAdmin role in UserRegistry
    /// @dev Reverts with "Not KYC admin" otherwise (the owner has no implicit KYC rights)
    modifier onlyKYCAdmin() {
        require(userRegistry.isKYCAdmin(msg.sender), "Not KYC admin");
        _;
    }

    /// @notice Request KYC verification
    /// @dev Stores only the document hash and IPFS CID (documents live off-chain) and adds the user
    ///      to requestors array if not already present
    /// @param _documentHash Non-zero hash of the off-chain KYC document
    /// @param _ipfsCid Non-empty IPFS CID of the off-chain KYC document
    function requestKYC(bytes32 _documentHash, string calldata _ipfsCid) external {
        // Cache storage reads
        KYCInfo storage userKYC = kycRecordsMap[msg.sender];
        KYCStatus currentStatus = userKYC.status;

        _validateDocument(_documentHash, _ipfsCid);
        require(currentStatus != KYCStatus.Approved, "KYC approved");
        require(currentStatus != KYCStatus.Pending, "KYC pending");

        userKYC.status = KYCStatus.Pending;
        userKYC.documentHash = _documentHash;
        userKYC.ipfsCid = _ipfsCid;

        // Only add to array if not already there
        if (!_isInRequestorsArray[msg.sender]) {
            kycRequestors.push(msg.sender);
            _isInRequestorsArray[msg.sender] = true;
        }

        emit KYCRequested(msg.sender, _documentHash, _ipfsCid);
    }

    /// @notice Update KYC details for pending or rejected applications
    /// @dev Automatically changes status back to Pending if currently Rejected
    /// @param _documentHash Updated non-zero document hash
    /// @param _ipfsCid Updated non-empty IPFS CID
    function updateKYCDetails(bytes32 _documentHash, string calldata _ipfsCid) external {
        _validateDocument(_documentHash, _ipfsCid);
        
        // Cache storage variable to save gas
        KYCInfo storage userKYC = kycRecordsMap[msg.sender];
        KYCStatus currentStatus = userKYC.status;
        
        require(
            currentStatus == KYCStatus.Pending ||
            currentStatus == KYCStatus.Rejected,
            "Only pending/rejected"
        );

        // Only update if different to save gas
        if (userKYC.documentHash != _documentHash) {
            userKYC.documentHash = _documentHash;
        }
        if (keccak256(bytes(userKYC.ipfsCid)) != keccak256(bytes(_ipfsCid))) {
            userKYC.ipfsCid = _ipfsCid;
        }

        // If rejected, change back to pending
        if (currentStatus == KYCStatus.Rejected) {
            userKYC.status = KYCStatus.Pending;
            emit KYCRequested(msg.sender, _documentHash, _ipfsCid);
        }
        
        emit KYCDetailsUpdated(msg.sender, userKYC.status);
    }

    /// @dev Validates a document reference: non-zero hash, non-empty and bounded CID
    function _validateDocument(bytes32 _documentHash, string calldata _ipfsCid) private pure {
        require(_documentHash != bytes32(0), "Hash empty");
        uint cidLength = bytes(_ipfsCid).length;
        require(cidLength > 0, "CID empty");
        require(cidLength <= MAX_CID_LENGTH, "CID too long");
    }

    /// @notice Approve a user's KYC application
    /// @dev Only callable by a KYCAdmin, requires KYC to be in Pending status
    /// @param _user The address of the user to approve
    function approveKYC(address _user) external payable onlyKYCAdmin {
        require(_user != address(0), "Invalid address");
        
        // Cache storage to save gas
        KYCInfo storage userKYC = kycRecordsMap[_user];
        KYCStatus oldStatus = userKYC.status;
        require(oldStatus == KYCStatus.Pending, "KYC not pending");

        // Only update if different to save gas
        if (oldStatus != KYCStatus.Approved) {
            userKYC.status = KYCStatus.Approved;
            emit KYCApproved(_user, msg.sender);
        }
    }

    /// @notice Reject a user's KYC application
    /// @dev Only callable by a KYCAdmin, requires KYC to be in Pending status
    /// @param _user The address of the user to reject
    function rejectKYC(address _user) external payable onlyKYCAdmin {
        require(_user != address(0), "Invalid address");
        
        // Cache storage to save gas
        KYCInfo storage userKYC = kycRecordsMap[_user];
        KYCStatus oldStatus = userKYC.status;
        require(oldStatus == KYCStatus.Pending, "KYC not pending");

        // Only update if different to save gas
        if (oldStatus != KYCStatus.Rejected) {
            userKYC.status = KYCStatus.Rejected;
            emit KYCRejected(_user, msg.sender);
        }
    }

    /// @notice Check if a user's KYC is verified
    /// @dev Returns true only if KYC status is Approved
    /// @param _user The address to check
    /// @return bool True if KYC is approved, false otherwise
    function isKYCVerified(address _user) external view returns (bool) {
        return kycRecordsMap[_user].status == KYCStatus.Approved;
    }

    /// @notice Get the total number of KYC requestors
    /// @dev Returns the length of the requestors array
    /// @return uint The number of users who have requested KYC
    function getKycRequestorCount() external view returns (uint) {
        return kycRequestors.length;
    }

    /// @notice Get a KYC requestor address by index
    /// @dev Used for pagination when iterating through requestors
    /// @param index The index in the requestors array
    /// @return address The requestor's address at the specified index
    function getKycRequestor(uint index) external view returns (address) {
        require(index < kycRequestors.length, "Index out of bounds");
        return kycRequestors[index];
    }

    /// @notice Get the KYC status for a specific user
    /// @dev Returns the current KYC verification status
    /// @param _user The address to check
    /// @return KYCStatus The current status (None, Pending, Approved, or Rejected)
    function getKYCStatus(address _user) external view returns (KYCStatus) {
        return kycRecordsMap[_user].status;
    }

    /// @notice Initiate ownership transfer to a new address
    /// @dev First step of two-step ownership transfer, sets pending owner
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
