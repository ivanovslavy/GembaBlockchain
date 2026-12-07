# Public RPC, archive & explorer topology — `gemba-testnet-1`

Set up 2026-06-08. Redundant public EVM JSON-RPC + a **dedicated explorer/archive box** so no
validator carries the heavy serving load.

## Update 2026-06-08 — explorer + archive moved off the validators
The archive node + Blockscout explorer used to be co-hosted on the `.82` validator, which
overloaded it (the stress-test lesson). They were **migrated to a dedicated Contabo box
`13.140.148.137`** (6 vCPU / 12 GB / 200 GB, 12 GB swap). `.82` is now a **lean validator only**
(RAM dropped ~7 GB → ~1.8 GB). The landing `gembachain.io` + the DEX `swap.gembachain.io` moved
to `46.225.1.162` (gembait box). Explorer reads **locally** from its co-located archive
(`host.docker.internal:8545`), no external API calls.

## Update 2026-06-29 — GembaScan (explorer) moved to its OWN NVMe box

Blockscout was **split off `.137` onto a dedicated box** to end the CPU/RAM contention that made the
indexer lag (on the 6c/12GB `.137` the gembad archive + Elixir indexer + Postgres starved each other —
measured 9.6/12GB RAM used, load ~4.5; disk only 12–33% busy ⇒ the bottleneck was CPU+RAM, not disk).

- **New explorer box: `213.136.85.32`** — Contabo **Cloud VPS 20 NVMe** (6 vCPU / 12GB / 100GB,
  "Hub Europe", Ubuntu 24.04, key-only SSH, ufw 443-from-Cloudflare-only). Runs the `gembascan`
  Blockscout stack **only** (backend 9.0.2 / frontend v2.3.0 / postgres 16 / redis 7 / verifier 1.9.0).
- **`.137` becomes archive-only** — keeps the `pruning=nothing` gembad archive; no Blockscout on it anymore.
- **Archive RPC link:** the new box reaches `.137`'s archive RPC over a hardened **autossh tunnel**
  (`archive-rpc-tunnel.service`): `0.0.0.0:8545+8546` on the new box → `.137` `127.0.0.1:8545/8546`,
  via a dedicated key restricted on `.137` with `restrict,permitopen="127.0.0.1:8545",permitopen="127.0.0.1:8546"`.
  The archive RPC stays **private, never public** (hard rule). 1.16ms between the boxes ⇒ indexing isn't slowed.
- **Procedure:** [`runbooks/explorer-migration.md`](runbooks/explorer-migration.md).
- **Cutover:** the public hostnames (`testnet.gembascan.io`, `gembascan.io`) flip to the new box in
  Cloudflare once it finishes re-indexing. Because these records are **Cloudflare-proxied (orange)**,
  switching the origin IP propagates at the CF edge in **seconds — no DNS TTL change needed**. `.137`
  stays up for instant rollback; the table below flips on cutover.

## Public endpoints (EVM JSON-RPC, chainId **821207**)
**Primary = `rpc1`; fallbacks `rpc2`, `rpc3`.** As of **2026-06-25** the archive node is **no longer
a public wallet RPC** — it serves the explorer only. The old `testnet.gembascan.io/rpc` was overloaded
(it shares the box with Blockscout indexing) and hung on batched JSON-RPC, which broke MetaMask balance
reads + tx building (pentest P-2/P-5). It was de-advertised everywhere and its `/rpc` repointed to `rpc1`
so already-configured clients keep working.
| URL | Origin | Node type | Notes |
|---|---|---|---|
| `https://rpc1.gembascan.io` (**primary**) | .83 (gemba-tn-contabo-2) | pruned validator | nginx TLS + **single CORS** + rate-limit, Cloudflare-only |
| `https://rpc2.gembascan.io` | .84 (gemba-tn-contabo-3) | pruned validator | same |
| `https://rpc3.gembascan.io` (**added 2026-06-25**) | .82 (gemba-tn-contabo-1) | pruned validator | same — added to move wallet/dapp RPC off the archive |
| ~~`testnet.gembascan.io/rpc`~~ | .137 archive | archive | **REMOVED 2026-06-26** — public `/rpc` returns **`410 Gone`** (pentest P-2); the archive serves the explorer only and reads the node internally on `127.0.0.1:8545` |

