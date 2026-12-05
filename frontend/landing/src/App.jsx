import { useState, useEffect, useCallback, useRef } from "react";
import "./App.css";
import NodeField from "./NodeField.jsx";

const NET = {
  name: "GembaBlockchain Testnet",
  cosmosId: "gemba-testnet-1",
  chainIdHex: "0xc87d7", // 821207
  chainId: 821207,
  rpc: "https://rpc1.gembascan.io",
  explorer: "https://testnet.gembascan.io",
  github: "https://github.com/ivanovslavy/GembaBlockchain",
  swap: "https://swap.gembachain.io",
  addresses: "https://addresses.gembachain.io",
  docs: "https://github.com/ivanovslavy/GembaBlockchain/tree/main/docs",
  gembait: "https://gembait.com",
  symbol: "GMB",
};

// Faucet V2 (2026-11-30): claims go ONLY through the faucet-api backend (Google/GitHub sign-in,
// Cloudflare Turnstile, per-IP limit); GembaFaucetV2 accepts only the backend relayer, which also pays
// the gas — so a brand-new wallet with 0 GMB can claim. Per PERSON per 24h: 10 GMB + 10 of each stablecoin.
const FAUCET_API = "/api/faucet";
const TOKENS = [
  { symbol: "USDT", name: "Tether USD (Test)", address: "0xF61647866ad7be8137230Ad688092D2f3F4A1666", decimals: 6 },
  { symbol: "USDC", name: "USD Coin (Test)", address: "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF", decimals: 6 },
  { symbol: "EURC", name: "Euro Coin (Test)", address: "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e", decimals: 6 },
];

async function addToMetaMask() {
  if (!window.ethereum) {
    window.open("https://metamask.io/download/", "_blank", "noopener");
    return;
  }
  try {
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: NET.chainIdHex,
          chainName: NET.name,
          rpcUrls: [NET.rpc, "https://rpc2.gembascan.io", "https://rpc3.gembascan.io"],
          nativeCurrency: { name: "Gemba", symbol: NET.symbol, decimals: 18 },
          blockExplorerUrls: [NET.explorer],
        },
      ],
    });
  } catch (e) {
    console.error(e);
  }
}

async function ensureGembaChain() {
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: NET.chainIdHex }] });
  } catch (e) {
    if (e.code === 4902) await addToMetaMask();
    else throw e;
  }
}


async function addToken(tok) {
  if (!window.ethereum) { window.open("https://metamask.io/download/", "_blank", "noopener"); return; }
  try {
    await window.ethereum.request({
      method: "wallet_watchAsset",
      params: { type: "ERC20", options: { address: tok.address, symbol: tok.symbol, decimals: tok.decimals } },
    });
  } catch (e) {
    console.error(e);
  }
}

function AssetRow({ label, address, onAdd }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1300);
    } catch {
      /* clipboard unavailable */
    }
  };
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
  return (
    <div className="asset">
      <span className="asset-label">{label}</span>
      <a
        className="asset-addr"
        href={`${NET.explorer}/address/${address}`}
        target="_blank"
        rel="noopener"
        title={address}
      >
        {short}
      </a>
      <div className="asset-actions">
        <button className="btn btn-sm btn-ghost" onClick={copy} aria-label={`Copy ${label} address`}>
          {copied ? "Copied ✓" : "Copy"}
        </button>
        {onAdd && (
          <button className="btn btn-sm" onClick={onAdd}>
            + MetaMask
          </button>
        )}
      </div>
    </div>
  );
}

