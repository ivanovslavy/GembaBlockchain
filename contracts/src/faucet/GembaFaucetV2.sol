// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;
// TESTNET-ONLY. Replaces GembaFaucet (0x0147…f8aA) — see docs/faucet.md.
// Deliberately NOT in any mainnet deploy script.

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/Address.sol";

interface IMintableTokenV2 {
    function mint(address to, uint256 amount) external;
}

/**
 * @title GembaFaucetV2 — relayer-gated, per-PERSON testnet faucet
 * @author GEMBA IT
 * @notice Dispenses native GMB and the test stablecoins (USDT / USDC / EURC). Only an
 *         authorised RELAYER (the faucet-api backend) may claim, on behalf of a user it has
 *         authenticated off-chain (Google / GitHub login + Cloudflare Turnstile + per-IP limit).
 *         A script calling the contract directly is rejected — there is no public claim path.
 *
 * @dev Limits, all enforced ON-CHAIN so a backend bug or restart cannot bypass them:
 *      - per PERSON (`user` = keccak256 of the login identity, salted by the backend; no PII on
 *        chain): one claim per asset per 24h;
 *      - per WALLET: one claim per asset per 24h, so several logins cannot feed one wallet;
 *      - per ASSET: a GLOBAL rolling-24h cap — even a stolen relayer key can take at most
 *        `dailyCap` of each asset per day before the owner pauses / rotates the relayer.
 *      The relayer pays the gas, so a brand-new wallet with 0 GMB can claim.
 *
 *      Security posture (docs/security-standards.md): ReentrancyGuard + Pausable on claims,
 *      checks-effects-interactions (every cooldown and counter is written before any mint /
 *      native send), Ownable2Step, bounded loops (MAX_ASSETS_PER_CLAIM), custom errors.
 */