Web / explorer hosts:
| Host | Box | Serves |
|---|---|---|
| `testnet.gembascan.io`, `gembascan.io`, `www` | **13.140.148.137** | GembaScan (Blockscout) only — public `/rpc` removed (`410`, P-2); reads the node internally on `127.0.0.1:8545` |
| `gembachain.io`, `www` | **46.225.1.162** | landing site (Apache static, `/gembachain.io/dist`) |
| `swap.gembachain.io` | **46.225.1.162** | GembaSwap DEX UI (`/swap.gembachain.io/dist`) — our own swap app, **no platform fees**; GMB↔WGMB wrap/unwrap is free (1:1); ERC-20 swaps via GembaSwap V2. Linked prominently from gembachain.io (nav + hero + footer). |
| `addresses.gembachain.io` | **46.225.1.162** | official address directory (`/addresses.gembachain.io`, static) — testnet/mainnet tabs; genesis reserves, governance, DEX (Router V2/WGMB/Factory), validators; copy + GembaScan links. Linked from gembachain.io (nav + footer). |

All Cloudflare A records, **Proxied (orange)**, SSL **Full (strict)** (`.137` uses the
`*.gembascan.io` origin cert; `.162` uses the `*.gembachain.io` origin cert). MetaMask works with
any RPC (chainId 821207, symbol GMB). Redundant: if one endpoint dies, the others serve.

## SEO / AI discoverability (gembachain.io)
The landing carries full SEO + AI metadata: canonical + OG/Twitter (absolute images) + robots
directives; **JSON-LD** (Organization `GEMBA EOOD` + WebSite); `robots.txt` (allows all + explicit
AI bots: GPTBot, ClaudeBot, PerplexityBot, Google-Extended, CCBot, Applebot-Extended…) + `sitemap.xml`;
and `llms.txt` / `llms-full.txt` / `ai.txt` for AI systems (in `frontend/landing/public/`).

## Layered architecture (why this shape)
- **Consensus** = 4 validators over P2P (`:26656`), independent of RPC. **If every public RPC
  dies, the chain keeps producing blocks** — RPC is only the "front desk" (read/submit access),
  not the network's liveness. (Verified during stress testing: explorer/RPC overloaded, chain
  never halted.)
- **Live RPC** (dapps, MetaMask): `rpc1` + `rpc2` (pruned) + the `.82` archive. Pruned nodes
  serve latest/recent state cheaply — that covers the vast majority of dapp calls.
- **Historical / explorer**: the `.82` **archive node** (`pruning=nothing`) keeps ALL state from
  genesis (old balances/storage at any height, `debug_trace`/internal txs) → feeds Blockscout.
  One archive is functionally enough; pair it with several cheap pruned RPC nodes for live-traffic
  redundancy (this setup).

## Protection on the validator RPC nodes (.83 / .84)
A validator's #1 job is signing blocks reliably; exposing RPC adds attack surface, so it is
locked down:
- gembad `[json-rpc]` bound to **127.0.0.1:8545** (+ `enable-indexer=true` for receipts) — the
  raw port is never public.
- **nginx** on `:443` (reuses the `*.gembascan.io` Cloudflare origin cert) → `127.0.0.1:8545`;
  `limit_req` **25 r/s per IP** (burst 50); CORS for browser dapps; `real_ip` from Cloudflare.
- **ufw**: `443` allowed **only from Cloudflare IPv4 ranges** (origin can't be hit directly;
  all traffic goes through the CF edge, which adds DDoS/rate protection).
- Config files: `/etc/nginx/sites-available/rpc.conf`, `/etc/nginx/conf.d/{cf-realip,ratelimit}.conf`,
  cert at `/etc/ssl/cloudflare/gembascan-origin.{pem,key}`.
- Trade-off: even rate-limited, RPC on a validator is residual risk. For maximum safety use
  **dedicated non-validator RPC nodes**. Acceptable on testnet; reconsider for mainnet.

