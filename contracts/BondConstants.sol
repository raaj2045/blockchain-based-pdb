// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @dev Validity window of a bond, measured from its issue date.
///      Shared by IssuerContract and BondManagementContract. A bond may be redeemed while
///      `block.timestamp <= issueDate + BOND_VALIDITY_PERIOD`; once that moment has passed
///      without redemption, the donor may reclaim the funds.
uint256 constant BOND_VALIDITY_PERIOD = 15 days;
