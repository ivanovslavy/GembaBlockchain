// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {GembaFaucetV2} from "../../src/faucet/GembaFaucetV2.sol";
import {MockStablecoin} from "../mocks/MockStablecoin.sol";

/// @notice Wallet that re-enters claim() from receive() — it is not a relayer, and the guard holds anyway.
contract ReentrantWallet {
    GembaFaucetV2 public immutable f;
    bytes public lastError;
    constructor(GembaFaucetV2 f_) { f = f_; }
    receive() external payable {
        address[] memory l = new address[](1);
        try f.claim(keccak256("evil"), address(this), l) {} catch (bytes memory e) { lastError = e; }
    }
}

/// @notice Token whose mint() tries to re-enter the faucet.
contract ReentrantToken {
    GembaFaucetV2 public f;
    bytes public lastError;
    function setFaucet(GembaFaucetV2 f_) external { f = f_; }
    function mint(address to, uint256) external {
        address[] memory l = new address[](1);
        l[0] = address(this);
        try f.claim(keccak256("evil"), to, l) {} catch (bytes memory e) { lastError = e; }
    }
}

/// @notice Wallet that refuses native GMB — its claim reverts as a whole (nothing half-written).
contract RejectingWallet {}

contract GembaFaucetV2Test is Test {
    GembaFaucetV2 f;
    MockStablecoin usdt;
    MockStablecoin usdc;
    MockStablecoin eurc;

    address owner = makeAddr("owner");
    address relayer = makeAddr("relayer");
    address attacker = makeAddr("attacker");
    address alice = makeAddr("aliceWallet");
    address bob = makeAddr("bobWallet");
    bytes32 constant ALICE = keccak256("google:1001");
    bytes32 constant BOB = keccak256("github:2002");
    address constant GMB = address(0);

    uint128 constant ONE_GMB = 1 ether;
    uint128 constant ONE_TOKEN = 1e6;

    function setUp() public {
        vm.warp(1_800_000_000);
        f = new GembaFaucetV2(owner);
        usdt = new MockStablecoin();
        usdc = new MockStablecoin();
        eurc = new MockStablecoin();
        vm.startPrank(owner);
        f.setRelayer(relayer, true);
        f.configureAsset(GMB, true, ONE_GMB, 100 ether);
        f.configureAsset(address(usdt), true, ONE_TOKEN, 100e6);
        f.configureAsset(address(usdc), true, ONE_TOKEN, 100e6);
        f.configureAsset(address(eurc), true, ONE_TOKEN, 100e6);
        vm.stopPrank();
        vm.deal(address(f), 1_000 ether);
    }

    function _all() internal view returns (address[] memory l) {
        l = new address[](4);
        (l[0], l[1], l[2], l[3]) = (GMB, address(usdt), address(usdc), address(eurc));
    }

    function _one(address a) internal pure returns (address[] memory l) {
        l = new address[](1);
        l[0] = a;
    }

    // ── happy path ─────────────────────────────────────────────────────────────

    function test_claimAll_paysOneOfEach() public {
        vm.prank(relayer);
        f.claim(ALICE, alice, _all());
        assertEq(alice.balance, 1 ether);
        assertEq(usdt.balanceOf(alice), 1e6);
        assertEq(usdc.balanceOf(alice), 1e6);
        assertEq(eurc.balanceOf(alice), 1e6);
    }

    function test_claim_emitsPerAsset() public {
        vm.expectEmit(true, true, true, true);
        emit GembaFaucetV2.Claimed(ALICE, alice, GMB, 1 ether);
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(GMB));
    }

    function test_newWalletWithZeroGas_canBeServed() public {
        address fresh = makeAddr("fresh");
        assertEq(fresh.balance, 0);
        vm.prank(relayer);
        f.claim(ALICE, fresh, _all());
        assertEq(fresh.balance, 1 ether);
    }

    // ── direct / script calls are rejected ─────────────────────────────────────

    function test_directCall_byScript_reverts() public {
        vm.prank(attacker);
        vm.expectRevert(GembaFaucetV2.NotRelayer.selector);
        f.claim(ALICE, attacker, _all());
    }

    function test_directCall_byWalletItself_reverts() public {
        vm.prank(alice);
        vm.expectRevert(GembaFaucetV2.NotRelayer.selector);
        f.claim(ALICE, alice, _one(GMB));
    }

    function test_revokedRelayer_reverts() public {
        vm.prank(owner);
        f.setRelayer(relayer, false);
        vm.prank(relayer);
        vm.expectRevert(GembaFaucetV2.NotRelayer.selector);
        f.claim(ALICE, alice, _one(GMB));
    }

    // ── per-person limit ───────────────────────────────────────────────────────

    function test_samePerson_secondWallet_sameDay_reverts() public {
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(address(usdt)));
        address second = makeAddr("aliceSecondWallet");
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(GembaFaucetV2.UserCooldown.selector, address(usdt), block.timestamp + 1 days));
        f.claim(ALICE, second, _one(address(usdt)));
    }

    function test_samePerson_otherAsset_sameDay_ok() public {
        vm.startPrank(relayer);
        f.claim(ALICE, alice, _one(address(usdt)));
        f.claim(ALICE, alice, _one(address(usdc)));
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), 1e6);
    }

    // ── per-wallet limit ───────────────────────────────────────────────────────

    function test_secondPerson_sameWallet_sameDay_reverts() public {
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(GMB));
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(GembaFaucetV2.WalletCooldown.selector, GMB, block.timestamp + 1 days));
        f.claim(BOB, alice, _one(GMB));
    }

    function test_after24h_ok_justBefore_reverts() public {
        vm.prank(relayer);
        f.claim(ALICE, alice, _all());
        vm.warp(block.timestamp + 1 days - 1);
        vm.prank(relayer);
        vm.expectRevert();
        f.claim(ALICE, alice, _all());
        vm.warp(block.timestamp + 1);
        vm.prank(relayer);
        f.claim(ALICE, alice, _all());
        assertEq(alice.balance, 2 ether);
        assertEq(eurc.balanceOf(alice), 2e6);
    }

    function test_duplicateAssetInList_reverts_andNothingPaid() public {
        address[] memory l = new address[](2);
        (l[0], l[1]) = (address(usdt), address(usdt));
        vm.prank(relayer);
        vm.expectRevert();
        f.claim(ALICE, alice, l);
        assertEq(usdt.balanceOf(alice), 0);
        assertEq(f.lastUserClaim(ALICE, address(usdt)), 0);
    }

    function test_partialFailure_isAtomic() public {
        vm.prank(relayer);
        f.claim(BOB, bob, _one(address(eurc))); // bob's wallet now cooling for EURC
        vm.prank(relayer);
        vm.expectRevert();
        f.claim(ALICE, bob, _all()); // GMB/USDT/USDC would pass, EURC fails → all revert
        assertEq(bob.balance, 0);
        assertEq(usdt.balanceOf(bob), 0);
        assertEq(f.lastUserClaim(ALICE, GMB), 0);
    }

    // ── global daily cap ───────────────────────────────────────────────────────

    function test_dailyCap_stopsSybils_evenWithStolenRelayer() public {
        // cap is 100 GMB / 100 tokens; 100 different "people" + wallets drain it, #101 fails
        for (uint256 i = 1; i <= 100; ++i) {
            vm.prank(relayer);
            f.claim(bytes32(i), address(uint160(0x1000 + i)), _all());
        }
        assertEq(f.remainingToday(GMB), 0);
        assertEq(f.remainingToday(address(usdt)), 0);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(GembaFaucetV2.DailyCapReached.selector, GMB));
        f.claim(bytes32(uint256(101)), address(0xBEEF), _all());
        // a new window reopens the cap
        vm.warp(block.timestamp + 1 days);
        assertEq(f.remainingToday(GMB), 100 ether);
        vm.prank(relayer);
        f.claim(bytes32(uint256(101)), address(0xBEEF), _all());
    }

    function test_faucetEmpty_reverts() public {
        GembaFaucetV2 g = new GembaFaucetV2(owner);
        vm.startPrank(owner);
        g.setRelayer(relayer, true);
        g.configureAsset(GMB, true, ONE_GMB, 10 ether);
        vm.stopPrank();
        vm.prank(relayer);
        vm.expectRevert(GembaFaucetV2.FaucetEmpty.selector);
        g.claim(ALICE, alice, _one(GMB));
    }

    // ── input validation ───────────────────────────────────────────────────────

    function test_unsupportedAsset_reverts() public {
        address junk = makeAddr("junkToken");
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(GembaFaucetV2.AssetNotSupported.selector, junk));
        f.claim(ALICE, alice, _one(junk));
    }

    function test_disabledAsset_reverts() public {
        vm.prank(owner);
        f.configureAsset(address(usdt), false, 0, 0);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(GembaFaucetV2.AssetNotSupported.selector, address(usdt)));
        f.claim(ALICE, alice, _one(address(usdt)));
    }

    function test_zeroUser_zeroTo_empty_tooMany_revert() public {
        vm.startPrank(relayer);
        vm.expectRevert(GembaFaucetV2.ZeroUser.selector);
        f.claim(bytes32(0), alice, _one(GMB));
        vm.expectRevert(GembaFaucetV2.ZeroAddress.selector);
        f.claim(ALICE, address(0), _one(GMB));
        vm.expectRevert(GembaFaucetV2.NoAssets.selector);
        f.claim(ALICE, alice, new address[](0));
        vm.expectRevert(GembaFaucetV2.TooManyAssets.selector);
        f.claim(ALICE, alice, new address[](9));
        vm.stopPrank();
    }

    function test_configureAsset_validation() public {
        vm.startPrank(owner);
        vm.expectRevert(GembaFaucetV2.ZeroAmount.selector);
        f.configureAsset(address(usdt), true, 0, 10);
        vm.expectRevert(GembaFaucetV2.ZeroAmount.selector);
        f.configureAsset(address(usdt), true, 10, 9); // cap below one claim
        vm.stopPrank();
        assertEq(f.assetList().length, 4); // re-configuring never duplicates the list
    }

    // ── pause / ownership ──────────────────────────────────────────────────────

    function test_pause_blocksClaims() public {
        vm.prank(owner);
        f.pause();
        vm.prank(relayer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        f.claim(ALICE, alice, _one(GMB));
        vm.prank(owner);
        f.unpause();
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(GMB));
    }

    function test_ownerOnly_functions() public {
        vm.startPrank(attacker);
        bytes memory e = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker);
        vm.expectRevert(e); f.setRelayer(attacker, true);
        vm.expectRevert(e); f.configureAsset(GMB, true, 1000 ether, 1000 ether);
        vm.expectRevert(e); f.pause();
        vm.expectRevert(e); f.withdrawGMB(payable(attacker), 1 ether);
        vm.expectRevert(e); f.recoverToken(address(usdt), attacker, 1);
        vm.stopPrank();
    }

    function test_relayerCannotReconfigure() public {
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relayer));
        f.configureAsset(GMB, true, 1000 ether, 1000 ether);
    }

    function test_withdrawGMB_owner() public {
        vm.prank(owner);
        f.withdrawGMB(payable(owner), 10 ether);
        assertEq(owner.balance, 10 ether);
    }

    // ── reentrancy ─────────────────────────────────────────────────────────────

    function test_reentrantWallet_cannotReenter() public {
        ReentrantWallet w = new ReentrantWallet(f);
        vm.prank(relayer);
        f.claim(ALICE, address(w), _one(GMB));
        assertEq(address(w).balance, 1 ether); // paid once
        assertEq(bytes4(w.lastError()), GembaFaucetV2.NotRelayer.selector);
    }

    function test_reentrantToken_cannotReenter() public {
        ReentrantToken t = new ReentrantToken();
        t.setFaucet(f);
        vm.prank(owner);
        f.configureAsset(address(t), true, 1, 10);
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(address(t)));
        assertEq(bytes4(t.lastError()), GembaFaucetV2.NotRelayer.selector);
    }

    function test_rejectingWallet_revertsWhole() public {
        RejectingWallet w = new RejectingWallet();
        vm.prank(relayer);
        vm.expectRevert();
        f.claim(ALICE, address(w), _all());
        assertEq(f.lastUserClaim(ALICE, address(usdt)), 0);
    }

    // ── views ──────────────────────────────────────────────────────────────────

    function test_availableAt() public {
        assertEq(f.availableAt(ALICE, alice, GMB), 0);
        vm.prank(relayer);
        f.claim(ALICE, alice, _one(GMB));
        assertEq(f.availableAt(ALICE, bob, GMB), block.timestamp + 1 days); // person cooling
        assertEq(f.availableAt(BOB, alice, GMB), block.timestamp + 1 days); // wallet cooling
        assertEq(f.availableAt(BOB, bob, GMB), 0);
        vm.warp(block.timestamp + 1 days);
        assertEq(f.availableAt(ALICE, alice, GMB), 0);
    }

    // ── fuzz ───────────────────────────────────────────────────────────────────

    /// Any number of people/wallets within a day never exceeds the cap of any asset.
    function testFuzz_neverExceedsCap(uint8 people, uint32 dt) public {
        people = uint8(bound(people, 1, 150));
        uint256 paid;
        for (uint256 i = 1; i <= people; ++i) {
            vm.prank(relayer);
            try f.claim(bytes32(i), address(uint160(0x5000 + i)), _one(address(usdc))) { paid += 1e6; } catch {}
        }
        assertLe(paid, 100e6);
        assertEq(usdc.totalSupply(), paid);
        vm.warp(block.timestamp + bound(dt, 0, 2 days));
        assertLe(f.remainingToday(address(usdc)), 100e6);
    }

    /// A single person can never receive more than one unit of an asset per 24h, whatever the wallets.
    function testFuzz_onePerPersonPerDay(uint8 wallets, uint32 step) public {
        wallets = uint8(bound(wallets, 1, 40));
        step = uint32(bound(step, 1, 3 hours));
        uint256 got;
        uint256 start = block.timestamp;
        for (uint256 i = 1; i <= wallets; ++i) {
            vm.prank(relayer);
            try f.claim(ALICE, address(uint160(0x9000 + i)), _one(address(eurc))) { got++; } catch {}
            vm.warp(block.timestamp + step);
        }
        uint256 elapsed = block.timestamp - start;
        assertLe(got, elapsed / 1 days + 1);
    }
}
