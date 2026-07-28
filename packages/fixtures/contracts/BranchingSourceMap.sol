// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

/// @notice Minimal fixture for source-map decoding: repeated ranges,
/// carry-forward entries, and an unmapped dispatcher prologue.
/// Unicode comment for UTF-8 byte-offset testing: żółć — émphase — ✓
contract BranchingSourceMap {
    uint256 internal total;

    function classify(uint256 value) external pure returns (uint256) {
        if (value == 0) {
            return 1;
        } else if (value % 2 == 0) {
            return value / 2;
        }
        return value * 3 + 1;
    }

    function bump(uint256 by) external returns (uint256) {
        total = total + by;
        return total;
    }
}
