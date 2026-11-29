// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {GembaPeg} from "../../src/peg/GembaPeg.sol";

/// Same shape as the live TestStableToken: 6 decimals, owner + approved minters may mint.
contract Stable6 is ERC20, Ownable {
    mapping(address => bool) public isMinter;
    constructor(string memory s) ERC20(s, s) Ownable(msg.sender) {}
    function decimals() public pure override returns (uint8) { return 6; }
    function setMinter(address m, bool a) external onlyOwner { isMinter[m] = a; }
    function mint(address to, uint256 a) external {
        require(msg.sender == owner() || isMinter[msg.sender], "not minter");
        _mint(to, a);
    }
}

contract Reenter {
    GembaPeg peg; address usdc;
    constructor(GembaPeg p, address u) { peg = p; usdc = u; }
    function go() external {
        ERC20(usdc).approve(address(peg), type(uint256).max);
        peg.swap(usdc, address(0), 10e6, 0, address(this)); // paid in GMB → receive() runs
    }
    receive() external payable {
        // try to re-enter while being paid GMB
        peg.swap(usdc, address(0), 1e6, 0, address(this));
    }
}

contract GembaPegTest is Test {
    GembaPeg peg;
    Stable6 usdt; Stable6 usdc; Stable6 eurc;
    address owner = address(0xA11CE);
    address keeper = address(0xBEEF);
    address user = address(0xCAFE);
    uint256 constant RATE = 1.094e8; // 1 EUR = 1.094 USD

    function setUp() public {
        usdt = new Stable6("USDT"); usdc = new Stable6("USDC"); eurc = new Stable6("EURC");
        peg = new GembaPeg(owner, keeper, address(usdt), address(usdc), address(eurc), RATE, 10);
        usdt.setMinter(address(peg), true); usdc.setMinter(address(peg), true); eurc.setMinter(address(peg), true);
        vm.deal(owner, 1_000_000 ether);
        vm.prank(owner); peg.fund{value: 100_000 ether}();
        vm.deal(user, 1_000 ether);
        usdc.mint(user, 1_000_000e6); usdt.mint(user, 1_000_000e6); eurc.mint(user, 1_000_000e6);
        vm.startPrank(user);
        usdc.approve(address(peg), type(uint256).max); usdt.approve(address(peg), type(uint256).max); eurc.approve(address(peg), type(uint256).max);
        vm.stopPrank();
    }

    function test_quotes_at_the_peg_minus_fee() public view {
        // 1 GMB = 1 EUR = 1 EURC
        assertEq(peg.quote(address(0), address(eurc), 1 ether), 0.999e6);
        // 1 GMB = 1.094 USD
        assertEq(peg.quote(address(0), address(usdc), 1 ether), 1.092906e6);
        // 1.094 USDC = 1 GMB (minus fee)
        assertEq(peg.quote(address(usdc), address(0), 1.094e6), 0.999 ether);
        // USDT ⇄ USDC 1:1
        assertEq(peg.quote(address(usdt), address(usdc), 100e6), 99.9e6);
        // EURC → USDT at the rate
        assertEq(peg.quote(address(eurc), address(usdt), 100e6), 109.2906e6);
    }

    function test_buy_gmb_with_usdc_and_sell_back() public {
        uint256 b0 = user.balance;
        vm.prank(user); uint256 out = peg.swap(address(usdc), address(0), 1094e6, 999 ether, user);
        assertEq(out, 999 ether);
        assertEq(user.balance - b0, 999 ether);
        assertEq(usdc.balanceOf(address(peg)), 1094e6);
        // sell GMB → USDC: paid from the desk's balance, no mint needed
        uint256 s0 = usdc.totalSupply();
        vm.prank(user); peg.swap{value: 100 ether}(address(0), address(usdc), 100 ether, 0, user);
        assertEq(usdc.totalSupply(), s0, "paid from balance, nothing minted");
    }

    function test_mints_the_shortfall() public {
        uint256 s0 = eurc.totalSupply();
        vm.prank(user); uint256 out = peg.swap{value: 10 ether}(address(0), address(eurc), 10 ether, 0, user);
        assertEq(eurc.totalSupply() - s0, out);
    }

    function test_gmb_reserve_cannot_be_exceeded() public {
        usdc.mint(user, 500_000_000e6);
        vm.prank(user);
        vm.expectRevert();
        peg.swap(address(usdc), address(0), 200_000e6 * 1094 / 1000 * 10, 0, user);
    }

    function test_stale_rate_blocks_only_cross_currency() public {
        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(GembaPeg.StaleRate.selector, 1));
        peg.swap(address(usdc), address(0), 1e6, 0, user);
        // EUR⇄EUR and USD⇄USD still work
        vm.prank(user); peg.swap(address(eurc), address(0), 1e6, 0, user);
        vm.prank(user); peg.swap(address(usdt), address(usdc), 1e6, 0, user);
    }

    function test_keeper_rate_step_is_bounded() public {
        vm.prank(keeper); peg.setRate(1.1e8); // +0.55 %
        assertEq(peg.eurUsdE8(), 1.1e8);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(GembaPeg.RateStepTooLarge.selector, 1.1e8, 1.2e8));
        peg.setRate(1.2e8);
        vm.prank(user);
        vm.expectRevert(GembaPeg.NotKeeper.selector);
        peg.setRate(1.1e8);
        vm.prank(owner); peg.ownerSetRate(1.2e8);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(GembaPeg.RateOutOfRange.selector, 3e8));
        peg.ownerSetRate(3e8);
    }

    function test_heartbeat_refreshes() public {
        vm.warp(block.timestamp + 50 minutes);
        vm.prank(keeper); peg.setRate(RATE);
        vm.warp(block.timestamp + 50 minutes);
        assertTrue(peg.rateIsFresh());
    }

    function test_slippage_and_bad_inputs() public {
        vm.startPrank(user);
        vm.expectRevert();
        peg.swap(address(usdc), address(0), 1e6, 1 ether, user);
        vm.expectRevert(GembaPeg.BadValue.selector);
        peg.swap{value: 1}(address(usdc), address(0), 1e6, 0, user);
        vm.expectRevert(GembaPeg.BadValue.selector);
        peg.swap{value: 1 ether}(address(0), address(usdc), 2 ether, 0, user);
        vm.expectRevert(GembaPeg.SameToken.selector);
        peg.swap(address(usdc), address(usdc), 1e6, 0, user);
        vm.expectRevert(abi.encodeWithSelector(GembaPeg.UnsupportedToken.selector, address(0xdead)));
        peg.swap(address(0xdead), address(usdc), 1e6, 0, user);
        vm.expectRevert(GembaPeg.ZeroAmount.selector);
        peg.swap(address(usdc), address(0), 0, 0, user);
        vm.stopPrank();
    }

    function test_direct_gmb_rejected_and_owner_only() public {
        vm.prank(user);
        (bool ok,) = address(peg).call{value: 1 ether}("");
        assertFalse(ok);
        vm.startPrank(user);
        vm.expectRevert(); peg.fund{value: 1 ether}();
        vm.expectRevert(); peg.withdraw(address(0), user, 1);
        vm.expectRevert(); peg.setFee(5);
        vm.expectRevert(); peg.setKeeper(user);
        vm.expectRevert(); peg.pause();
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(GembaPeg.FeeTooHigh.selector, 101));
        peg.setFee(101);
    }

    function test_pause_stops_swaps_not_withdraw() public {
        vm.prank(owner); peg.pause();
        vm.prank(user);
        vm.expectRevert();
        peg.swap(address(usdt), address(usdc), 1e6, 0, user);
        vm.prank(owner); peg.withdraw(address(0), owner, 1 ether);
    }

    function test_reentrancy_blocked() public {
        Reenter r = new Reenter(peg, address(usdc));
        usdc.mint(address(r), 100e6);
        vm.expectRevert();
        r.go();
    }

    /// No round trip can make money: GMB → USD token → GMB always returns less.
    function testFuzz_no_free_round_trip(uint96 amt, uint32 rate) public {
        uint256 a = bound(uint256(amt), 1e15, 10_000 ether);
        uint256 r = bound(uint256(rate), 0.5e8, 2e8);
        vm.prank(owner); peg.ownerSetRate(r);
        vm.deal(user, a);
        vm.prank(user); uint256 u = peg.swap{value: a}(address(0), address(usdt), a, 0, user);
        if (u == 0) return;
        vm.prank(user); uint256 back = peg.swap(address(usdt), address(0), u, 0, user);
        assertLt(back, a);
    }
}