contract GembaFaucetV2 is ReentrancyGuard, Pausable, Ownable2Step {
    using SafeERC20 for IERC20;

    string public constant VERSION = "2.0.0";
    uint256 public constant COOLDOWN = 24 hours;
    uint256 public constant MAX_ASSETS_PER_CLAIM = 8;
    /// @notice Pseudo-address for native GMB in the asset maps.
    address public constant GMB = address(0);

    struct Asset {
        bool supported;
        uint128 amount;          // per claim (wei for GMB, token units otherwise)
        uint128 dailyCap;        // global max per rolling 24h window
        uint64 windowStart;      // start of the current window
        uint128 windowDispensed; // dispensed in the current window
    }

    mapping(address => Asset) public assets;
    address[] private _assetList;
    mapping(address => bool) public relayers;

    mapping(bytes32 => mapping(address => uint256)) public lastUserClaim;   // user  => asset => ts
    mapping(address => mapping(address => uint256)) public lastWalletClaim; // wallet => asset => ts

    error NotRelayer();
    error ZeroAddress();
    error ZeroUser();
    error ZeroAmount();
    error NoAssets();
    error TooManyAssets();
    error AssetNotSupported(address asset);
    error UserCooldown(address asset, uint256 availableAt);
    error WalletCooldown(address asset, uint256 availableAt);
    error DailyCapReached(address asset);
    error FaucetEmpty();
    error InsufficientBalance();

    event Claimed(bytes32 indexed user, address indexed to, address indexed asset, uint256 amount);
    event RelayerSet(address indexed relayer, bool allowed);
    event AssetConfigured(address indexed asset, bool supported, uint256 amount, uint256 dailyCap);
    event GmbFunded(address indexed from, uint256 amount);
    event Recovered(address indexed asset, address indexed to, uint256 amount);

    modifier onlyRelayer() {
        if (!relayers[msg.sender]) revert NotRelayer();
        _;
    }

    constructor(address owner_) Ownable(owner_) {
        if (owner_ == address(0)) revert ZeroAddress();
    }

    /// @notice Fund the native GMB reserve.
    receive() external payable {
        emit GmbFunded(msg.sender, msg.value);
    }

    // ============================================================
    // CLAIM (relayer only)
    // ============================================================

    /**
     * @notice Dispense each asset in `list` to `to` for the authenticated person `user`.
     *         All-or-nothing: any cooldown / cap / support failure reverts the whole claim.
     */
    function claim(bytes32 user, address to, address[] calldata list)
        external
        onlyRelayer
        nonReentrant
        whenNotPaused
    {
        if (user == bytes32(0)) revert ZeroUser();
        if (to == address(0)) revert ZeroAddress();
        uint256 n = list.length;
        if (n == 0) revert NoAssets();
        if (n > MAX_ASSETS_PER_CLAIM) revert TooManyAssets();

        uint256[] memory amounts = new uint256[](n);
        uint256 gmbOut;

        // ── checks + effects for every asset first (a duplicate in `list` trips its own cooldown) ──
        for (uint256 i; i < n; ++i) {
            address a = list[i];
            Asset storage s = assets[a];
            if (!s.supported) revert AssetNotSupported(a);

            uint256 lu = lastUserClaim[user][a];
            if (lu != 0 && block.timestamp < lu + COOLDOWN) revert UserCooldown(a, lu + COOLDOWN);
            uint256 lw = lastWalletClaim[to][a];
            if (lw != 0 && block.timestamp < lw + COOLDOWN) revert WalletCooldown(a, lw + COOLDOWN);

            if (block.timestamp >= uint256(s.windowStart) + 1 days) {
                s.windowStart = uint64(block.timestamp);
                s.windowDispensed = 0;
            }
            uint256 amt = s.amount;
            if (uint256(s.windowDispensed) + amt > s.dailyCap) revert DailyCapReached(a);
            s.windowDispensed += uint128(amt);

            lastUserClaim[user][a] = block.timestamp;
            lastWalletClaim[to][a] = block.timestamp;
            amounts[i] = amt;
            if (a == GMB) gmbOut += amt;
        }
        if (gmbOut > address(this).balance) revert FaucetEmpty();

        // ── interactions ──
        for (uint256 i; i < n; ++i) {
            address a = list[i];
            if (a == GMB) Address.sendValue(payable(to), amounts[i]);
            else IMintableTokenV2(a).mint(to, amounts[i]);
            emit Claimed(user, to, a, amounts[i]);
        }
    }

    // ============================================================
    // VIEWS
    // ============================================================

    /// @notice When `user` with wallet `to` may next claim `asset` (0 = now). Ignores the global cap.
    function availableAt(bytes32 user, address to, address asset) public view returns (uint256 t) {
        uint256 lu = lastUserClaim[user][asset];
        uint256 lw = lastWalletClaim[to][asset];
        uint256 u = lu == 0 ? 0 : lu + COOLDOWN;
        uint256 w = lw == 0 ? 0 : lw + COOLDOWN;
        t = u > w ? u : w;
        if (t <= block.timestamp) t = 0;
    }

    /// @notice How much of `asset` can still be dispensed in the current window.
    function remainingToday(address asset) external view returns (uint256) {
        Asset storage s = assets[asset];
        if (block.timestamp >= uint256(s.windowStart) + 1 days) return s.dailyCap;
        return s.windowDispensed >= s.dailyCap ? 0 : s.dailyCap - s.windowDispensed;
    }

    /// @notice Every asset ever configured (check `assets(a).supported`).
    function assetList() external view returns (address[] memory) {
        return _assetList;
    }

    // ============================================================
    // OWNER
    // ============================================================

    function setRelayer(address relayer, bool allowed) external onlyOwner {
        if (relayer == address(0)) revert ZeroAddress();
        relayers[relayer] = allowed;
        emit RelayerSet(relayer, allowed);
    }

    /// @notice Add / update / disable an asset (`GMB` = address(0) for native GMB).
    function configureAsset(address asset, bool supported, uint128 amount, uint128 dailyCap) external onlyOwner {
        if (supported && (amount == 0 || dailyCap < amount)) revert ZeroAmount();
        Asset storage s = assets[asset];
        bool known = s.supported || s.amount != 0 || s.dailyCap != 0;
        s.supported = supported;
        s.amount = amount;
        s.dailyCap = dailyCap;
        if (!known) {
            _assetList.push(asset);
            s.windowStart = uint64(block.timestamp);
        }
        emit AssetConfigured(asset, supported, amount, dailyCap);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    function withdrawGMB(address payable to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (address(this).balance < amount) revert InsufficientBalance();
        Address.sendValue(to, amount);
        emit Recovered(GMB, to, amount);
    }

    function recoverToken(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (token == address(0) || to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        IERC20(token).safeTransfer(to, amount);
        emit Recovered(token, to, amount);
    }
}
