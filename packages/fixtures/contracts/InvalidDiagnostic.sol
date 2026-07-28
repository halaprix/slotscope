// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

/// @notice Invalid fixture with a stable type error (code 9574) at a stable
/// position, used to test diagnostics UI and stale-result clearing.
contract InvalidDiagnostic {
    uint256 internal counter;

    function broken() external view returns (uint256) {
        bool flag = counter;
        return flag ? 1 : 0;
    }
}
