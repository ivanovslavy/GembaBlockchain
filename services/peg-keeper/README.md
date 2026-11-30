# peg-keeper — GembaBlockchain TESTNET stablecoin peg (29.11.2026)

🔴 **TESTNET ONLY.** Holds 1 GMB = 1 EURC = €1 and 1 USDT = 1 USDC = $1 on gemba-testnet-1, EUR/USD live from GembaPay.
Addresses, numbers and the mechanism: [`docs/testnet-deployments.md`](../../docs/testnet-deployments.md) → "Pegged test stablecoins".

- `src/index.js` — the service loop (every `INTERVAL_SEC`, default 60); `--once` = one cycle + JSON report.
- `src/keeper.js` — one cycle: rate (GembaPay → GembaPeg, Chainlink guard) · pools back to the peg · stock refill.
- `src/lib.js` — addresses, ABIs, pool math, rate sources.
- `scripts/setup-testnet.js` — one-time setup (deploy GembaPeg, minters, reserve, six pools, keeper stock). Idempotent;
  run from the laptop with the founder key file (`KEY_FILE`), or on an anvil fork with `IMPERSONATE=1 ALLOW_FORK=1`.
  On the laptop use `NODE_OPTIONS=--dns-result-order=ipv4first` (node timed out on IPv6 to rpc*.gembascan.io).
- `systemd/gemba-peg-keeper.service` — on .162: `/opt/gemba-peg-keeper`, user `gembapeg`, `.env` (600) holds
  `KEEPER_PK` + `PEG`. The key was generated ON the server and never left it.
- `abi/GembaPeg.json` — ABI + bytecode built from `contracts/src/peg/GembaPeg.sol` (solc 0.8.24, cancun, 200 runs).
- `src/mailer.js` — alert mail: from `GembaChain Peg Keeper <testnet@gembachain.io>` via `mail.gembamail.com:587` to
  `alerts@gembamail.com` (same relay/sender as the other listeners on .162). Mail after 3 failing cycles in a row, a
  reminder at most every 60 min while it lasts, one "recovered" mail. SMTP_* / MAIL_* are in the service `.env` only.
- RPC load (30.11.2026): all services on .162 reach rpc1/2/3 from ONE IP, and each node's nginx allows 25 req/s per IP
  (burst 50, then **503**). The keeper therefore starts every cycle at the next node (rpc1 → rpc2 → rpc3), sends at
  most one call per `RPC_MIN_GAP_MS` (default 100 ms ≈ 10 req/s) and retries once after 1 s on 503/429. Before this,
  ~50 calls in one second at rpc1 made ~7 % of cycles fail (106 on 29.11).
