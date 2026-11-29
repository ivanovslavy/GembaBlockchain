// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IMintableToken {
    function mint(address to, uint256 amount) external;
}

/**
 * @title GembaPeg — TESTNET-ONLY peg-stability desk (the testnet's "central bank")
 * @author GEMBA IT
 * @notice Swaps at FIXED rates between native GMB and the test stablecoins:
 *           1 GMB = 1 EUR · 1 EURC = 1 EUR · 1 USDT = 1 USDC = 1 USD · EUR/USD = `eurUsdE8`.
 *         Because anyone can always trade here at the peg (minus `feeBps`), arbitrage holds the
 *         Uniswap pools at the peg — the same mechanism that holds real stablecoins at $1
 *         (redemption + arbitrage, like MakerDAO's PSM). The EUR/USD rate is pushed by the
 *         peg keeper (services/peg-keeper on .162), which reads it from GembaPay's live rates.
 *
 * @dev 🔴 TESTNET ONLY. The test stablecoins are valueless. A GMB that can always be exchanged
 *      at €1 is a different legal object on mainnet (MiCA EMT/ART) — this contract is in NO
 *      mainnet deploy script (services/README.md, ADR-009).
 *
 *      Security (CLAUDE.md §11, fail loud):
 *      - Rate updates by the keeper are bounded: a value in [0.5, 2.0] and at most
 *        MAX_STEP_BPS (2 %) away from the current one per update. Only the owner can set any
 *        in-range value (bootstrap / recovery).
 *      - A swap that crosses EUR⇄USD reverts when the rate is older than MAX_RATE_AGE (1 h):
 *        a dead keeper can never let a stale rate be traded. EUR⇄EUR and USD⇄USD swaps keep working.
 *      - Stablecoin payouts come from the desk's own balance first; the shortfall is minted
 *        (the desk is a minter of USDT/USDC/EURC). GMB payouts come only from the reserve the
 *        owner funded — a swap that would exceed it reverts.
 *      - ReentrancyGuard + Pausable on swaps; Ownable2Step; anonymous GMB sends revert; custom errors;
 *        an event on every state change; rounding always in the desk's favour.
 */
