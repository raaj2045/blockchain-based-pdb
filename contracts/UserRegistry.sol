// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title User Registry Contract for Political Donation Bond System
/// @author Political Donation Bond Research Team
/// @notice Manages user registration and role-based access control
/// @dev Implements public and privileged role management with 2-step ownership transfer
contract UserRegistryContract {

    /// @notice The current owner of the contract with administrative privileges
    address public owner;
    
    /// @notice The pending owner during ownership transfer process
    address public pendingOwner;

    /// @notice Emitted when contract is deployed
    /// @param owner The address of the initial owner
    event ContractDeployed(address indexed owner);
    
    /// @notice Emitted when ownership transfer is initiated
    /// @param previousOwner The current owner
    /// @param newOwner The proposed new owner
    event OwnershipTransferInitiated(address indexed previousOwner, address indexed newOwner);
    
    /// @notice Emitted when ownership transfer is completed
    /// @param previousOwner The previous owner
    /// @param newOwner The new owner
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    
    /// @notice Emitted when a user registers
    /// @param userAddress The address of the registered user
    /// @param role The role assigned to the user
    /// @param name The name of the user
    event UserRegistered(address indexed userAddress, string role, string name);
    
    /// @notice Emitted when a user's role is updated
    /// @param userAddress The address of the user
    /// @param oldRole The previous role
    /// @param newRole The new role
    event UserRoleUpdated(address indexed userAddress, string oldRole, string newRole);
    
    /// @notice Emitted when a privileged role is assigned
    /// @param userAddress The address of the user
    /// @param role The privileged role assigned
    /// @param assignedBy The admin who assigned the role
    event PrivilegedRoleAssigned(address indexed userAddress, string role, address indexed assignedBy);

    /// @dev Struct representing a user with optimized field packing
    struct User {
        address addr;       // User's address (20 bytes)
        string name;        // User's name
        string role;        // User's role
    }

    /// @notice Mapping from address to User struct
    mapping(address user => User userData) public users;
    
    /// @dev Mapping from role string to array of users with that role
    mapping(string role => User[] usersWithRole) private _usersByRole;

    /// @dev Track if address exists in role array to prevent duplicates
    mapping(address user => mapping(string role => bool exists)) private _isInRoleArray;

    /// @dev Public roles that anyone can register (using bytes32 for cheaper comparison)
    bytes32 private constant _INDIVIDUAL_DONOR = keccak256("IndividualDonor");
    bytes32 private constant _CORPORATE_DONOR = keccak256("CorporateDonor");
    bytes32 private constant _BENEFICIARY = keccak256("Beneficiary");
    bytes32 private constant _KYC_ADMIN = keccak256("KYCAdmin");
    bytes32 private constant _SEITD_ADMIN = keccak256("SEITDAdmin");
    bytes32 private constant _ISSUER = keccak256("Issuer");

    /// @notice Restricts function access to contract owner only
    /// @dev Reverts if caller is not the owner
    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    /// @notice Initializes the contract and sets the deployer as owner
    /// @dev Constructor marked as payable to save deployment gas
    constructor() payable {
        owner = msg.sender;
        emit ContractDeployed(msg.sender);
    }

    /// @notice Register a new user with a public role
    /// @dev Anyone can register with IndividualDonor, CorporateDonor, or Beneficiary roles
    /// @param _role The role to register (must be a valid public role)
    /// @param _name The name of the user (1-100 characters)
    function registerUser(string memory _role, string memory _name) external {
        require(msg.sender != address(0), "Invalid sender");
        
        // Cache storage read
        User storage existingUser = users[msg.sender];
        require(bytes(existingUser.name).length == 0, "Already registered");
        
        uint256 nameLength = bytes(_name).length;
        require(nameLength != 0, "Name empty");
        require(nameLength < 101, "Name too long");
        
        uint256 roleLength = bytes(_role).length;
        require(roleLength != 0, "Role empty");
        require(roleLength < 51, "Role too long");
        require(_isValidPublicRole(_role), "Invalid public role");

        // Optimized struct assignment
        existingUser.addr = msg.sender;
        existingUser.name = _name;
        existingUser.role = _role;

        // Only add to array if not already there
        if (!_isInRoleArray[msg.sender][_role]) {
            _usersByRole[_role].push(existingUser);
            _isInRoleArray[msg.sender][_role] = true;
        }

        emit UserRegistered(msg.sender, _role, _name);
    }

    /// @notice Assign a privileged role to a user (admin only)
    /// @dev Only owner can assign KYCAdmin, SEITDAdmin, or Issuer roles
    /// @param _user The address of the user
    /// @param _role The privileged role to assign
    /// @param _name The name of the user (1-100 characters)
    function assignPrivilegedRole(address _user, string memory _role, string memory _name) external payable onlyOwner {
        require(_user != address(0), "Invalid address");
        
        uint256 nameLength = bytes(_name).length;
        require(nameLength != 0, "Name empty");
        require(nameLength < 101, "Name too long");
        
        uint256 roleLength = bytes(_role).length;
        require(roleLength != 0, "Role empty");
        require(roleLength < 51, "Role too long");
        require(_isValidPrivilegedRole(_role), "Invalid role");

        // Cache storage pointer
        User storage userStorage = users[_user];
        string storage oldRole = userStorage.role;
        uint256 oldRoleLength = bytes(oldRole).length;

        // Remove from old role array if exists
        if (oldRoleLength != 0) {
            if (_isInRoleArray[_user][oldRole]) {
                delete _isInRoleArray[_user][oldRole];
            }
        }

        // Optimized struct assignment
        userStorage.addr = _user;
        userStorage.name = _name;
        userStorage.role = _role;

        if (!_isInRoleArray[_user][_role]) {
            _usersByRole[_role].push(userStorage);
            _isInRoleArray[_user][_role] = true;
        }

        emit PrivilegedRoleAssigned(_user, _role, msg.sender);

        if (oldRoleLength != 0) {
            emit UserRoleUpdated(_user, oldRole, _role);
        }
    }

    /// @notice Update a user's role (admin only)
    /// @dev Only owner can update roles
    /// @param _user The address of the user
    /// @param _newRole The new role to assign
    function updateUserRole(address _user, string memory _newRole) external payable onlyOwner {
        require(_user != address(0), "Invalid address");
        
        uint256 roleLength = bytes(_newRole).length;
        require(roleLength != 0, "Role empty");
        require(roleLength < 51, "Role too long");
        
        // Cache storage pointer
        User storage userStorage = users[_user];
        require(bytes(userStorage.name).length != 0, "Not registered");

        string storage oldRole = userStorage.role;
        require(keccak256(bytes(oldRole)) != keccak256(bytes(_newRole)), "Same role");

        // Remove from old role tracking
        if (_isInRoleArray[_user][oldRole]) {
            delete _isInRoleArray[_user][oldRole];
        }

        userStorage.role = _newRole;

        // Add to new role tracking
        if (!_isInRoleArray[_user][_newRole]) {
            _usersByRole[_newRole].push(userStorage);
            _isInRoleArray[_user][_newRole] = true;
        }

        emit UserRoleUpdated(_user, oldRole, _newRole);
    }

    /// @notice Get user information by address
    /// @dev Returns user data from storage using storage pointer for gas efficiency
    /// @param _user The address to query
    /// @return name The user's name
    /// @return role The user's role
    function getUser(address _user) public view returns(string memory name, string memory role) {
        // Use storage pointer for gas efficiency
        User storage user = users[_user];
        name = user.name;
        role = user.role;
    }

    /// @notice Get the caller's role
    /// @dev Convenience function to get msg.sender's role
    /// @return string The caller's role
    function getRole() public view returns(string memory) {
        return users[msg.sender].role;
    }

    /// @notice Check if an address is a valid donor
    /// @dev Uses precomputed hash constants for gas efficiency
    /// @param _userAddress The address to check
    /// @return bool True if the address has IndividualDonor or CorporateDonor role
    function isValidDonor(address _userAddress) public view returns (bool) {
        // Use storage pointer for efficiency
        string storage userRole = users[_userAddress].role;
        bytes32 roleHash = keccak256(bytes(userRole));
        return roleHash == _INDIVIDUAL_DONOR || roleHash == _CORPORATE_DONOR;
    }

    /// @notice Check if an address is a valid beneficiary
    /// @dev Uses precomputed hash constants for gas efficiency
    /// @param _userAddress The address to check
    /// @return bool True if the address has Beneficiary role
    function isValidBeneficiary(address _userAddress) public view returns (bool) {
        // Use storage pointer for efficiency
        string storage userRole = users[_userAddress].role;
        return keccak256(bytes(userRole)) == _BENEFICIARY;
    }

    /// @notice Check if an address holds the KYCAdmin role
    /// @dev Used by KYCVerifierContract.onlyKYCAdmin; compares against the precomputed role hash
    /// @param _userAddress The address to check
    /// @return bool True if the address has the KYCAdmin role
    function isKYCAdmin(address _userAddress) external view returns (bool) {
        return keccak256(bytes(users[_userAddress].role)) == _KYC_ADMIN;
    }

    /// @notice Check if an address holds the SEITDAdmin role
    /// @dev Used by SEITDContract.onlySEITDAdmin; compares against the precomputed role hash
    /// @param _userAddress The address to check
    /// @return bool True if the address has the SEITDAdmin role
    function isSEITDAdmin(address _userAddress) external view returns (bool) {
        return keccak256(bytes(users[_userAddress].role)) == _SEITD_ADMIN;
    }

    /// @notice Get users by role
    /// @param _role The role to query
    /// @return User[] Array of users with the specified role
    function usersByRole(string memory _role) external view returns (User[] memory) {
        return _usersByRole[_role];
    }

    /// @dev Helper function to validate public roles using cached hash constants
    /// @param _role The role to validate
    /// @return bool True if the role is a valid public role
    function _isValidPublicRole(string memory _role) private pure returns (bool) {
        bytes32 roleHash = keccak256(bytes(_role));
        return roleHash == _INDIVIDUAL_DONOR || roleHash == _CORPORATE_DONOR || roleHash == _BENEFICIARY;
    }

    /// @dev Helper function to validate privileged roles using cached hash constants
    /// @param _role The role to validate
    /// @return bool True if the role is a valid privileged role
    function _isValidPrivilegedRole(string memory _role) private pure returns (bool) {
        bytes32 roleHash = keccak256(bytes(_role));
        return roleHash == _KYC_ADMIN || roleHash == _SEITD_ADMIN || roleHash == _ISSUER;
    }

    /// @notice Initiate ownership transfer to a new address
    /// @dev First step of two-step ownership transfer
    /// @param _newOwner The address of the proposed new owner
    function transferOwnership(address _newOwner) external payable onlyOwner {
        require(_newOwner != address(0), "Invalid address");
        
        // Cache storage read
        address currentOwner = owner;
        require(_newOwner != currentOwner, "Already owner");
        
        pendingOwner = _newOwner;
        emit OwnershipTransferInitiated(currentOwner, _newOwner);
    }

    /// @notice Accept ownership transfer
    /// @dev Second step of two-step ownership transfer, must be called by pending owner
    function acceptOwnership() external {
        // Cache storage reads
        address pending = pendingOwner;
        require(msg.sender == pending, "Not pending owner");
        
        address previousOwner = owner;
        // Safety check: only update if different (gas optimization)
        require(previousOwner != pending, "Already owner");
        
        owner = pending;
        delete pendingOwner;
        
        emit OwnershipTransferred(previousOwner, pending);
    }
}