## node2 (.100 "jellyfin", LAN)
Runs gembad via **Docker** with `--json-rpc.enable=true --json-rpc.address 0.0.0.0:8545` baked
into its systemd `ExecStart` → RPC is **LAN-exposed** (pre-existing; app.toml is ignored for it).
Not part of the public set. Behind home NAT (not internet-reachable). Fine as a personal/LAN node.
Today it also runs **testnet val3** (Docker `gembad-node2`).

> **UPDATED 2026-12-08 (owner):** the testnet is **kept alive** and moves to a home **Raspberry Pi 5** (16 GB, NVMe): one `gembad` as sole validator + archive, plus Blockscout. Same chain (phased unbond, no re-genesis), same hostnames `rpc1/2/3` / `testnet.gembascan.io` via Cloudflare Tunnel; every upgrade is rehearsed there before mainnet. All current boxes go to mainnet. Procedure: `docs/runbooks/mainnet-genesis-ceremony.md` Phase 0.5. The `.100` on-demand model below is superseded.

**Future strategic role (DECIDED 2026-06-29):** after mainnet launch, `.100` becomes the **on-demand
testnet host**. The always-on public `gemba-testnet-1` is **retired when mainnet is prepared** (its
Contabo servers are reused for mainnet — see "Testnet → mainnet transition" below). Thereafter a small
**4-validator testnet** is spun up **locally on `.100`** (i3-13100 / 15GB / real NVMe — benchmarks
better on disk than the Contabo VPSs) **only to rehearse a binary/consensus upgrade before it touches
the value-bearing mainnet**, then torn down. Recreate it from the genesis generators on demand. Never
test an upgrade directly on mainnet.

## Archive on a home/residential box? — No
Technically a node catches up after **short** outages (block-sync from peers); but for an
**archive** a **long** outage is risky (peers prune `default`, so a stale gap may be unfillable
without a snapshot). More importantly, the **public explorer reads from the archive** — putting it
on a residential/intermittent box ties explorer availability to home internet/power, cripples the
heavy indexer over residential bandwidth, and piles load on a box that also runs a validator. Keep
the public archive in a datacenter. `jellyfin` is fine for a *personal pruned* node, not the public
archive.

## Mainnet — RPC policy (DECIDED 2026-06-25)
Mainnet (`gemba-1`, EVM chainId **821206**) is a **separate chain** → its own archive + explorer +
public RPC set (can't share testnet's).

> **MAINNET RPC DOMAINS (DECIDED 2026-07-17):** fresh subdomains **`gmb1.gembascan.io` → .82,
> `gmb2` → .83, `gmb3` → .84** — deliberately different from the testnet's `rpc1/2/3` so a stale
> wallet/integration config can never silently hit the other network; `rpc1/2/3` die with the
> testnet. Display name in wallets/registries: **"Gemba"** (Cosmos chain-id stays `gemba-1`).

**Operator decision:** mainnet uses the **same model as testnet — the validators serve the public RPC**,
just on **more powerful servers**. We will **NOT** stand up separate dedicated RPC-only servers (cost;
and the network is not under real load). The residual "RPC-on-a-validator" risk is **accepted**, mitigated
by beefier hardware + Cloudflare rate-limiting + ufw (CF-only) + single-CORS nginx.

**HARD RULE — RPC must NEVER live on the archive node or the explorer host.** That was the exact root of
the testnet incident (pentest P-2/P-5): the archive box also runs Blockscout indexing → it overloads and
**hangs on batched JSON-RPC**, so wallets read **0 balance / "Fund your wallet"** and can't build txs.
Keep them strictly separated:
- **Public RPC** → validator nodes only (beefier boxes), behind single-CORS nginx + rate-limit + CF-only ufw.
- **Archive node** → explorer/indexing ONLY; never advertised or used as a wallet RPC.

**HARD RULE — one validator = one box. No co-located blockchain nodes.** A validator box runs
**only** its `gembad` validator (plus the lightweight RPC front-desk, per the rule above) — never a
second chain node or other heavy daemon. Proven on testnet by the 2026-06-26 overnight soak: `.82`
(4-core / 8 GB) also ran a **Qortal** node, leaving only ~1.8 GB RAM free at idle; under a *moderate*
~24 tps/box load it ran out of headroom, **missed its signing window, and was downtime-jailed ~22 min
into the run** — while the other validators (no co-tenant; the 8-core `.100` especially) sailed through.
The chain stayed live on 3/4 and `slashfunds` preserved supply, but a jailed validator is lost capacity
and, at scale, a liveness risk. Size each validator box for `gembad` **alone**, with real CPU/RAM
headroom; put Qortal / other nodes / load generators on **separate** machines. (See
`docs/runbooks/distributed-load-test.md` for the soak data.)