function FaucetPanel() {
  const [me, setMe] = useState(null);          // { loggedIn, provider, assets }
  const [providers, setProviders] = useState([]);
  const [faucetAddr, setFaucetAddr] = useState("");
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState(null);  // { kind: "ok" | "err" | "info", text, tx? }
  const [busy, setBusy] = useState(false);
  const widgetRef = useRef(null);
  const widgetId = useRef(null);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(address.trim());

  const loadMe = useCallback(async (addr) => {
    try {
      const q = addr && /^0x[0-9a-fA-F]{40}$/.test(addr) ? `?address=${addr}` : "";
      const r = await fetch(`${FAUCET_API}/me${q}`, { credentials: "same-origin" });
      setMe(await r.json());
    } catch { setMe({ loggedIn: false }); }
  }, []);

  useEffect(() => {
    fetch(`${FAUCET_API}/config`).then((r) => r.json()).then((j) => { setProviders(j.providers || []); if (/^0x[0-9a-fA-F]{40}$/.test(j.faucet || "")) setFaucetAddr(j.faucet); }).catch(() => {});
    loadMe();
    const flag = new URLSearchParams(window.location.search).get("faucet");
    const msg = { logged_in: ["ok", "Signed in — enter your wallet address and claim."],
      login_failed: ["err", "Sign-in failed — please try again."],
      account_too_new: ["err", "This GitHub account is too new for the faucet (minimum 30 days)."] }[flag];
    if (msg) {
      setStatus({ kind: msg[0], text: msg[1] });
      const u = new URL(window.location.href); u.searchParams.delete("faucet");
      window.history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
    if (window.ethereum) window.ethereum.request({ method: "eth_accounts" }).then((a) => a && a[0] && setAddress(a[0])).catch(() => {});
  }, [loadMe]);

  useEffect(() => { if (me?.loggedIn && valid) loadMe(address.trim()); }, [address, me?.loggedIn, valid, loadMe]);

  useEffect(() => {
    if (!me?.loggedIn) return;
    let cancelled = false;
    const render = () => {
      if (cancelled) return;
      if (window.turnstile && widgetRef.current && widgetId.current === null) {
        widgetId.current = window.turnstile.render(widgetRef.current, {
          sitekey: TURNSTILE_SITEKEY, action: "faucet",
          callback: (t) => setToken(t), "error-callback": () => setToken(""), "expired-callback": () => setToken(""),
        });
      } else if (!window.turnstile) setTimeout(render, 300);
    };
    render();
    return () => { cancelled = true; };
  }, [me?.loggedIn]);

  const resetCaptcha = () => {
    if (window.turnstile && widgetId.current !== null) window.turnstile.reset(widgetId.current);
    setToken("");
  };

  const useWallet = async () => {
    if (!window.ethereum) { window.open("https://metamask.io/download/", "_blank", "noopener"); return; }
    try { const [a] = await window.ethereum.request({ method: "eth_requestAccounts" }); if (a) setAddress(a); } catch { /* rejected */ }
  };

  const ERR = {
    ip_limit: "This network already claimed in the last 24 hours.",
    cooldown: "Already claimed today — come back when the timer below runs out.",
    daily_cap: "Today's faucet budget is used up — try again tomorrow.",
    turnstile_failed: "Verification failed — please complete it again.",
    login_required: "Your session expired — please sign in again.",
    invalid_address: "That is not a valid wallet address.",
    busy: "A claim is already in progress.",
  };

  const claim = async () => {
    if (!valid) { setStatus({ kind: "err", text: ERR.invalid_address }); return; }
    if (!token) { setStatus({ kind: "err", text: "Please complete the verification first." }); return; }
    setBusy(true); setStatus({ kind: "info", text: "Sending… the faucet pays the gas." });
    try {
      const r = await fetch(`${FAUCET_API}/claim`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: address.trim(), turnstile: token }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) setStatus({ kind: "ok", text: `Sent ${j.sent.map((s) => `${s.amount} ${s.symbol}`).join(" + ")}.`, tx: j.tx });
      else setStatus({ kind: "err", text: ERR[j.error] || "The faucet could not send right now — please try again later." });
      if (j.error === "login_required") setMe({ loggedIn: false });
    } catch { setStatus({ kind: "err", text: "Network error — please try again." }); }
    setBusy(false); resetCaptcha(); loadMe(address.trim());
  };

  const logout = async () => {
    await fetch(`${FAUCET_API}/logout`, { method: "POST", credentials: "same-origin" }).catch(() => {});
    widgetId.current = null; setMe({ loggedIn: false }); setStatus(null);
  };

  const when = (ts) => {
    const s = ts - Math.floor(Date.now() / 1000);
    if (s <= 0) return "";
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  };

  if (!me) return <p className="muted">Loading faucet…</p>;

  return (
    <div className="faucet-panel">
      {!me.loggedIn ? (
        <div className="cta">
          {providers.includes("google") && <a className="btn" href={`${FAUCET_API}/auth/google`}>Sign in with Google</a>}
          {providers.includes("github") && <a className="btn" href={`${FAUCET_API}/auth/github`}>Sign in with GitHub</a>}
          {!providers.length && <p className="muted">The faucet is temporarily unavailable.</p>}
        </div>
      ) : (
        <>
          <p className="muted">
            Signed in with <strong>{me.provider === "github" ? "GitHub" : "Google"}</strong> ·{" "}
            <button className="linklike" onClick={logout}>sign out</button>
          </p>
          <div className="contact-row faucet-addr">
            <input placeholder="Your wallet address (0x…)" value={address} onChange={(e) => setAddress(e.target.value)}
              spellCheck={false} autoComplete="off" maxLength={42} />
            <button className="btn btn-ghost" type="button" onClick={useWallet}>Use MetaMask</button>
          </div>
          {me.assets && valid && (
            <ul className="faucet-assets">
              {me.assets.map((a) => (
                <li key={a.symbol}>
                  <strong>{a.amount} {a.symbol}</strong>{" "}
                  <span className="muted">{a.ready ? "· ready" : a.capReached ? "· today's budget used" : a.availableAt ? `· in ${when(a.availableAt)}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="turnstile-wrap"><div ref={widgetRef} /></div>
          <button className="btn" onClick={claim} disabled={busy || !valid}>{busy ? "Sending…" : "Claim test tokens"}</button>
        </>
      )}
      {faucetAddr && <div className="assets"><AssetRow label="Faucet (GembaFaucetV2)" address={faucetAddr} /></div>}
      {status && (
        <p className={`form-msg ${status.kind === "err" ? "err" : "ok"}`}>
          {status.text}{" "}
          {status.tx && <a href={`${NET.explorer}/tx/${status.tx}`} target="_blank" rel="noopener">View transaction</a>}
        </p>
      )}
    </div>
  );
}

const TURNSTILE_SITEKEY = "0x4AAAAAADr41oPreDMPGC0C";

function ContactForm() {
  const [f, setF] = useState({ name: "", email: "", subject: "", message: "" });
  const [token, setToken] = useState("");
  const [status, setStatus] = useState(""); // "" | sending | ok | error | invalid | captcha
  const widgetRef = useRef(null);
  const widgetId = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const render = () => {
      if (cancelled) return;
      if (window.turnstile && widgetRef.current && widgetId.current === null) {
        widgetId.current = window.turnstile.render(widgetRef.current, {
          sitekey: TURNSTILE_SITEKEY,
          callback: (t) => setToken(t),
          "error-callback": () => setToken(""),
          "expired-callback": () => setToken(""),
        });
      } else if (!window.turnstile) {
        setTimeout(render, 300);
      }
    };
    render();
    return () => { cancelled = true; };
  }, []);

  const onChange = (e) => setF((s) => ({ ...s, [e.target.name]: e.target.value }));
  const resetCaptcha = () => {
    if (window.turnstile && widgetId.current !== null) window.turnstile.reset(widgetId.current);
    setToken("");
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!f.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email) || !f.message.trim()) {
      setStatus("invalid"); return;
    }
    if (!token) { setStatus("captcha"); return; }
    setStatus("sending");
    try {
      const r = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...f, token }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) { setStatus("ok"); setF({ name: "", email: "", subject: "", message: "" }); }
      else setStatus("error");
    } catch { setStatus("error"); }
    resetCaptcha();
  };

  return (
    <form className="contact-form" onSubmit={submit}>
      <div className="contact-row">
        <input name="name" placeholder="Your name" value={f.name} onChange={onChange} maxLength={120} required />
        <input name="email" type="email" placeholder="Your email" value={f.email} onChange={onChange} maxLength={160} required />
      </div>
      <input name="subject" placeholder="Subject (optional)" value={f.subject} onChange={onChange} maxLength={160} />
      <textarea name="message" placeholder="Your message" rows={5} value={f.message} onChange={onChange} maxLength={5000} required />
      <div className="turnstile-wrap"><div ref={widgetRef} /></div>
      <button className="btn" type="submit" disabled={status === "sending"}>
        {status === "sending" ? "Sending…" : "Send message"}
      </button>
      {status === "ok" && <p className="form-msg ok">Thanks — your message was sent. We emailed you a copy.</p>}
      {status === "error" && <p className="form-msg err">Something went wrong — please try again.</p>}
      {status === "invalid" && <p className="form-msg err">Please fill in your name, a valid email and a message.</p>}
      {status === "captcha" && <p className="form-msg err">Please complete the verification below the message.</p>}
    </form>
  );
}

const FEATURES = [
  {
    title: "Permissionless PoS",
    body: "CometBFT BFT Proof-of-Stake — ~2.3 s blocks with instant finality (no reorgs). Anyone with enough stake can validate — no operator approves participants, no KYC, no whitelist.",
  },
  {
    title: "Full EVM",
    body: "Solidity, MetaMask, Foundry/Hardhat, ethers/viem and standard 0x addresses. Build and deploy exactly like on Ethereum, over EVM JSON-RPC.",
  },
  {
    title: "Fixed supply, 0% inflation",
    body: "GMB is minted once at genesis and never again. Validator rewards come from a pre-minted reserve, not new issuance — no dilution.",
  },
  {
    title: "Utility, never speculation",
    body: "By design GembaBlockchain provides no liquidity for GMB and operates no exchange. It is not built for speculation or trading — GMB exists to be used (service access, access control, tickets, perks), not bought and sold.",
  },
  {
    title: "Founder holds no power",
    body: "The founder wallet is a non-voting treasury. No privileged validators, no admin key over reserves — funds move only via governance + timelock.",
  },
  {
    title: "For society & institutions",
    body: "Created for the good of society — for public institutions and private organizations to integrate the chain and deliver services to their citizens and users, all under the same on-chain rules.",
  },
];

const DETAILS = [
  ["Network", "GembaBlockchain testnet"],
  ["Cosmos chain-id", NET.cosmosId],
  ["EVM chainId", String(NET.chainId)],
  ["Currency symbol", NET.symbol],
  ["RPC URL", NET.rpc],
  ["Block explorer", NET.explorer],
];

function App() {
  return (
    <>
      <div className="nodefield-bg"><NodeField /></div>
      <div className="page">
      <header className="nav">
        <a className="brand" href="/">
          <img src="/gemba-animated.svg" alt="" width="34" height="34" />
          <span>
            Gemba<b>Blockchain</b>
          </span>
        </a>
        <nav className="nav-links">
          <a href={NET.swap} target="_blank" rel="noopener">
            Swap
          </a>
          <a href="#faucet">Faucet</a>
          <a href={NET.explorer} target="_blank" rel="noopener">
            Explorer
          </a>
          <a href={NET.addresses} target="_blank" rel="noopener">
            Addresses
          </a>
          <a href={NET.docs} target="_blank" rel="noopener">
            Docs
          </a>
          <a href="#contact">Contact</a>
          <a href={NET.github} target="_blank" rel="noopener">
            GitHub
          </a>
        </nav>
      </header>

      <main>
        <section className="hero">
          <img className="hero-logo" src="/gemba-animated.svg" alt="GembaBlockchain" />
          <div className="badge">Live testnet · Bulgaria's first blockchain</div>
          <h1>
            Bulgaria's first blockchain —
            <br />
            <span className="grad">built for society, not speculation</span>
          </h1>
          <p className="lede">
            GembaBlockchain is a sovereign, public, permissionless Cosmos EVM PoS L1 —
            <strong> the first blockchain built in Bulgaria</strong>. Its native coin
            <strong> Gemba (GMB)</strong> is a pure utility coin: service access,
            workplace access control, tickets and perks. <strong>By design no liquidity
            is provided for GMB and we operate no exchange</strong> — the chain is not
            made for speculation or trading. It exists for the good of society: for
            public institutions and private organizations to integrate it and deliver
            services to their citizens and users.
          </p>
          <div className="cta">
            <a className="btn" href={NET.explorer} target="_blank" rel="noopener">Open GembaScan</a>
            <a className="btn" href={NET.github} target="_blank" rel="noopener">View on GitHub</a>
          </div>
          <div className="credit">
            Created by{" "}
            <a href={NET.gembait} target="_blank" rel="noopener"><b>GembaIT studio</b></a>
            <span className="role">Lead: Slavcho Ivanov — 20-year Linux engineer &amp; blockchain architect</span>
          </div>
        </section>

        <section className="appblock">
          <div className="txt">
            <h2>GembaSwap — the ecosystem DEX (testnet demo)</h2>
            <p>
              Our own testnet app on GembaBlockchain: <strong>swap tokens</strong>, wrap{" "}
              <strong>GMB ↔ WGMB (1:1)</strong>, <strong>add &amp; remove liquidity</strong>{" "}
              (including fee-on-transfer tokens), and <strong>lock / unlock LP tokens</strong>. Gas is near-zero (5 gwei floor). Testnet only — the tokens have no monetary value.
            </p>
            <div className="feats">
              <span>Swap</span>
              <span>Wrap / Unwrap</span>
              <span>Add / Remove liquidity</span>
              <span>Fee-on-transfer</span>
              <span>Lock / Unlock LP</span>
            </div>
          </div>
        </section>

        <section className="features">
          {FEATURES.map((f) => (
            <article className="card" key={f.title}>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </article>
          ))}
        </section>

        <section className="details">
          <div className="details-inner">
            <h2>Connect to the testnet</h2>
            <p className="muted">
              Standard <code>0x…</code> addresses (eth_secp256k1, coin type 60) —
              MetaMask works out of the box.
            </p>
            <table>
              <tbody>
                {DETAILS.map(([k, v]) => (
                  <tr key={k}>
                    <th>{k}</th>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn" onClick={addToMetaMask}>
              Add GembaBlockchain to MetaMask
            </button>

            <div className="registries">
              <p className="muted">
                Listed in the public chain registries that wallets and explorers
                read — both pull requests merged. The <strong>testnet</strong> is
                recognized network-wide, so{" "}
                <a href="https://chainlist.org" target="_blank" rel="noopener">
                  chainlist.org
                </a>{" "}
                adds it to MetaMask in one click:
              </p>
              <div className="registry-badges" style={{ justifyContent: "center" }}>
                <a
                  className="btn btn-sm"
                  href="https://github.com/ethereum-lists/chains/pull/8413"
                  target="_blank"
                  rel="noopener"
                >
                  ethereum-lists/chains
                </a>
                <a
                  className="btn btn-sm"
                  href="https://github.com/blockscout/chainscout/pull/241"
                  target="_blank"
                  rel="noopener"
                >
                  Blockscout chainscout
                </a>
              </div>
              <p className="muted registries-note">
                Testnet listing (EVM chainId 821207). Mainnet (821206) is not yet
                launched and gets its own registry entries later.
              </p>
            </div>
          </div>
        </section>

        <section className="details" id="faucet">
          <div className="details-inner">
            <h2>Testnet faucet &amp; test stablecoins</h2>
            <p className="muted">
              Free testnet assets so anyone can try GembaBlockchain and the dApps built on it.
              Sign in with Google or GitHub, pass a quick check, and the faucet sends{" "}
              <strong>10 GMB</strong> and <strong>10 of each stablecoin</strong> per person every 24 hours —
              gas included, so a brand-new wallet works. These are valueless test tokens — not real USDT / USDC / EURC.
            </p>
            <FaucetPanel />
            <div className="assets">
              {TOKENS.map((t) => (
                <AssetRow key={t.symbol} label={t.symbol} address={t.address} onAdd={() => addToken(t)} />
              ))}
            </div>
            <p className="muted registries-note">
              Limits are enforced on-chain: one claim per asset per person and per wallet every 24 h, and a global
              daily budget per asset. Only the faucet service can claim — the contract rejects direct calls.
              We store only a one-way hash of your sign-in account and, for 24 h, your IP address (see{" "}
              <a href="/privacy/">Privacy</a>).
            </p>
          </div>
        </section>

        <section className="details" id="contact">
          <div className="details-inner">
            <h2>Get in touch</h2>
            <p className="muted">
              Questions about GembaBlockchain, running a validator, or integrating the chain?
              Send us a message — you'll get a copy by email.
            </p>
            <ContactForm />
          </div>
        </section>

        <section className="note">
          <p>
            <strong>Not for speculation — by design.</strong> GembaBlockchain provides
            no liquidity for GMB, runs no exchange and does not redeem GMB for fiat. It
            is infrastructure for institutions and organizations to serve people, not a
            tradable asset. <code>gemba-testnet-1</code> is a valueless public test
            network — a mainnet dress rehearsal. The chain is permissionless by rule and
            decentralizing over time; the public mainnet is gated by an independent
            security audit.
          </p>
        </section>
      </main>

      <footer className="footer">
        <div className="footer-brand">
          <img src="/gemba-animated.svg" alt="" width="26" height="26" />
          <span>
            Gemba<b>Blockchain</b>
          </span>
        </div>
        <nav className="footer-links">
          <a href={NET.swap} target="_blank" rel="noopener">
            Swap
          </a>
          <a href="#faucet">Faucet</a>
          <a href={NET.explorer} target="_blank" rel="noopener">
            Explorer
          </a>
          <a href={`${NET.explorer}/rpc`} target="_blank" rel="noopener">
            RPC
          </a>
          <a href={NET.addresses} target="_blank" rel="noopener">
            Addresses
          </a>
          <a href={NET.docs} target="_blank" rel="noopener">
            Docs
          </a>
          <a href="#contact">Contact</a>
          <a href={NET.github} target="_blank" rel="noopener">
            GitHub
          </a>
        </nav>
        <p className="legal-links">
          <a href="/terms/">Terms of Service</a> · <a href="/privacy/">Privacy Policy</a>
        </p>
        <p className="copy">
          GembaBlockchain · Bulgaria's first blockchain · public decentralized PoS L1 ·
          built for society, not speculation
        </p>
        <p className="copy brand-line">
          <a href="https://gembait.com/en/products">A GEMBA IT product</a>
        </p>
      </footer>
    </div>
    </>
  );
}

export default App;
