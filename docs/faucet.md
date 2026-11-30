# GembaBlockchain — the public testnet faucet (`GembaFaucet`)

> **Single source of truth for the public testnet faucet.** Updated 2026-11-30 (GembaFaucetV2, relayer-gated). If the faucet address or behaviour changes, **update this file in
> the same change**.

## TL;DR

| | |
|---|---|
| **Main system faucet** | **`GembaFaucetV2` @ `0xbeE36f026214eAf8F2c5191E20e10843e7AC2d7C`** (since 2026-11-30) |
| Where users claim | **https://gembachain.io/#faucet** (short link `gembachain.io/faucet` → 302) — sign in with Google or GitHub, pass Cloudflare Turnstile, press *Claim* |
| Network | `gemba-testnet-1` (EVM chainId **821207**) |
| Verified source | https://testnet.gembascan.io/address/0xbeE36f026214eAf8F2c5191E20e10843e7AC2d7C (✅ partial match — runtime code identical; the verifier could not build with `prague`, so it matched with `cancun`, which changes only the metadata hash) |
| Dispenses | **10 GMB** + **10 of each** test stablecoin (USDT/USDC/EURC) **per person** and **per wallet**, **24h** per asset |
| Daily budgets (global) | **500 GMB**, **2,000** of each stablecoin per rolling 24h |
| Who may call `claim` | **only the relayer** `0x58e5c40d9dCfc94e99a63d03aE19AE4EF4C6B7AF` (the `faucet-api` service on .162; it pays the gas, so a 0-GMB wallet can claim) |
| Owner | founder/ops EOA `0x5578c75F22dE0bf1caA4BdD46BA28406C696a5dC` (Ownable2Step) |
| Source in repo | `contracts/src/faucet/GembaFaucetV2.sol` · tests `contracts/test/faucet/GembaFaucetV2.t.sol` · backend `services/faucet-api/` · migration `services/faucet-api/scripts/migrate-v2.js` (its local record with the tx hashes is gitignored — every tx is on GembaScan under the founder / V2 addresses) |

**Why V2.** The old `GembaFaucet` (`0x0147…f8aA`) let any wallet claim directly, so a script with many
wallets could take 10,000 of each stablecoin per wallet and swap them for GMB at GembaPeg / the V3 pools.
V2 accepts claims only from our backend, which authenticates a **person** first.

## How a claim works

1. **Sign-in** at `gembachain.io/api/faucet/auth/{google|github}` (OAuth code flow, signed state cookie,
   PKCE for Google). Google requires a verified email; GitHub accounts younger than **30 days** are refused.
   The session cookie (HttpOnly, Secure, SameSite=Lax, 24h) holds only `HMAC-SHA256(USER_SALT, "provider:id")`.
2. **Claim** `POST /api/faucet/claim {address, turnstile}`: Origin check (CSRF) → session → **Turnstile**
   (hostname + action `faucet` pinned) → **per-IP** limit (1 claim / 24h, persisted on disk) → on-chain
   readiness → the relayer sends `claim(user, wallet, assets)` for every asset that is ready.
3. **On-chain limits** (`GembaFaucetV2`): per person *and* per wallet one claim per asset per 24h; a global
   rolling-24h budget per asset (bounds a stolen relayer key); `NotRelayer` for everybody else; Pausable.

**Owner knobs (no redeploy):** `configureAsset(asset, supported, amount, dailyCap)` (GMB = `address(0)`),
`setRelayer`, `pause`/`unpause`, `withdrawGMB`, `recoverToken`. Fund GMB by sending to the contract.
Relayer gas: ~0.0024 GMB per claim — top it up when `GET /api/faucet/health` shows `relayerGas` low.

## Migration 2026-11-30
V2 deployed and configured, relayer funded 20 GMB, V2 made minter on USDT/USDC/EURC, **old faucet paused**,
its minter rights **revoked**, its 9,999.8 GMB reserve **moved to V2**. Live smoke test: 10 GMB + 10 of each
stablecoin delivered; second claim the same day → `UserCooldown`; direct call → `NotRelayer`.

### The old faucet (history)
`GembaFaucet` @ `0x0147581e2351dD182edD651DFEfD955CB353f8aA` — 0.1 GMB + 10,000 of each stablecoin per
wallet per 24h, claimed directly from the wallet. **Paused**, no minter rights, 0 GMB.

## Who uses it

| Surface | Faucet |
|---|---|
| gembachain.io (`#faucet`, via `faucet-api`) | **V2** `0xbeE3…2d7C` (GMB + 3 stablecoins) |
| GembaWin (`win.gembait.com/{lang}/faucet`, only on the Gemba testnet) | links out to **gembachain.io/#faucet** in a new tab (30.11). The site itself is currently offline (HTTP 410). |
| GembaEscrow (`escrow.gembait.com/{lang}/faucet`, only on the Gemba testnet) | links out to **gembachain.io/#faucet** in a new tab (30.11). The site itself is currently offline (HTTP 410). |
| **EduChain** | **own** GMB-only whitelist faucet — **ETHFaucet v3 `0xd2e6d54aa0597992fb1945f7d97EFA817AB79700`** (since 30.11.2026): claims only via the EduChain backend relayer (student signs a free message + Turnstile; relayer pays gas), 0.05 GMB/24h per student, global 5 GMB/day, pausable. Old v2 `0x76c4…82AB` drained. Code: `ivanovslavy/EduChain` |
| GembaTicket / GembaPass | no faucet (relayer-gas / custodial models) |

