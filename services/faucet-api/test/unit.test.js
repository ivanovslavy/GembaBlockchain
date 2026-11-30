import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sign, verify, userHash, parseCookies } from "../src/session.js";
import { verifyTurnstile } from "../src/turnstile.js";
import { CooldownStore } from "../src/store.js";
import { startLogin, finishLogin } from "../src/oauth.js";
import { loadConfig } from "../src/config.js";

const SECRET = "s".repeat(40);

test("session: sign → verify round-trip", () => {
  const t = sign(SECRET, { u: "0xabc", exp: Date.now() + 1000 });
  assert.equal(verify(SECRET, t).u, "0xabc");
});

test("session: tampered body, wrong secret and expired are rejected", () => {
  const t = sign(SECRET, { u: "0xabc", exp: Date.now() + 1000 });
  const [body, mac] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "0xevil", exp: Date.now() + 1e9 })).toString("base64url");
  assert.equal(verify(SECRET, `${forged}.${mac}`), null);
  assert.equal(verify("x".repeat(40), t), null);
  assert.equal(verify(SECRET, sign(SECRET, { u: 1, exp: Date.now() - 1 })), null);
  assert.equal(verify(SECRET, `${body}`), null);
  assert.equal(verify(SECRET, "a".repeat(5000)), null);
});

test("userHash: stable, bytes32, differs per provider and per salt", () => {
  const a = userHash("salt-0123456789ab", "google", "1");
  assert.match(a, /^0x[0-9a-f]{64}$/);
  assert.equal(a, userHash("salt-0123456789ab", "google", "1"));
  assert.notEqual(a, userHash("salt-0123456789ab", "github", "1"));
  assert.notEqual(a, userHash("other-salt-000000", "google", "1"));
});

test("cookies parse", () => {
  assert.deepEqual(parseCookies("a=1; gf_session=x.y%3D"), { a: "1", gf_session: "x.y=" });
});

const ts = (reply) => async () => ({ json: async () => reply });
const TCFG = { secret: "k", verifyUrl: "http://x", hostnames: ["gembachain.io"], action: "faucet" };

test("turnstile: success + right hostname/action passes", async () => {
  assert.equal((await verifyTurnstile(TCFG, "t".repeat(20), "1.2.3.4", ts({ success: true, hostname: "gembachain.io", action: "faucet" }))).ok, true);
});

test("turnstile: rejected / foreign hostname / other action / missing token / unreachable fail", async () => {
  assert.equal((await verifyTurnstile(TCFG, "t".repeat(20), "", ts({ success: false }))).ok, false);
  assert.equal((await verifyTurnstile(TCFG, "t".repeat(20), "", ts({ success: true, hostname: "evil.com", action: "faucet" }))).why, "hostname");
  assert.equal((await verifyTurnstile(TCFG, "t".repeat(20), "", ts({ success: true, hostname: "gembachain.io", action: "contact" }))).why, "action");
  assert.equal((await verifyTurnstile(TCFG, "", "", ts({ success: true }))).why, "missing");
  assert.equal((await verifyTurnstile(TCFG, "t".repeat(20), "", async () => { throw new Error("down"); })).why, "unreachable");
});

test("store: cooldown persists across restart, lock is exclusive", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fapi-")), "c.json");
  const s = new CooldownStore(f, 60_000);
  s.record("ip:1.2.3.4");
  assert.ok(s.remaining("ip:1.2.3.4") > 59_000);
  assert.ok(new CooldownStore(f, 60_000).remaining("ip:1.2.3.4") > 59_000);
  const un = s.lock(["a", "b"]);
  assert.equal(s.lock(["b"]), null);
  un();
  assert.ok(s.lock(["b"]));
});

const P = (name) => ({ name, clientId: "cid", clientSecret: "csec", authUrl: "http://auth", tokenUrl: "http://tok", userUrl: "http://user", redirectUri: "https://gembachain.io/api/faucet/auth/x/callback" });

test("oauth: google URL uses PKCE S256 + state; github asks no scopes", () => {
  const g = new URL(startLogin(P("google")).url);
  assert.equal(g.searchParams.get("code_challenge_method"), "S256");
  assert.ok(g.searchParams.get("state").length >= 40);
  assert.equal(g.searchParams.get("scope"), "openid email");
  const h = new URL(startLogin(P("github")).url);
  assert.equal(h.searchParams.get("scope"), "");
  assert.equal(h.searchParams.get("code_challenge"), null);
});

const fake = (user) => async (url) => ({ ok: true, json: async () => (String(url).includes("tok") ? { access_token: "at" } : user) });

test("oauth: google requires verified email; github requires account age", async () => {
  assert.equal((await finishLogin(P("google"), "code1", "v", { fetchImpl: fake({ sub: "9", email_verified: true }) })).id, "9");
  await assert.rejects(finishLogin(P("google"), "code1", "v", { fetchImpl: fake({ sub: "9", email_verified: false }) }), /not verified/);
  const old = new Date(Date.now() - 400 * 864e5).toISOString();
  const young = new Date(Date.now() - 2 * 864e5).toISOString();
  assert.equal((await finishLogin(P("github"), "code1", "", { fetchImpl: fake({ id: 7, created_at: old }) })).id, "7");
  await assert.rejects(finishLogin(P("github"), "code1", "", { fetchImpl: fake({ id: 7, created_at: young }) }), /younger/);
});

test("config: refuses to start without secrets", () => {
  assert.throws(() => loadConfig({}), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ SESSION_SECRET: "short" }), /SESSION_SECRET/);
});
