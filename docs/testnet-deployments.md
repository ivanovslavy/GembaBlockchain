# gemba-testnet-1 — live contract deployments

> Live on **gemba-testnet-1** (EVM chainId **821207**), redeployed **2026-06-27** after the
> regenesis (deterministic CREATE2 → new addresses). Explorer: **https://testnet.gembascan.io**
> (append `/address/<CA>`). Public copy: **https://addresses.gembachain.io**.
>
> **⚠️ All pre-2026-06-27 addresses are INVALID** (no code on the current chain). The authoritative
> machine-readable list is **[`contracts/REGENESIS-ADDRESSES-2026-06-27.md`](../contracts/REGENESIS-ADDRESSES-2026-06-27.md)**;
> this doc mirrors it for humans.

---

## Governance & Reserves (§7, §4.1)

| Contract | Address | §4.1 balance |
|---|---|---|
| `GembaTimelock` (execution delay, testnet) | `0xa75aC1AF72D54e34c5646534F985Be7a172C37C1` | reserve custody |
| `GembaVotes` (1 GMB = 1 vGMB, excludes reserves) | `0x0056ab3c91FF5ba8eCdBA8c7C453fd9F424F7F39` | — |
| `GembaGovernor` (supermajority 66%, quorum 50%) | `0xCCd9f78047E1BB8Bec419490E80409bfBf3B7b72` | — |
| `EmergencyPause` (guardian, pause-only) | `0x372462Fc8e28c558E2A1bcE6b9CF56a47c71DeA0` | — |
| `PublicReserve` — Public/Municipal Reserve | `0x9406B634Eae1856d13251245d7D472D9b6594F56` | 30,000,000 GMB* |
| `FoundationTreasury` | `0x353CC67C2000fC9b142C0aa505a2e45DA693CDe0` | 15,000,000 GMB |
| `DAOReserve` | `0x68093A1C9682df9D1C59586b2Cfc04ed132e7eE5` | 10,000,000 GMB |
| `ContingencyReserve` | `0xCBbf84966335e0846cffB52d8624a9aeF58227b4` | 10,000,000 GMB |

> *The Faucet reserve's 30M is held in the **Cosmos faucet module account** (feesplit/slash accrual);
> this contract is the EVM seam (Cosmos→EVM faucet sweep is the documented follow-up).
>
> **Ownership:** all reserve contracts owned by `GembaTimelock`. Upgrades require
> `GembaGovernor` proposal → vote → timelock queue → execute. **Guardians (EmergencyPause, 2-of-3):**
> founder / foundation / dao.

---

## Application contracts (§9)

| Contract | Address |
|---|---|
| `GembaOnRamp` (stablecoin → GMB; public sale OFF by design) | `0xC35E5F9AD571499785060aa63e3Eb492DbB3Fd17` |
| `GembaTicketing` (ERC-1155 event tickets) | `0xDe541f5E11af36cAE643D04F2e49fA54Cf14B6ce` |
| `GembaPerks` (employee perks & bonuses) | `0x0c4ab65FC5A295995A0ef50714aA4e2f33b6ada6` |
| `AccessControlNFT` (soulbound workplace access, no PII) | `0xE2DCB80ee598Dd0eb0dda8179A51c02b7C266a98` |
| `GembaForwarder` (EIP-2771 sponsored gas) | `0x5c7A951ed32c3ce77f4b6e6585018eB5b32C426E` |
| `WorkplaceCheckIn` (meta-tx demo) | `0xbD57C7CD844ad0aC23a4e1D6B9F016E3FE89bE19` |
| `GembaDripFaucet` (legacy drip, being retired) | `0x0D16a7a490eB2f4766480424E28EE0187d5c74AB` |

---

## DEX tooling (developer reference, NOT project-operated, §9)

| Contract | Address |
|---|---|
| `GembaSwapRouter02` (modified Uniswap V2 router, full ABI) — **current, 2026-11-03** | `0x3d4D69Fe757eeF1190Aa28e78F648e510f6F428A` |
| `GembaSwapFactory` (modified Uniswap V2 factory; LP token `GembaSwap V2`/`GSWAP-V2`) — **current, 2026-11-03** | `0xc8Ae9BE32927Ba03A24F8f152319702E3BDF1674` |
| `WGMB` (wrapped native GMB) | `0x4A74DB9c9cE285960d01B53a626945DDd100e8d8` |
| `GembaNativePoolFactory` | `0x92F048fDF7fB98F800C4cF3c78F779681A208a99` |
| `LiquidityLocker` | `0xa2bf89D6FDAA3d72310DD82A9da40032abd398c6` |
| `DemoToken` (DEMO, example dev token) | `0xDA9dFb87f77ED2176C00339da0cEae2Ac6E5e722` |