## Retired / dormant faucets (do not reuse)

- `0x2baE94C0…9584` — **dead** pre-regenesis address (no code on `gemba-testnet-1`). The old
  landing/GembaWin pointed here; all references repointed to `0x0147…`. Do not use.
- `0x0D16a7a4…74AB` — `GembaDripFaucet`, a **governance-owned** (Timelock) GMB-only reserve
  holding 10,000 GMB. No dApp links to it anymore. Its balance can **only** move via
  Governor+Timelock (CLAUDE.md §3.6 — reserves never leave except via governance; it cannot be
  key-swept). There is currently **no voting base** (vote supply = 0), so it sits dormant; the
  combo faucet was funded from the founder instead.
- `0x9406B634…4F56` — `Faucet.sol` EVM reserve mirror (0 GMB by design; the 30M lives in the
  Cosmos module — see below).

## Mainnet plan (decided 2026-06-27)

**Mainnet uses this exact scheme: the founder-owned `GembaFaucet` (combo — native GMB +
test/utility tokens), `owner = founder`, and nothing more.** The convenience drip faucet is a
small public faucet, not a treasury reserve, so it does **not** need Governor+Timelock
governance on top of it.

- The governance-owned `GembaDripFaucet` (Timelock-owned, GMB-only) is **removed — not
  deployed on mainnet.** It added governance overhead (every refill/param change/withdrawal
  needs a Governor proposal + a ~2-day vote) with no benefit for a faucet that just drips small
  amounts. On testnet it is left dormant.
- This does **not** weaken the security model: the large value (the **30M** Public/Municipal
  Reserve, plus Foundation/DAO/Contingency) stays governance/Timelock- and Cosmos-module-
  controlled. Only the small convenience faucet is founder-owned, with the same defences as the
  audited testnet contract (ReentrancyGuard, Pausable, Ownable2Step, per-wallet cooldowns, and
  the global rolling-24h GMB cap that bounds the maximum daily outflow even if the owner key
  were misused — the cap is set in the contract, not by the owner per claim).
- Owner-key hygiene for mainnet: the faucet `owner` should be a hardware-key / multisig EOA
  (not a hot key), since `withdrawGMB` + `setGmbDailyCap` are owner-only.

## The 30M public/municipal reserve (separate from this faucet)

The **30,000,000 GMB** Public/Municipal Reserve is **not** this faucet — it lives in the
**Cosmos `faucet` module account** `cosmos17s95c5jpc6x2l3edwh4dm8yhac68yru7cre47d` (a keyless
module account; receives the 40% fee split + slash redirects). Moving it to the EVM treasury
is the documented Cosmos→EVM "faucet seam" (a governance task — `docs/tokenomics-pending.md`).
The testnet drip faucet above is a small, separate convenience faucet for trying the network.

## Security audit (2026-06-27)

Full adversarial review — **secure by default, fail loud** (CLAUDE.md §11). Verdict: **no
exploitable findings.**

**Design defences:**
- **Reentrancy:** `nonReentrant` on every claim + value-moving owner function, *and* strict
  **checks-effects-interactions** — the cooldown + the daily-cap counter are written **before**
  any external call (native send / token mint). Double-protected.
- **Sybil / drain:** the global rolling-24h `gmbDailyCap` bounds total GMB outflow regardless
  of address count; the per-wallet cooldown bounds each address.
- **Front-running:** harmless — each address claims for itself under its own cooldown; the only
  griefing vector is exhausting the *daily cap* (a bounded, by-design limit that protects the
  reserve), never theft of another user's drip or the reserve.
- **Access control:** `Ownable2Step` (no single-step ownership stranding); all config/recovery
  is `onlyOwner`. **Pausable** guardian can halt claims.
- Native sends via OZ `Address.sendValue`; ERC-20 recovery via `SafeERC20`; custom errors with
  zero-address/zero-amount/bounds checks; no unbounded loops.

**Tests — `contracts/test/faucet/GembaFaucet.t.sol` (23 tests, all pass):** happy-path GMB +
token claims; cooldown cannot be bypassed by retry; **reentrancy attacker contracts** for both
`claimGMB` (re-enters from `receive()`) and `claimToken` (hostile token whose `mint()`
re-enters) — both **defeated**; non-reentrant contract recipients still claim fine; rejecting
recipients only revert themselves; **global daily cap bounds a sybil swarm** + resets after the
window; **front-running per-address isolation**; empty-reserve revert; full **access-control**
matrix (every owner fn rejects non-owners); **pause** blocks/unblocks claims; Ownable2Step
transfer; and a **fuzz** invariant that a claim never pays more than the configured drip.

**Static analysis:** Slither — clean (only informational detectors: `block.timestamp` use for
the cooldown, the `last == 0` "never-claimed" sentinel, and an OZ pragma-range note — none are
vulnerabilities).

**Live verification (2026-06-27):** a fresh wallet successfully claimed 0.1 GMB and 10,000 USDT
from `0x0147…` on the live `gemba-testnet-1`, with the cooldown correctly set afterwards.

To re-run: `cd contracts && forge test --match-path 'test/faucet/GembaFaucet.t.sol' -vv`.
