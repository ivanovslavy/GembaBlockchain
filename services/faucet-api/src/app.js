// HTTP routes, mounted behind Apache at gembachain.io/api/faucet. createApp() takes its
// dependencies so the tests can inject a local chain and mock OAuth / Turnstile endpoints.
import express from "express";
import path from "node:path";
import { ethers } from "ethers";
import { sign, verify, parseCookies, cookie, userHash } from "./session.js";
import { startLogin, finishLogin } from "./oauth.js";
import { verifyTurnstile } from "./turnstile.js";
import { CooldownStore } from "./store.js";
import { revertReason } from "./chain.js";

const SESSION = "gf_session";
const OAUTH = "gf_oauth";

export function createApp({ cfg, chain, store, fetchImpl = fetch, log = console }) {
  store ||= new CooldownStore(path.join(cfg.dataDir, "ip-cooldowns.json"), cfg.ipCooldownMs);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "8kb" }));
  app.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
    next();
  });

  const B = cfg.base;
  const ck = (name, value, maxAgeSec) => cookie(name, value, { maxAgeSec, secure: cfg.cookieSecure, path: B });
  const clientIp = (req) => {
    const cf = cfg.trustCfHeader ? String(req.headers["cf-connecting-ip"] || "").trim() : "";
    return cf || req.socket.remoteAddress || "unknown";
  };
  const session = (req) => verify(cfg.sessionSecret, parseCookies(req.headers.cookie)[SESSION]);
  const back = (res, flag) => res.redirect(302, `${cfg.publicUrl}/?faucet=${flag}#faucet`);

  app.get(`${B}/health`, async (_req, res) => {
    try { res.json({ ok: true, ...(await chain.health()) }); } catch (e) { res.status(503).json({ ok: false, error: "chain" }); }
  });

  app.get(`${B}/config`, (_req, res) => {
    res.json({ providers: Object.keys(cfg.providers), turnstileAction: cfg.turnstile.action, faucet: cfg.chain.faucet });
  });

  // ── login ──────────────────────────────────────────────────────────────────
  app.get(`${B}/auth/:provider`, (req, res) => {
    const p = cfg.providers[req.params.provider];
    if (!p) return res.status(404).json({ ok: false, error: "unknown_provider" });
    const { url, state, verifier } = startLogin(p);
    res.set("Set-Cookie", ck(OAUTH, sign(cfg.sessionSecret, { p: p.name, state, verifier, exp: Date.now() + 10 * 60_000 }), 600));
    res.redirect(302, url);
  });

  app.get(`${B}/auth/:provider/callback`, async (req, res) => {
    const p = cfg.providers[req.params.provider];
    const st = verify(cfg.sessionSecret, parseCookies(req.headers.cookie)[OAUTH]);
    const clear = ck(OAUTH, "", 0);
    if (!p || !st || st.p !== p.name || typeof req.query.state !== "string" || req.query.state !== st.state) {
      res.set("Set-Cookie", clear);
      return back(res, "login_failed");
    }
    try {
      const { id } = await finishLogin(p, String(req.query.code || ""), st.verifier, { githubMinAgeDays: cfg.githubMinAgeDays, fetchImpl });
      const sess = sign(cfg.sessionSecret, { u: userHash(cfg.userSalt, p.name, id), p: p.name, exp: Date.now() + cfg.sessionTtlMs });
      res.set("Set-Cookie", [clear, ck(SESSION, sess, Math.floor(cfg.sessionTtlMs / 1000))]);
      back(res, "logged_in");
    } catch (e) {
      log.warn?.(`login ${p.name} failed: ${e.message}`);
      res.set("Set-Cookie", clear);
      back(res, /younger/.test(e.message) ? "account_too_new" : "login_failed");
    }
  });

  app.post(`${B}/logout`, (req, res) => {
    if (!originOk(req)) return res.status(403).json({ ok: false, error: "origin" });
    res.set("Set-Cookie", ck(SESSION, "", 0)).json({ ok: true });
  });

  // ── status ─────────────────────────────────────────────────────────────────
  app.get(`${B}/me`, async (req, res) => {
    const s = session(req);
    if (!s) return res.json({ loggedIn: false });
    const addr = typeof req.query.address === "string" && ethers.isAddress(req.query.address) ? ethers.getAddress(req.query.address) : null;
    try {
      res.json({ loggedIn: true, provider: s.p, assets: await chain.status(s.u, addr) });
    } catch {
      res.json({ loggedIn: true, provider: s.p, assets: null });
    }
  });

  // ── claim ──────────────────────────────────────────────────────────────────
  app.post(`${B}/claim`, async (req, res) => {
    if (!originOk(req)) return res.status(403).json({ ok: false, error: "origin" });
    const s = session(req);
    if (!s) return res.status(401).json({ ok: false, error: "login_required" });

    const raw = req.body?.address;
    if (typeof raw !== "string" || !ethers.isAddress(raw) || /^0x0{40}$/i.test(raw)) {
      return res.status(400).json({ ok: false, error: "invalid_address" });
    }
    const to = ethers.getAddress(raw);
    const ip = clientIp(req);
    const ipKey = `ip:${ip}`;

    const wait = store.remaining(ipKey);
    if (wait > 0) return res.status(429).json({ ok: false, error: "ip_limit", retryInSec: Math.ceil(wait / 1000) });

    const ts = await verifyTurnstile(cfg.turnstile, req.body?.turnstile, ip, fetchImpl);
    if (!ts.ok) return res.status(403).json({ ok: false, error: "turnstile_failed" });

    const unlock = store.lock([ipKey, `u:${s.u}`, `a:${to.toLowerCase()}`]);
    if (!unlock) return res.status(409).json({ ok: false, error: "busy" });
    try {
      const st = await chain.status(s.u, to);
      const ready = st.filter((a) => a.ready);
      if (!ready.length) {
        const next = Math.max(0, ...st.map((a) => a.availableAt));
        return res.status(429).json({ ok: false, error: st.some((a) => a.capReached) ? "daily_cap" : "cooldown", assets: st, nextAt: next || null });
      }
      const tx = await chain.claim(s.u, to, ready.map((a) => a.address));
      store.record(ipKey);
      log.info?.(`claim ${to} ${ready.map((a) => a.symbol).join("+")} tx ${tx}`);
      res.json({ ok: true, tx, sent: ready.map((a) => ({ symbol: a.symbol, amount: a.amount })) });
    } catch (e) {
      const why = revertReason(e);
      log.error?.(`claim ${to} failed: ${why || e.shortMessage || e.message}`);
      res.status(why ? 429 : 502).json({ ok: false, error: why ? `chain_${why}` : "chain_error" });
    } finally {
      unlock();
    }
  });

  // CSRF: state-changing calls must come from our own pages (SameSite=Lax is the second layer).
  function originOk(req) {
    const o = req.headers.origin || "";
    return cfg.allowedOrigins.includes(o);
  }

  return app;
}
