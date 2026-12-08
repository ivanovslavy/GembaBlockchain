# Runbook: Hyperlane NFT bridge, stage 1 test (Gemba testnet ↔ Sepolia)

> Detailed plan for stage 1 of [`../hyperlane-nft-bridge-plan.md`](../hyperlane-nft-bridge-plan.md).
> Written 2026-12-08, **not started**. It starts only on the owner's "go".
> Chain: Gemba testnet `gemba-testnet-1`, EVM chainId **821207**. Target: **Sepolia** (11155111).
> Contracts deployed here survive the testnet's move to the home Pi 5 (same chain, see the
> ceremony runbook Phase 0.5), so nothing has to be redone after the move.

## 0. Goal and pass criteria
Prove, on testnets, that a GembaTicket `EventContract721` ticket can be bridged Gemba → Sepolia
and back with Hyperlane Warp Routes, and that every safety property holds:

| ID | Property | Pass |
|---|---|---|
| T1 | Ended-event ticket bridges Gemba → Sepolia | wrapped token minted to the recipient on Sepolia, same `tokenId`, original held by the collateral contract |
| T2 | Bridge back Sepolia → Gemba | wrapped token burned, original released to the recipient |
| T3 | Metadata | `tokenURI` on Sepolia resolves (ipfs:// through our gateway) and shows in a wallet/explorer |
| T4 | Activated (venue-scanned) ticket of a live event | `transferRemote` reverts (`TransferLocked`), nothing sent |
| T5 | Not the owner | bridging someone else's ticket reverts |
| T6 | Replay | re-submitting a delivered message to the Mailbox reverts (already delivered) |
| T7 | Double spend | after T1, the original can't be transferred or bridged again; the wrapped token can't be bridged back twice |
| T8 | Forged message | a message signed by a non-ISM key is rejected on both sides |
| T9 | Relayer down | message sent while the relayer is stopped is delivered after restart, exactly once |
| T10 | Validator down | no delivery while the validator is down (ISM threshold not met); delivered after it returns |
| T11 | Cosmos-EVM JSON-RPC compatibility | agents index Gemba without errors for ≥24 h (logs, gas estimation, `eth_getLogs` ranges) |
| T12 | Round-trip of 3 tickets in a row + one after a Gemba node restart | all delivered, no stuck message |
| T13 | Marketplace compatibility: the bridged ticket sells on Sepolia through **Seaport** (the protocol OpenSea uses) for **ETH** (native), then test **USDC**, then **USDT**, then **EURC** | seller receives exactly the price minus 0 fees, buyer owns the tokenId; then the buyer bridges it back to Gemba (T2 path) |

Every result goes into `docs/test-run-YYYY-MM-DD-hyperlane-sepolia.md` (command, tx hash, outcome).

## 1. Resources

**Machines**
- **Laptop**: Hyperlane CLI, deploy scripts, foundry. Helper files stay here, per the "no scaffolding
  on production servers" rule.
- **Home Raspberry Pi 5 `.11`** (8 GB, SD card; address in `docs/SERVER-TOPOLOGY.local.md`): runs the agents for
  the test window (2–3 days):
  - validator for origin **gembatestnet**, about 100–300 MB RAM
  - validator for origin **sepolia**, about 100–300 MB RAM
  - relayer for both directions, about 0.5–1 GB RAM and about 1 GB disk
  - **total: under 1.5 GB RAM, under 2 GB disk.** No chain node runs on the Pi. The agents only call RPC.
  - Fallback if the Pi is busy or the agents won't run on arm64: run them on the laptop, which then
    stays on for the test window.

**RPC**
- Gemba testnet: the existing public endpoint (`rpc1/2/3.gembascan.io`).
- Sepolia: the existing provider (Infura key, as GembaPay uses). Never commit the key.

**Funds: donor = `0x8eB8Bf106EbC9834a2586D04F73866C7436Ce298` ("e298", owner 2026-12-08)**
- e298 funds every test key with **SepoliaETH and testnet GMB**, and **everything unspent goes back to
  e298** at the end (section 9). Log each top-up and each refund (tx hash) in the test-run doc.
- 🔴 e298 also holds **real mainnet value** on Ethereum. Its key is used here only to send funds
  on **Sepolia and Gemba testnet**, never on a mainnet RPC. Script guard: refuse to send unless
  `eth_chainId` is 11155111 or 821207. Copy the address from this doc or the code, never from tx
  history (address poisoning, the fake e298 look-alikes).
- **Test tokens (owner 2026-12-08): only the existing ones, all supplied by e298.** Balances read on-chain 2026-12-08:

  | Chain | Token | Address | Decimals | e298 balance |
  |---|---|---|---|---|
  | Sepolia | ETH (gas) | native | 18 | 419.38 |
  | Sepolia | USDC (GembaPay test) | `0xC4De068C028127bdB44670Edb82e6E3Ff4113E49` | 6 | 97,692.59 |
  | Sepolia | USDT (GembaPay test) | `0x00D75E583DF2998C7582842e69208ad90820Eaa1` | 6 | 67,946.81 |
  | Sepolia | EURC (GembaPay MockEURC) | `0x2FCb50B9cA1cf336a287C1b9987720FC541260B4` | 6 | 96,150.41 |
  | Gemba testnet | GMB (gas) | native | 18 | 98,884.84 |
  | Gemba testnet | USDT (faucet) | `0xF61647866ad7be8137230Ad688092D2f3F4A1666` | 6 | 99,780 |
  | Gemba testnet | USDC (faucet) | `0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF` | 6 | 99,850 |
  | Gemba testnet | EURC (faucet) | `0x7Ff43282d7939418a3f0A308E2d48Dd93536044e` | 6 | 100,000 |

  **Use:**
  - Sepolia ETH and GMB pay the gas.
  - The Sepolia USDC/USDT/EURC pay the T13 Seaport sales (e.g. 10 each, buyer = a test key funded by e298).
  - The bridge itself moves NFTs only and needs no stablecoin.
  - The Gemba-side stablecoins are not needed: no marketplace on Gemba, by decision. They stay with e298.
- Deployer: about **0.3–0.5 SepoliaETH** for the Hyperlane core already on Sepolia (we only deploy
  the warp route + ISM there) and test transfers, plus **testnet GMB** (from e298).
- Relayer key: about 0.1 SepoliaETH + some GMB, to pay for delivery transactions on both chains.
- Validators: a little gas on their origin chain for the one-time `ValidatorAnnounce`.

**Keys (fresh, test-only, NEVER reused on mainnet)**
- `hl-deployer`, `hl-validator-gemba`, `hl-validator-sepolia`, `hl-relayer`.
- Generated on the laptop. Stored only in a gitignored file (`*.local.*`) / the agents' env file on the Pi
  with mode 600. Delete them after the test (section 9).

## 2. Step 0: pre-checks (read-only)
1. Pi `.11`: free RAM/disk, and what runs there (EduChain Arena agents). Need ≥ 2 GB free RAM.
2. Hyperlane agent image: does `hyperlane-agent` publish **linux/arm64**? Check with
   `docker buildx imagetools inspect`. If not: build from source on the Pi (`cargo build --release`
   of `rust/main`, one-time, about 1 h), or use the laptop fallback.
3. Hyperlane CLI version (`npx @hyperlane-xyz/cli --version`). Read the current docs for:
   - ERC721 warp route config (field/type for NFT collateral and synthetic)
   - the multisig ISM config
   
   Commands below show the shape. **Verify flags against the version in use.**
4. Sepolia balance of the deployer, and testnet GMB balance.
5. Sepolia: Seaport 1.6 is deployed (canonical address per the Seaport repo, `eth_getCode` ≠ 0x) for T13.
6. Gemba RPC: `eth_chainId` = `0xc87d7`; `eth_getLogs` over a 10k-block range answers. Note the max range if it errors.
7. Verify that Hyperlane does not depend on the canonical CREATE2 factory (see ceremony runbook, Phase 5, 0a).
   On the testnet the factory exists; on a fresh mainnet it doesn't.

## 3. Step 1: register Gemba testnet in a local Hyperlane registry
On the laptop, a local registry (not a PR to the public one):
- `chains/gembatestnet/metadata.yaml`:
  - `chainId: 821207`, `domainId: 821207`, `protocol: ethereum`, `name: gembatestnet`
  - `nativeToken: {name: GMB, symbol: GMB, decimals: 18}`
  - `rpcUrls`, `blockExplorers` (testnet.gembascan.io)
  - `blocks: {confirmations: 1, reorgPeriod: 0 or 1, estimateBlockTime: 2.4}`. CometBFT has instant finality, so no reorgs.
- Sepolia metadata comes from the public registry.

## 4. Step 2: Hyperlane core on Gemba testnet
- `hyperlane core init` then `hyperlane core deploy --chain gembatestnet`. This deploys:
  - Mailbox, ProxyAdmin
  - default ISM, default + required hooks (MerkleTreeHook)
  - ValidatorAnnounce
  - IGP (or a no-op hook for the test)
- **Default ISM on Gemba** = `messageIdMultisigIsm`, validators = [`hl-validator-sepolia`], threshold 1
  (verifies messages coming FROM Sepolia).
- Owner for the test: `hl-deployer`. On mainnet the owner is the **Timelock** (section 10).
- Record all addresses in `docs/testnet-deployments.md` (Hyperlane section).

## 5. Step 3: the test NFTs (GembaTicket `EventContract721`)
Deployed by `hl-deployer` directly, or through `PlatformRegistry` if that is simpler. The GembaTicket backend is not involved:
- **Event A**: mint 4 tickets to a test wallet, then `endEvent`. Transfers are unlocked, and this is the bridge subject.
- **Event B**: mint 2 tickets; **activate** 1 (simulated venue scan), don't end the event. This is the lock test (T4).
- Metadata: ipfs:// CIDs pinned on our gateway (same as real tickets).

## 6. Step 4: the warp route (ERC721)
- `hyperlane warp init` then `hyperlane warp deploy`:
  - **gembatestnet**: ERC721 **collateral** on Event A's contract
  - **sepolia**: ERC721 **synthetic** (`HypERC721`), name/symbol from Event A
- **ISM of the Sepolia synthetic** = `messageIdMultisigIsm`, validators = [`hl-validator-gemba`], threshold 1.
  This is set **explicitly on the route**. Sepolia's default ISM only trusts validators of chains in
  the public registry, and ours isn't there.
- Hooks: MerkleTreeHook; gas payments **not enforced** for the test (the relayer config uses `gasPaymentEnforcement: none`).
- A route serves exactly one collection, so Event B gets no route. T4 tests the revert on a
  second route for Event B, deployed the same way (cheap), or by calling Event A's route with an
  Event-B-style locked token. Pick whichever the contracts allow. Recommended: a route for Event B
  too, because that mirrors production (one route per event).

## 7. Step 5: agents on the Pi
- Validator `gembatestnet`:
  - `--originChainName gembatestnet`
  - `--checkpointSyncer.type localStorage --checkpointSyncer.path /var/lib/hyperlane/gemba`
  - `--validator.key` from the env file
  - `--reorgPeriod` per metadata
- Validator `sepolia`: same, `--originChainName sepolia`, its own path and key.
- Relayer:
  - `--relayChains gembatestnet,sepolia`
  - `--allowLocalCheckpointSyncers true`
  - `--gasPaymentEnforcement '[{"type":"none"}]'`
  - its own key, DB at `/var/lib/hyperlane/relayer`
- Run as docker containers or systemd units with `MemoryMax`, `Restart=on-failure`, logs to journald.
- Before tests: each validator has announced (`ValidatorAnnounce`), and the relayer logs show both chains indexed.

## 7b. Automated e2e suite
The tests are not only run by hand. `security/e2e/hyperlane-bridge-e2e.sh` (written in this stage,
kept in the repo, laptop-run) drives T1–T10, T12 and T13 end-to-end, and T11 as a separate soak check:
- **Input:** a `config.local.sh` (gitignored) with RPCs, route/Mailbox addresses and test keys.
- **What it does per test:** the transactions, waits for delivery (with timeout), reads the result
  on-chain on BOTH sides (owner of tokenId, balances, `delivered(messageId)`), and prints raw values
  before PASS/FAIL. A test that can't reach its condition is FAIL, never "skipped".
- **Agent tests (T9/T10):** stop/start the agent over SSH on the Pi.
- **Output:** a log + summary table, attached to the test-run doc. Exit code ≠ 0 on any FAIL.
- **Reused later:** before stage 2 (target chain), before the mainnet Hyperlane deploy, and after every
  chain upgrade that touches JSON-RPC/EVM, rehearsed first on the Pi testnet.
- **Also covers the funding:** the run starts with "top up from e298" and ends with "refund to e298"
  (section 9), and asserts the balances.

## 8. Step 6: run the tests (T1–T12)
Order: T11 runs in the background the whole time. Then T1 → T3 → T2 → T7 → T4 → T5 → T6 → T8 → T9 → T10 → T12 → T13.
- T6 replay: take the delivered message + metadata from the relayer log and call `Mailbox.process` again.
  It must revert.
- T8 forged: sign a checkpoint with a random key and call `process`. It must revert in the ISM.
- T9/T10: `systemctl stop` the agent, send, wait 5 min (nothing delivered), start, confirm delivery once.
- T12: restart one Gemba validator node during a transfer (testnet ops rules apply: one at a time).

## 9. Step 7: close the test
1. Write `docs/test-run-…-hyperlane-sepolia.md` with every T result and tx hash. Commit + push.
2. **Refund to e298:** sweep every test key on **both** chains (SepoliaETH, GMB and any test USDC/USDT/EURC) back to e298,
   keeping only the exact gas for the sweep transaction itself. Then check that each test key's balance is
   ≈0 on both chains, and that e298's balance = start − total spent (cross-check with the top-up/refund log).
3. Stop and remove the agents and their data on the Pi. Only after the refund is verified, delete the four test keys.
3. Contracts stay deployed (harmless, the addresses are documented). The route is useless without the agents.
4. Owner decisions before stage 2: target chain (Base recommended); 1155 events; bridging only after `endEvent`.

## 10. What carries over to mainnet
- **Hyperlane core in the launch deploy:** Mailbox, ISM, hooks, ValidatorAnnounce, deployed in ceremony
  **Phase 5** together with Governance/DEX/Apps (transactions after block 1, nothing in `genesis.json`).
  **Owner = Timelock**, never an EOA.
- **Validator + relayer keys** are generated in the **key ceremony**, at the same grade as chain keys.
  The bridge is exactly as secure as these keys. Mainnet ISM: ≥2-of-3 validators on different machines.
- **No warp routes at launch.** Routes are created per ended event, automated, after stage 1 passes and the
  target chain is chosen.
- Add the mainnet agent hosts to the topology (not the Pi testnet box), with monitoring/alerts like the chain watchdog.
- Add `gemba` to the public Hyperlane registry (PR) only when routes go live, so the Hyperlane explorer shows messages.

## Estimated effort
Step 0–5: about 1 day. e2e script + tests: 1–1.5 days plus the 24 h T11 soak. Close: about 2 h. **Total 2–3 days**, Pi tied up for that window.