> GembaSwap = a modified Uniswap V2 (GPL-3.0-or-later, `contracts/src/dex/gembaswap/NOTICE`). NOT for
> GMB liquidity; see `contracts/src/dex/README.md` and `CLAUDE.md` §9. WGMB, the native pool factory,
> the locker and DEMO are independent of the factory and were not redeployed.
>
> **2026-11-03 redeploy** (`contracts/script/RedeployGembaSwap.s.sol`, founder deployer, both verified on
> GembaScan): the licence-hygiene change renamed the LP token and so moved the pair init-code hash to
> `0xb154cd52…19d83f`, which a router can only use with a factory built from the same pair bytecode.
> Factory tx `0xe8854bfb…dc9d2d22`, router tx `0xa4b90661…e6af114d24` (blocks 4,814,356–4,814,357).
> Live E2E through the new router: DEMO/WGMB pair `0x4b59d122AC938366618bb7B5c6ab209c7c414cf4` reads `GembaSwap V2` / `GSWAP-V2`;
> `addLiquidityETH` (0.1 GMB + 100 DEMO) and `swapExactETHForTokens` (0.01 GMB) both `status 1`.
>
> **Deprecated (still on chain, still functional — do not build on them):**
>
> | Contract | Address | Why |
> |---|---|---|
> | `GembaSwapRouter02` (2026-06-27) | `0x49Da581bf5C09aE24312574D4835d416EE5eEfd5` | LP token still named `Uniswap V2`/`UNI-V2`; superseded 2026-11-03 |
> | `GembaSwapFactory` (2026-06-27) | `0x15752A99d2e06d001F5d228AA158EbD687276DB4` | its 9 pairs keep working through the old router only |
>
> The swap dApp (`frontend/swap`, swap.gembachain.io) still points at the deprecated pair of contracts —
> moving it is a separate product change (its users' existing LP positions live in the old factory).

---

## Uniswap V3 (official bytecode) + GembaSwapRouter — added 2026-11-28

Deployed by GembaTools (deployer `0xe95f…9014`) from the official npm bytecode (v3-core 1.0.1,
v3-periphery 1.4.4, swap-router-contracts 1.3.1). `POOL_INIT_CODE_HASH`
`0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54` = the official one, so every
Uniswap SDK/library works unchanged. All 8 verified on GembaScan. Owner of the factory and of
GembaSwapRouter: `0xB0Bf76b7BE2DA59DF1332754701b74b3f4e73225`. Record:
`GembaTools/scripts/deployed-uniswap-v3-gembatestnet.json`.

| Contract | Address |
|---|---|
| `UniswapV3Factory` (fee tiers 0.01 / 0.05 / 0.3 / 1 %) | `0x6B10501aAe5decA1EaC80BA2e0028cEcdeA217B6` |
| `NonfungiblePositionManager` | `0x90EfBf15F047b2652715D6D3d3fb17111382C8B7` |
| `SwapRouter02` | `0x40BC6E83abA6Cc3548FE68932F4c09016257C32C` |
| `QuoterV2` | `0x8af7146e7BE7Fa53faaF70235D409417e5A686A5` |
| `TickLens` | `0xC71d6eEFAD767457126b1fE147ee4881FE9C19C4` |
| `NonfungibleTokenPositionDescriptor` ("GMB") | `0xb1519B038F0D49f88251cc42B49c701Df44E892B` |
| `NFTDescriptor` (library) | `0xdA339772dC5Ae5C178875f62a927082816170B74` |
| `GembaSwapRouter` (GembaTools V3 router, 0.3 % platform fee, also wraps/unwraps GMB) | `0x316ECf454fC85875B070D1c63d03F40D0946fc74` |

> ⚠️ **Gas:** public estimates are too low for V3 (first swap in a pool, `decreaseLiquidity` ran out of
> gas on the bare estimate) → use `gas = max(estimate × 2, 800 000)`. The chain charges at least half
> of the gas limit.
>
> ⚠️ SwapRouter02's V2 functions do **not** find GembaSwap V2 pairs (different pair init-code hash) —
> V2 goes through GembaSwap's own V2 router only.
>
> ⚠️ **Fee-on-transfer / taxed tokens cannot live in a V3 pool** (the pool's balance check reverts).
> Both dApps keep them on V2.
>
> ⚠️ A V3 mint paid in native GMB **must end with `refundETH()`** in the same multicall: the unused GMB
> otherwise stays in the NonfungiblePositionManager and anyone can take it (fixed in gembatools.io
> 2026-11-29; the live NPM held 0 GMB, nothing was lost).

### swap.gembachain.io (`frontend/swap`) — 2026-11-29

- **Every write is pinned to GembaBlockchain** (`src/lib/write.js`, `d26f515`): the wallet is asked which
  chain it is on, asked to switch, and the tx is sent with `chainId`; on refusal nothing is sent. Before
  this, a wallet whose site connection was on Sepolia sent `deposit()` to the WGMB address on Sepolia.
- **One-click approve + swap / add / remove liquidity, MAX buttons** (`f57a7df`). MAX on GMB keeps
  0.01 GMB for gas; balances reload after every mined tx.
- **Uniswap V3** (`087726d`): Swap quotes every V3 fee tier (QuoterV2) against V2 and takes the better
  output; V3 swaps go straight through SwapRouter02 (no platform fee). Liquidity has "Pool type: V3
  (default) | V2"; V3 = full-range NFT position (0.05 / 0.3 / 1 %), a new pool is created in the same
  tx, Remove lists the wallet's positions (25 / 50 / 100 %, 100 % also burns the NFT). Lock LP = V2 LP only.
- **Protections:** GembaTools Tax / Advanced / Rocket tokens (detected by their getters) and the
  "fee-on-transfer" box lock V3; every V3 tx is **simulated first** and not sent if it would revert;
  every mint ends with `refundETH`.
- Browser e2e: `frontend/swap/e2e/run.sh` (anvil fork, injected test wallet that starts on Sepolia) —
  2/2, with canaries (no `refundETH` → 271 wei left; no simulation → the foreign FoT tx is sent).

---

## Pegged test stablecoins — GembaPeg + V3 pools + peg keeper (2026-11-29)

🔴 **TESTNET ONLY** (valueless test tokens; a GMB redeemable at €1 is a MiCA question on mainnet — not in any mainnet script).
Like real stablecoins, the peg holds by redemption + arbitrage: anyone can always swap at the peg in **GembaPeg**,
and the **peg keeper** (`services/peg-keeper`, systemd `gemba-peg-keeper` on .162) arbitrages the pools back.

| | Address |
|---|---|
| `GembaPeg` (`contracts/src/peg/GembaPeg.sol`, solc 0.8.24 cancun, verified) | `0x0e9b919A65ae21ef9b60b1e9C16b1ba2CEB9206F` |
| Peg keeper (key only in `/opt/gemba-peg-keeper/.env` on .162) | `0xd4dF2a2eeC9eEbEE260d1C65F0A223353DbED627` |
| GMB/EURC 0.05 % | `0x2eAa2bFe9adE26Ca4D4d74bc9d29478d63da36Ae` |
| GMB/USDC 0.05 % | `0xB9d82674BE3db7D16ff035e29072c07f39817bee` |
| GMB/USDT 0.05 % | `0xC47Fae1e51Eb9f563DeFE50A04110fC6AFA1a9AD` |
| USDT/USDC 0.01 % | `0x3C111826B9Bba1beAEaef4e3efFfb4e97E57EF77` |
| EURC/USDC 0.05 % | `0xFD806FC736A0c0d1816b7EbBE2769A81dce19e8E` |
| EURC/USDT 0.05 % | `0x96F41ABe8ede09Ad1B8DD87EaD4ea49F7DDEe72E` |

- Peg: 1 GMB = 1 EURC = €1 · 1 USDT = 1 USDC = $1 · EUR/USD from `https://api.gembapay.com/api/customer/rates`,
  pushed when it moves ≥ 0.1 % or every 30 min; refused if GembaPay and Chainlink differ > 1 %; the contract caps a
  keeper update at 2 % and stops EUR⇄USD swaps when the rate is older than 1 h. Fee 0.1 %.
- Liquidity (founder, full range, position NFTs #4–#9 owned by the founder): 333,333 GMB in each GMB pool, €333,333 per
  side in the stable pools. GembaPeg reserve 300,000 GMB; it mints USDT/USDC/EURC (setMinter). Keeper stock: 50,000 of
  each asset + 1,000 GMB gas. Record: `services/peg-keeper/deployments/gemba-peg-testnet.json`.
- Keeper: every 60 s; pool > 0.25 % off → one `exactInputSingle` with `sqrtPriceLimitX96` = the peg price (stops
  exactly there), then refills its stock at GembaPeg. Status: `/opt/gemba-peg-keeper/data/status.json`, logs `journalctl -u gemba-peg-keeper`.
- Tests: `forge test --match-path test/peg/GembaPeg.t.sol` (12, incl. fuzz), fork rehearsal (whale −20…+36 % → 0 bps
  in one cycle, heartbeat, wrong-rate guard), browser e2e `frontend/swap/e2e/peg.spec.js` + GembaTools-app spec 11.

---

## System faucet & test stablecoins

| Contract | Address |
|---|---|
| `GembaFaucetV2` (10 GMB + 10 of each stablecoin / 24h **per person**, relayer-only — claim at gembachain.io/#faucet) | `0xbeE36f026214eAf8F2c5191E20e10843e7AC2d7C` |
| ~~`GembaFaucet`~~ (paused 30.11.2026, minter rights revoked, reserve moved to V2) | `0x0147581e2351dD182edD651DFEfD955CB353f8aA` |
| `USDT` — Tether USD (Test, 6 dec) | `0xF61647866ad7be8137230Ad688092D2f3F4A1666` |
| `USDC` — USD Coin (Test, 6 dec) | `0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF` |
| `EURC` — Euro Coin (Test, 6 dec) | `0x7Ff43282d7939418a3f0A308E2d48Dd93536044e` |
| `GmbCollector` (GembaPay native-GMB payments) | `0x72F771d2CaC82Dd807435b03D3a216006413614c` |

> The old standalone drip faucet `0x2baE94C0…` and the compromised tnfaucet key
> `0x40a0cb1C…` (pentest P-1) are **dead/retired — do not use** (`docs/KEY-INVENTORY.md`).

---

## Validators (4 × moniker "regen", 10,000 GMB self-bond)

| Operator (EVM) | Cosmos valoper |
|---|---|
| `0xE685734337FD4Dd6d0AcFA778e62EcF3C36efb4b` | `cosmosvaloper1u6zhxsehl4xad59vlfmcuchv70pka76t7uzsye` |
| `0x2D15EfA53C6B4B833DE158E88bb0c825C190219A` | `cosmosvaloper19527lffudd9cx00ptr5ghvxgyhqeqgv6sjd000` |
| `0x6748152eB8292003A468C7543bFFB8bC5c62718C` | `cosmosvaloper1vayp2t4c9ysq8frgca2rhlach3wxyuvvya3xfd` |
| `0x7b75ca2344eae5D0317CEB0bB6878Cc4354dBc84` | `cosmosvaloper10d6u5g6yatjaqvtuav9mdpuvcs65m0yy9qh3vh` |

---

## Deployer

| Account | EVM address | Allocation |
|---|---|---|
| `founder` (deployer, non-voting) | `0x5578c75F22dE0bf1caA4BdD46BA28406C696a5dC` | 5,000,000 GMB |

---

## Notes

- Gas limit **100,000,000**; `x/feesplit` 60/40 (60% validators, 40% faucet module acct).
- Mainnet (gemba-1 / EVM 821206) is **not deployed yet** — at genesis ALL of the above (especially
  the DEX) must be redeployed & verified. See the mainnet tab on addresses.gembachain.io.
- **Sepolia `0x4A74DB9c…e8d8` (WGMB's address, empty on Sepolia) now forwards to e298.** 2.1 SepoliaETH sent
  there from wrong-network wallets was recovered 2026-11-29: `SepoliaWgmbForwarder` deployed from the founder
  at Sepolia nonce 109 (tx `0x772adafa…ce57`, Etherscan-verified); every future payment goes to
  `0x8eB8Bf106EbC9834a2586D04F73866C7436Ce298`. Code in GembaTools `contracts/recovery/`. The founder is now
  at Sepolia nonce 110 — no other Gemba CREATE address at nonce ≤ 109 can be recovered there this way.
