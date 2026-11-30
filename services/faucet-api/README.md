# faucet-api — gembachain.io testnet faucet backend (TESTNET ONLY)

Replaces direct wallet calls to the old `GembaFaucet` (anyone could script it). Now:

1. the user signs in with **Google** (verified email) or **GitHub** (account ≥ 30 days old);
2. passes **Cloudflare Turnstile** (same widget as the contact form; hostname + action pinned);
3. presses *Claim* → this service checks the **per-IP** limit (1 claim / 24 h), then the
   **relayer** sends `GembaFaucetV2.claim(user, wallet, assets)` and **pays the gas** — a brand-new
   wallet with 0 GMB can claim.

`GembaFaucetV2` (`contracts/src/faucet/GembaFaucetV2.sol`) accepts claims **only from the relayer**
and enforces on-chain: **1 GMB + 1 USDT + 1 USDC + 1 EURC per person per 24 h** (person =
HMAC(USER_SALT, provider:accountId), no PII on chain), the same per wallet, and a **global
rolling-24 h cap per asset** that bounds the damage of a stolen relayer key.

| Route (`/api/faucet/…`) | |
|---|---|
| `GET config` | enabled login providers |
| `GET auth/:provider` → `auth/:provider/callback` | OAuth (state cookie; PKCE for Google) → `gf_session` cookie (HttpOnly, SameSite=Lax, Secure) |
| `GET me[?address=]` | logged in? + per-asset readiness |
| `POST claim {address, turnstile}` | Origin-checked (CSRF); 401 / 400 / 403 / 409 / 429 / 502 |
| `POST logout` · `GET health` | |

Deploy: `/opt/gemba-faucet-api`, user `gembafaucet`, `systemd/gemba-faucet-api.service`,
`.env` (600) from `.env.example`. Apache on .162 proxies `gembachain.io/api/faucet/` →
`127.0.0.1:3116`. `CF-Connecting-IP` is trusted only because .162 accepts :443 from Cloudflare only.

Tests: `npm test` (unit) · `npm run test:e2e` (anvil + real contracts + mock Google/GitHub/Turnstile;
needs `forge build` in `contracts/`). The E2E covers: 0-GMB wallet claim, direct script call
rejected, same person/other wallet, other person/same wallet, same IP, bad/foreign/replayed
Turnstile, CSRF, forged cookie, bad address, too-new GitHub, unverified Google, forged state,
global cap, parallel double-click, next-day claim.
