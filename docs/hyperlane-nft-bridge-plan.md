# NFT bridge via Hyperlane: plan (owner decision 2026-12-08)

**Status: PLAN, nothing built.** Gemba mainnet is not live yet. This runs after launch.
The test stage comes first: Gemba testnet ↔ **Sepolia**.

## Goal
Make NFTs minted on GembaBlockchain tradable on the big marketplaces (OpenSea, Rarible) for
ETH, POL, stablecoins or any other liquid token. The marketplaces do not need to support Gemba:
the NFT is bridged to a chain they already support and is traded there. They handle the payment
side, and we never touch the money.

Direct listing of Gemba mainnet on OpenSea or Magic Eden is not realistic: they add chains
only by partnership and only for chains with real volume. Rarible has onboarded small EVM L1s
before. That is optional later, once there is volume.

## Why Hyperlane
- **Permissionless:** we deploy the Hyperlane core (Mailbox + ISM) on Gemba ourselves, and nobody
  has to approve it.
- **Warp Routes support ERC721:** `HypERC721Collateral` on Gemba locks the original, and
  `HypERC721` on the target chain mints the wrapped copy. Bridging back burns the copy and unlocks
  the original.
- **Trust model (accepted with the idea):** the bridge is as secure as **our own** Hyperlane
  validators (ISM multisig) and relayer. If they are compromised, an attacker can mint fake copies on the
  target chain. Validator keys get the same key-ceremony care as chain keys.

## Which NFTs
### 1. GembaTicket tickets: the main case
Facts from the contracts (`/gembaticket.com/blockchain/contracts`, read 2026-12-08):
- Minted today on Gemba **testnet** (`CHAIN_ID=821207`). They move to mainnet when GembaTicket migrates
  (`/gembaticket.com/docs/migration-gembablockchain.md`).
- **One contract per event** (clones). Each event = its own collection = its own Warp Route.
  Automate route creation per event, or limit bridging to selected events.
- **`EventContract721`** fits Warp Routes as is. **`EventContract1155` / `1155V3` does NOT:**
  Hyperlane Warp Routes cover ERC20/ERC721, not ERC1155. Either keep 1155 events Gemba-only,
  or write a custom 1155 router on Hyperlane messaging (extra work + audit).
- **Transfer lock:** a ticket activated at the venue is locked until `endEvent`, so it can't be
  bridged. An un-activated ticket that was bridged away is held in the collateral contract and
  can't be scanned at the venue until it comes back. **Recommended rule: bridging opens only
  after `endEvent`** (secondary market for souvenirs). This avoids every venue/scan conflict.
  Before the event, resale stays on GembaTicket's own flow.

### 2. Kotkata (GembaPay gift NFT)
- Per the GembaPay site, real Kotkata NFTs are minted on **Ethereum, BSC and Polygon**, chains
  OpenSea already supports, so they **need no bridge**. Verify the live
  contract addresses and claim the collection on OpenSea.
- A Gemba bridge only matters if a Kotkata collection is minted on **Gemba mainnet**. That is an
  open owner decision. The Gemba-testnet Kotkata only exists for test payments.

## Out of scope (deliberately)
- **No bridging of GMB itself.** Bridging GMB would create a liquid GMB market, which contradicts
  the July decision that GMB is an internal utility coin with no liquidity, and pulls in MiCA.
- **No own marketplace on Gemba priced in bridged USDC or ETH.** That would make us an
  intermediary for crypto payments (MiCA/CASP). Trading happens on OpenSea/Rarible.

## Stages
1. **Test: Gemba testnet ↔ Sepolia**, on the current testnet (later the home Pi 5 testnet).
   Detailed runbook: [`runbooks/hyperlane-nft-bridge-sepolia-test.md`](runbooks/hyperlane-nft-bridge-sepolia-test.md).
   - Deploy Hyperlane core on Gemba testnet (`hyperlane core deploy`). Sepolia already has
     Hyperlane core. Run our own validator(s) + relayer.
   - Deploy one ERC721 Warp Route for one test event contract (an ended event).
   - Tests: bridge out → token appears on Sepolia with correct `tokenURI` (ipfs:// via our gateway);
     bridge back → original unlocked; locked/activated ticket → bridge reverts; double-spend and
     replay attempts fail; relayer down → message is delivered after restart; metadata shows in a
     Sepolia explorer/wallet.
   - Check the CREATE2/canonical factory gotcha from the ceremony runbook (Phase 5 0a) for Hyperlane's deploy.
2. **Decide the production target chain.** Recommendation: **Base** (cheap gas, OpenSea + Rarible).
   Ethereum L1 is possible but expensive per bridge.
3. **Mainnet**, after Gemba mainnet launch: Hyperlane core on `gemba-1`, validators with ceremony-grade
   keys, per-event routes for ended events, OpenSea collection verification so the bridged collection
   is the official one (anyone can deploy competing routes for the same asset).
4. **Optional:** approach Rarible for direct Gemba listing once there is volume.

## Open owner decisions
- Kotkata on Gemba mainnet: yes or no.
- Production target chain (Base recommended).
- GembaTicket 1155 events: Gemba-only, or a custom 1155 bridge.
- Bridging only after `endEvent` (recommended) or also before.
