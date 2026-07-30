// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

/// @notice Base A partially fills slot 0 (24 of 32 bytes) so that BaseB and
/// the derived contract must pack into the remainder.
contract BaseA {
    uint128 internal baseAValue; // slot 0, bytes 0..15
    uint64 internal baseAStamp; // slot 0, bytes 16..23
}

/// @notice Base B declares small fields that pack into BaseA's slot in the
/// derived layout, proving cross-inheritance packing.
contract BaseB {
    uint32 internal baseBCounter; // derived layout: slot 0, bytes 24..27
    bool internal baseBFlag; // derived layout: slot 0, byte 28
}

/// @notice The public v0.1 fixture: cross-inheritance packing, a packed
/// struct, and a small static array, plus a mapped runtime view function.
contract PackedInheritance is BaseA, BaseB {
    struct Position {
        uint128 amount; // slot-relative bytes 0..15
        uint64 openedAt; // slot-relative bytes 16..23
        bool active; // slot-relative byte 24
    }

    Position internal position; // struct starts fresh: slot 1
    uint128[3] internal checkpoints; // fresh slot, two slots: slots 2..3
    uint32 internal derivedTail; // slot 4, bytes 0..3

    /// @notice Runtime view with a branch so the deployed source map has
    /// useful, distinguishable instruction ranges.
    function positionValue(uint128 candidate) external view returns (uint256) {
        if (position.active) {
            return uint256(position.amount) + uint256(candidate);
        }
        return uint256(baseAValue) + uint256(baseBCounter);
    }

    // Reference types: each reserves a slot the grid must show. Declared last so
    // the lines above keep their positions; declaration order still puts these
    // after derivedTail, so they take slots 5, 6 and 7.
    mapping(address => uint256) internal balances; // head: slot 5, never written
    uint256[] internal history; // length in slot 6, elements at keccak(6)
    string internal note; // short form: length AND data in slot 7

    constructor() {
        history.push(7);
        note = "slotscope";
    }
}
