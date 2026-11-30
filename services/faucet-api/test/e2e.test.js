// End-to-end: real GembaFaucetV2 + mock stablecoins on a local anvil chain, the real faucet-api
// HTTP app, and local mocks of Google / GitHub OAuth and Cloudflare Turnstile.
// Needs `anvil` (Foundry) and the forge build artifacts (cd contracts && forge build).
// Run: npm run test:e2e
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { loadConfig } from "../src/config.js";
import { createChain } from "../src/chain.js";
import { createApp } from "../src/app.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "../../../contracts/out");
const art = (f, c) => JSON.parse(fs.readFileSync(path.join(OUT, f, `${c}.json`), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ANVIL_PORT = 18645;
const ORIGIN = "https://gembachain.io";
const GMB = ethers.ZeroAddress;
let anvil, mock, server, base, provider, owner, faucet, tokens, relayer;
const usedTurnstile = new Set();
let tsN = 0;
const okToken = () => `ok-${++tsN}-${"x".repeat(12)}`;

// ── mocks: OAuth (google + github) and Turnstile ───────────────────────────────
function startMock() {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const send = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
        const form = new URLSearchParams(body);
        const auth = (req.headers.authorization || "").replace("Bearer ", "");
        if (req.url === "/token") return send({ access_token: form.get("code") });
        if (req.url === "/user/google") {
          const [, , name, flag] = auth.split("-"); // c-g-<name>[-unverified]
          return send({ sub: `g${name}`, email_verified: flag !== "unverified" });
        }
        if (req.url === "/user/github") {
          const [, , name, flag] = auth.split("-"); // c-h-<name>[-young]
          const age = flag === "young" ? 3 : 400;
          return send({ id: `h${name}`.length * 1000 + name.charCodeAt(0), login: name, created_at: new Date(Date.now() - age * 864e5).toISOString() });
        }
        if (req.url === "/turnstile") {
          const t = form.get("response") || "";
          if (usedTurnstile.has(t)) return send({ success: false, "error-codes": ["timeout-or-duplicate"] });
          usedTurnstile.add(t);
          if (t.startsWith("ok-")) return send({ success: true, hostname: "gembachain.io", action: "faucet" });
          if (t.startsWith("evil-")) return send({ success: true, hostname: "evil.example", action: "faucet" });
          return send({ success: false });
        }
        send({ error: "nope" }, 404);
      });
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

async function startAnvil() {
  anvil = spawn("anvil", ["--port", String(ANVIL_PORT), "--chain-id", "821207", "--silent"], { stdio: "ignore" });
  provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${ANVIL_PORT}`, 821207, { staticNetwork: true, cacheTimeout: -1 });
  for (let i = 0; i < 50; i++) { try { await provider.getBlockNumber(); return; } catch { await sleep(200); } }
  throw new Error("anvil did not start");
}

before(async () => {
  await startAnvil();
  owner = await provider.getSigner(0); // anvil's unlocked dev account — no key in this file
  const F = art("GembaFaucetV2.sol", "GembaFaucetV2");
  const M = art("MockStablecoin.sol", "MockStablecoin");
  const deploy = async (a, args = []) => {
    const c = await new ethers.ContractFactory(a.abi, a.bytecode.object, owner).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  tokens = { USDT: await deploy(M), USDC: await deploy(M), EURC: await deploy(M) };
  faucet = await deploy(F, [await owner.getAddress()]);
  relayer = ethers.Wallet.createRandom();
  await (await owner.sendTransaction({ to: relayer.address, value: ethers.parseEther("10") })).wait();
  await (await owner.sendTransaction({ to: await faucet.getAddress(), value: ethers.parseEther("50") })).wait();
  await (await faucet.setRelayer(relayer.address, true)).wait();
  await (await faucet.configureAsset(GMB, true, ethers.parseEther("1"), ethers.parseEther("100"))).wait();
  await (await faucet.configureAsset(await tokens.USDT.getAddress(), true, 1_000_000n, 100_000_000n)).wait();
  await (await faucet.configureAsset(await tokens.USDC.getAddress(), true, 1_000_000n, 100_000_000n)).wait();
  await (await faucet.configureAsset(await tokens.EURC.getAddress(), true, 1_000_000n, 3_000_000n)).wait(); // cap = 3 people

  mock = await startMock();
  const m = `http://127.0.0.1:${mock.address().port}`;
  const assets = [
    { symbol: "GMB", address: GMB, decimals: 18 },
    ...await Promise.all(Object.entries(tokens).map(async ([symbol, c]) => ({ symbol, address: await c.getAddress(), decimals: 6 }))),
  ];
  const cfg = loadConfig({
    SESSION_SECRET: "e2e-session-secret-0123456789abcdef", USER_SALT: "e2e-user-salt-0123", TURNSTILE_SECRET: "e2e",
    TURNSTILE_VERIFY_URL: `${m}/turnstile`, PUBLIC_URL: ORIGIN, COOKIE_SECURE: "false", IP_COOLDOWN_MS: "1500",
    GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec", GOOGLE_AUTH_URL: `${m}/auth`, GOOGLE_TOKEN_URL: `${m}/token`, GOOGLE_USER_URL: `${m}/user/google`,
    GITHUB_CLIENT_ID: "hid", GITHUB_CLIENT_SECRET: "hsec", GITHUB_AUTH_URL: `${m}/auth`, GITHUB_TOKEN_URL: `${m}/token`, GITHUB_USER_URL: `${m}/user/github`,
    RPC_URLS: `http://127.0.0.1:${ANVIL_PORT}`, FAUCET_ADDRESS: await faucet.getAddress(), RELAYER_PK: relayer.privateKey,
    ASSETS_JSON: JSON.stringify(assets), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "faucet-e2e-")),
  });
  const app = createApp({ cfg, chain: createChain(cfg.chain), log: process.env.E2E_LOG ? console : {} });
  server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}/api/faucet`;
});

after(() => { server?.close(); mock?.close(); anvil?.kill(); });

// ── helpers ────────────────────────────────────────────────────────────────────
const cookieOf = (r, name) => (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).find((c) => c.startsWith(`${name}=`));

async function login(provider_, code, { stateOverride } = {}) {
  const r1 = await fetch(`${base}/auth/${provider_}`, { redirect: "manual" });
  assert.equal(r1.status, 302);
  const state = new URL(r1.headers.get("location")).searchParams.get("state");
  const oauth = cookieOf(r1, "gf_oauth");
  const r2 = await fetch(`${base}/auth/${provider_}/callback?code=${code}&state=${stateOverride ?? state}`, { redirect: "manual", headers: { cookie: oauth } });
  return { flag: new URL(r2.headers.get("location")).searchParams.get("faucet"), session: cookieOf(r2, "gf_session") };
}

function claim(session, address, { ip = "10.0.0.1", turnstile = okToken(), origin = ORIGIN } = {}) {
  const headers = { "content-type": "application/json", "cf-connecting-ip": ip };
  if (session) headers.cookie = session;
  if (origin) headers.origin = origin;
  return fetch(`${base}/claim`, { method: "POST", headers, body: JSON.stringify({ address, turnstile }) })
    .then(async (r) => ({ status: r.status, ...(await r.json()) }));
}

const bal = async (addr) => ({
  GMB: await provider.getBalance(addr),
  USDT: await tokens.USDT.balanceOf(addr), USDC: await tokens.USDC.balanceOf(addr), EURC: await tokens.EURC.balanceOf(addr),
});
const fresh = () => ethers.Wallet.createRandom().address;
async function nextDay() {
  await provider.send("evm_increaseTime", [86_400]);
  await provider.send("evm_mine", []);
  await sleep(1600); // IP cooldown in this test is 1.5 s
}

// ── the scenarios ──────────────────────────────────────────────────────────────
let alice, aliceWallet;

test("config lists both login providers", async () => {
  const j = await (await fetch(`${base}/config`)).json();
  assert.deepEqual(j.providers.sort(), ["github", "google"]);
  assert.equal(j.faucet, await faucet.getAddress());
});

test("health reports relayer + reserve", async () => {
  const j = await (await fetch(`${base}/health`)).json();
  assert.equal(j.ok, true);
  assert.equal(j.isRelayer, true);
  assert.equal(j.faucetGmb, "50.0");
});

test("claim without login → 401", async () => {
  assert.equal((await claim(null, fresh())).status, 401);
});

test("google login works; a brand-new 0-GMB wallet receives 1 GMB + 1 of each stablecoin", async () => {
  ({ session: alice } = await login("google", "c-g-alice"));
  assert.ok(alice);
  aliceWallet = fresh();
  assert.equal((await bal(aliceWallet)).GMB, 0n);
  const r = await claim(alice, aliceWallet);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.sent.map((s) => s.symbol), ["GMB", "USDT", "USDC", "EURC"]);
  assert.deepEqual(await bal(aliceWallet), { GMB: 10n ** 18n, USDT: 1_000_000n, USDC: 1_000_000n, EURC: 1_000_000n });
});

test("a script calling the contract directly is rejected (NotRelayer)", async () => {
  const attacker = await provider.getSigner(3);
  const f = faucet.connect(attacker);
  await assert.rejects(f.claim(ethers.id("anyone"), await attacker.getAddress(), [GMB]), /NotRelayer|reverted/);
});

test("same person, second wallet, other IP, same day → refused (on-chain per-person limit)", async () => {
  const w = fresh();
  const r = await claim(alice, w, { ip: "10.0.0.2" });
  assert.equal(r.status, 429);
  assert.equal(r.error, "cooldown");
  assert.equal((await bal(w)).USDT, 0n);
});

test("another person (github) into the SAME wallet, same day → refused (per-wallet limit)", async () => {
  const { session: bob } = await login("github", "c-h-bob");
  const r = await claim(bob, aliceWallet, { ip: "10.0.0.3" });
  assert.equal(r.status, 429);
  assert.equal(r.error, "cooldown");
});

test("another person from alice's IP, same day → refused (per-IP limit)", async () => {
  const { session: carol } = await login("github", "c-h-carol");
  const r = await claim(carol, fresh(), { ip: "10.0.0.1" });
  assert.equal(r.status, 429);
  assert.equal(r.error, "ip_limit");
});

test("bad / foreign-site / replayed Turnstile → 403", async () => {
  const { session: dave } = await login("google", "c-g-dave");
  assert.equal((await claim(dave, fresh(), { ip: "10.0.1.1", turnstile: "bad-xxxxxxxxxxxx" })).error, "turnstile_failed");
  assert.equal((await claim(dave, fresh(), { ip: "10.0.1.1", turnstile: "evil-xxxxxxxxxxx" })).error, "turnstile_failed");
  const t = okToken();
  assert.equal((await claim(dave, fresh(), { ip: "10.0.1.1", turnstile: t })).status, 200);
  assert.equal((await claim(dave, fresh(), { ip: "10.0.1.2", turnstile: t })).error, "turnstile_failed");
});

test("missing / foreign Origin → 403 (CSRF)", async () => {
  const { session: erin } = await login("google", "c-g-erin");
  assert.equal((await claim(erin, fresh(), { ip: "10.0.2.1", origin: null })).error, "origin");
  assert.equal((await claim(erin, fresh(), { ip: "10.0.2.1", origin: "https://evil.example" })).error, "origin");
});

test("forged session cookie → 401", async () => {
  const forged = `gf_session=${Buffer.from(JSON.stringify({ u: ethers.id("x"), p: "google", exp: Date.now() + 1e9 })).toString("base64url")}.AAAA`;
  assert.equal((await claim(forged, fresh(), { ip: "10.0.3.1" })).status, 401);
});

test("invalid address → 400", async () => {
  const { session: s } = await login("google", "c-g-frank");
  assert.equal((await claim(s, "0x1234", { ip: "10.0.4.1" })).status, 400);
  assert.equal((await claim(s, ethers.ZeroAddress, { ip: "10.0.4.1" })).status, 400);
});

test("login refusals: new github account, unverified google email, wrong state", async () => {
  assert.equal((await login("github", "c-h-newbie-young")).flag, "account_too_new");
  assert.equal((await login("google", "c-g-mallory-unverified")).flag, "login_failed");
  const x = await login("google", "c-g-alice", { stateOverride: "forged-state" });
  assert.equal(x.flag, "login_failed");
  assert.equal(x.session, undefined);
});

test("global daily cap: EURC cap (3) reached → others still paid, EURC skipped", async () => {
  // alice + dave already took 2 EURC today; grace takes the 3rd, henry finds the cap reached
  const { session: grace } = await login("google", "c-g-grace");
  assert.equal((await claim(grace, fresh(), { ip: "10.0.5.1" })).status, 200);
  const { session: henry } = await login("google", "c-g-henry");
  const w = fresh();
  const r = await claim(henry, w, { ip: "10.0.5.2" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.sent.map((s) => s.symbol), ["GMB", "USDT", "USDC"]);
  assert.equal((await bal(w)).EURC, 0n);
});

test("parallel double-click: exactly one of two simultaneous claims succeeds", async () => {
  await nextDay();
  const [a, b] = await Promise.all([claim(alice, fresh(), { ip: "10.0.6.1" }), claim(alice, fresh(), { ip: "10.0.6.2" })]);
  assert.equal([a, b].filter((r) => r.status === 200).length, 1, JSON.stringify([a, b]));
});

test("after 24 h the same person + wallet + IP may claim again", async () => {
  await nextDay();
  const r = await claim(alice, aliceWallet);
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal((await bal(aliceWallet)).USDC, 2_000_000n);
});

test("/me shows per-asset readiness for the wallet", async () => {
  const j = await (await fetch(`${base}/me?address=${aliceWallet}`, { headers: { cookie: alice } })).json();
  assert.equal(j.loggedIn, true);
  assert.equal(j.assets.length, 4);
  assert.ok(j.assets.every((a) => a.ready === false && a.availableAt > 0));
});

test("logout clears the session", async () => {
  const r = await fetch(`${base}/logout`, { method: "POST", headers: { cookie: alice, origin: ORIGIN } });
  assert.match((r.headers.getSetCookie() || []).join(), /gf_session=;.*Max-Age=0/);
});
