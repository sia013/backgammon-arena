// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title BackgammonSkins
/// @notice Records each player's equipped Backgammon Arena board skin.
/// @dev Changing skin is a single equipSkin() transaction (gas only — no
///      payment, no token). Skin ids: 0 Classic Wood (default), 1 Winter
///      Frost, 2 Midnight Neon, 3 Royal Emerald, 4 Desert Sunset. This
///      contract has no owner, no admin functions and no payable functions,
///      and it never holds funds. Chain-agnostic: deployable as-is on any
///      EVM chain (first deployment target: Soneium).
contract BackgammonSkins {
    uint8 public constant MAX_SKIN_ID = 4;
    uint256 public totalEquips;

    mapping(address => uint8) private _equipped;
    mapping(address => bool) private _hasEquipped;

    event SkinEquipped(address indexed player, uint8 skinId, uint256 timestamp);

    /// @notice Equip a board skin for the caller. One transaction per change.
    function equipSkin(uint8 skinId) external {
        require(skinId <= MAX_SKIN_ID, "invalid skin");
        _equipped[msg.sender] = skinId;
        _hasEquipped[msg.sender] = true;
        totalEquips += 1;
        emit SkinEquipped(msg.sender, skinId, block.timestamp);
    }

    /// @notice The skin equipped by `player` (0 = Classic Wood default).
    function equippedSkin(address player) external view returns (uint8) {
        return _equipped[player];
    }

    /// @notice True once `player` has equipped any skin (including Classic).
    function hasEquippedSkin(address player) external view returns (bool) {
        return _hasEquipped[player];
    }
}