contract GembaPeg is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    string public constant VERSION = "1.0.0";
    /// @notice Native GMB is addressed as address(0).
    address public constant GMB = address(0);

    uint256 public constant RATE_DECIMALS = 1e8;
    uint256 public constant MIN_RATE = 0.5e8;
    uint256 public constant MAX_RATE = 2e8;
    uint256 public constant MAX_STEP_BPS = 200;
    uint256 public constant MAX_RATE_AGE = 1 hours;
    uint256 public constant MAX_FEE_BPS = 100;

    enum Currency { NONE, EUR, USD }

    address public immutable USDT;
    address public immutable USDC;
    address public immutable EURC;

    /// @notice USD per 1 EUR, 8 decimals (1.09e8 = 1 EUR is 1.09 USD).
    uint256 public eurUsdE8;
    uint256 public rateUpdatedAt;
    address public rateKeeper;
    uint256 public feeBps;

    mapping(address => Currency) public currencyOf;
    mapping(address => uint256) private _unit; // 10**decimals

    event RateUpdated(uint256 eurUsdE8, address indexed by);
    event KeeperSet(address indexed keeper);
    event FeeSet(uint256 feeBps);
    event Funded(address indexed from, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event Swapped(address indexed sender, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, address to);

    error ZeroAddress();
    error ZeroAmount();
    error UnsupportedToken(address token);
    error SameToken();
    error RateOutOfRange(uint256 rate);
    error RateStepTooLarge(uint256 current, uint256 proposed);
    error StaleRate(uint256 updatedAt);
    error NotKeeper();
    error FeeTooHigh(uint256 feeBps);
    error BadValue();
    error Slippage(uint256 out, uint256 minOut);
    error InsufficientGmbReserve(uint256 needed, uint256 available);
    error DirectDepositRejected();

    constructor(address owner_, address keeper_, address usdt, address usdc, address eurc, uint256 eurUsdE8_, uint256 feeBps_)
        Ownable(owner_)
    {
        if (keeper_ == address(0) || usdt == address(0) || usdc == address(0) || eurc == address(0)) revert ZeroAddress();
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh(feeBps_);
        USDT = usdt;
        USDC = usdc;
        EURC = eurc;
        currencyOf[GMB] = Currency.EUR;
        _unit[GMB] = 1e18;
        _add(usdt, Currency.USD);
        _add(usdc, Currency.USD);
        _add(eurc, Currency.EUR);
        rateKeeper = keeper_;
        feeBps = feeBps_;
        _setRate(eurUsdE8_);
        emit KeeperSet(keeper_);
        emit FeeSet(feeBps_);
    }

    function _add(address token, Currency c) private {
        uint8 d = IERC20Metadata(token).decimals();
        require(d <= 18, "decimals");
        currencyOf[token] = c;
        _unit[token] = 10 ** d;
    }

    // ───────────────────────────── rate ─────────────────────────────

    /// @notice Keeper rate push, bounded to MAX_STEP_BPS per update. Same value = heartbeat.
    function setRate(uint256 eurUsdE8_) external {
        if (msg.sender != rateKeeper) revert NotKeeper();
        uint256 cur = eurUsdE8;
        uint256 diff = eurUsdE8_ > cur ? eurUsdE8_ - cur : cur - eurUsdE8_;
        if (diff * 10_000 > cur * MAX_STEP_BPS) revert RateStepTooLarge(cur, eurUsdE8_);
        _setRate(eurUsdE8_);
    }

    /// @notice Owner bootstrap / recovery: any in-range value.
    function ownerSetRate(uint256 eurUsdE8_) external onlyOwner {
        _setRate(eurUsdE8_);
    }

    function _setRate(uint256 r) private {
        if (r < MIN_RATE || r > MAX_RATE) revert RateOutOfRange(r);
        eurUsdE8 = r;
        rateUpdatedAt = block.timestamp;
        emit RateUpdated(r, msg.sender);
    }

    function rateIsFresh() public view returns (bool) {
        return block.timestamp - rateUpdatedAt <= MAX_RATE_AGE;
    }

    // ───────────────────────────── swap ─────────────────────────────

    /// @notice Output for `amountIn` of `tokenIn`, after the fee. Reverts on a stale rate when EUR⇄USD.
    function quote(address tokenIn, address tokenOut, uint256 amountIn) public view returns (uint256) {
        Currency ci = currencyOf[tokenIn];
        Currency co = currencyOf[tokenOut];
        if (ci == Currency.NONE) revert UnsupportedToken(tokenIn);
        if (co == Currency.NONE) revert UnsupportedToken(tokenOut);
        if (tokenIn == tokenOut) revert SameToken();
        // value in 18-decimal units of the INPUT currency
        uint256 v = amountIn * (1e18 / _unit[tokenIn]);
        if (ci != co) {
            if (!rateIsFresh()) revert StaleRate(rateUpdatedAt);
            v = ci == Currency.USD ? (v * RATE_DECIMALS) / eurUsdE8 : (v * eurUsdE8) / RATE_DECIMALS;
        }
        uint256 out = v / (1e18 / _unit[tokenOut]);
        return (out * (10_000 - feeBps)) / 10_000;
    }

    /// @notice Swap at the peg. Native GMB in: send it as msg.value with tokenIn = address(0).
    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, address to)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (uint256 out)
    {
        if (to == address(0)) revert ZeroAddress();
        if (amountIn == 0) revert ZeroAmount();
        out = quote(tokenIn, tokenOut, amountIn);
        if (out == 0 || out < minOut) revert Slippage(out, minOut);

        if (tokenIn == GMB) {
            if (msg.value != amountIn) revert BadValue();
        } else {
            if (msg.value != 0) revert BadValue();
            IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        }

        if (tokenOut == GMB) {
            uint256 avail = address(this).balance - (tokenIn == GMB ? amountIn : 0);
            if (out > avail) revert InsufficientGmbReserve(out, avail);
            emit Swapped(msg.sender, tokenIn, tokenOut, amountIn, out, to);
            Address.sendValue(payable(to), out);
        } else {
            emit Swapped(msg.sender, tokenIn, tokenOut, amountIn, out, to);
            uint256 bal = IERC20(tokenOut).balanceOf(address(this));
            if (bal >= out) {
                IERC20(tokenOut).safeTransfer(to, out);
            } else {
                if (bal > 0) IERC20(tokenOut).safeTransfer(to, bal);
                IMintableToken(tokenOut).mint(to, out - bal);
            }
        }
    }

    // ───────────────────────────── owner ─────────────────────────────

    function fund() external payable onlyOwner {
        if (msg.value == 0) revert ZeroAmount();
        emit Funded(msg.sender, msg.value);
    }

    function withdraw(address token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        emit Withdrawn(token, to, amount);
        if (token == GMB) Address.sendValue(payable(to), amount);
        else IERC20(token).safeTransfer(to, amount);
    }

    function setKeeper(address keeper_) external onlyOwner {
        if (keeper_ == address(0)) revert ZeroAddress();
        rateKeeper = keeper_;
        emit KeeperSet(keeper_);
    }

    function setFee(uint256 feeBps_) external onlyOwner {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh(feeBps_);
        feeBps = feeBps_;
        emit FeeSet(feeBps_);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    function gmbReserve() external view returns (uint256) { return address(this).balance; }

    receive() external payable { revert DirectDepositRejected(); }
    fallback() external payable { revert DirectDepositRejected(); }
}