## Mainnet hardware plan (DECIDED 2026-06-26)
Concrete box sizing, derived from the testnet load + soak tests:

- **Validators — 4× small boxes (≈ Contabo VPS 10: 4 vCPU / 8 GB / NVMe), one `gembad` each.**
  A *pure* validator on 4c/8GB handled the load tests without trouble (the testnet validators
  that struggled only did so when a co-tenant — Qortal — shared the box, per the "one validator =
  one box" rule above). So each mainnet validator gets its own clean 4c/8GB box; the public wallet
  RPC front-desk (nginx + rate-limit + CF-only) rides on these, nothing else.
- **Archive + explorer — split across 2× mid boxes (≈ Contabo VPS 30: 8 vCPU / 24 GB / 200 GB
  NVMe each).** One box runs the **archive node** only, the other runs **Blockscout** (indexer +
  Postgres + frontend) only. Splitting removes the CPU contention seen on testnet (where `gembad`
  tracing + the Elixir indexer fought for 6 shared cores → load 10 → the explorer lagged ~7 h under
  a 1 M-tx soak). Each role now has its own cores + its own growing disk. **Use NVMe, not SSD**
  (archive state + Postgres are I/O-heavy); **disk is the long-term limit — expand each box's volume
  as the archive / DB grow.**

**Explorer → node RPC link (changed by the split).** Because the archive node and Blockscout are now
on **separate boxes**, Blockscout no longer reads a *local* RPC (`host.docker.internal:8545`). It
reaches the node **over the network via a DNS name** (e.g. `archive-rpc.<...>`). Two hard constraints:
- It **must point at the debug/trace-enabled archive node** (Blockscout's `ETHEREUM_JSONRPC_TRACE_URL`
  needs `debug_trace*` to index **internal transactions** — required to show what factory-created
  contracts like Escrow clones / DEX pairs actually did). The **public wallet RPC (validators) has
  `debug` disabled**, so it **cannot** serve as the explorer's trace source — only the archive can.
- That archive RPC stays **firewalled to the explorer box's IP only** (ufw / private network), **never
  open to the public internet** — it is an internal indexer feed, not a public wallet RPC, so the
  "no public RPC on the archive" hard rule still holds. The DNS name is just how the explorer finds it.

Other notes:
- Validators distribute across independent operators over time (not all founder-run).
- The mainnet archive will be **heavier** (real traffic) → size disk/RAM bigger.
- One well-resourced box can co-host mainnet + testnet explorer+archive (separate processes/ports/
  data-dirs); testnet can be downsized after mainnet launch.

## Testnet → mainnet transition (DECIDED 2026-06-29)

**The public testnet is NOT kept running in parallel with mainnet.** When mainnet is prepared:
1. **`gemba-testnet-1` is stopped** and its **Contabo servers are reused for mainnet** — validators
   `.82/.83/.84`, archive `.137`, and the dedicated explorer box `213.136.85.32` are cleaned and
   re-provisioned for `gemba-1` (EVM `821206`). No separate fleet is bought.
2. **Ongoing testing thereafter is local:** a **4-validator testnet on the home box `.100`** (jellyfin),
   spun up **on demand** from the genesis generators **only to rehearse a binary/consensus upgrade
   before applying it to the value-bearing mainnet**, then torn down. (For a single non-consensus
   upgrade a 1-validator devnet suffices; use 4 to exercise BFT/coordination.)

Rationale: at launch there are ~no users and ~no GMB value, so paying to keep a full parallel public
testnet is waste; the rule "never test an upgrade on mainnet first" is satisfied by the cheap on-demand
local testnet. Mirrored in `docs/SERVER-TOPOLOGY.md` and `CLAUDE.md §13`.
