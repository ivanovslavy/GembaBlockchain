// Google (OIDC, PKCE) and GitHub (OAuth App) login — authorization-code flow with a signed,
// short-lived state cookie. We keep only the stable account id; no email, no tokens are stored.
import crypto from "node:crypto";

const rnd = () => crypto.randomBytes(32).toString("base64url");
const challengeOf = (v) => crypto.createHash("sha256").update(v).digest("base64url");

export function startLogin(p) {
  const state = rnd();
  const verifier = rnd();
  const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, state, response_type: "code" });
  if (p.name === "google") {
    q.set("scope", "openid email");
    q.set("code_challenge", challengeOf(verifier));
    q.set("code_challenge_method", "S256");
    q.set("prompt", "select_account");
  } else {
    q.set("scope", ""); // public profile only
    q.set("allow_signup", "true");
  }
  return { url: `${p.authUrl}?${q}`, state, verifier };
}

async function json(r, what) {
  if (!r.ok) throw new Error(`${what}: HTTP ${r.status}`);
  return r.json();
}

/** Exchange the code and return { id } (stable account id) or throw. */
export async function finishLogin(p, code, verifier, { githubMinAgeDays = 30, now = Date.now(), fetchImpl = fetch } = {}) {
  if (typeof code !== "string" || code.length < 4 || code.length > 2048) throw new Error("bad code");
  const form = new URLSearchParams({
    client_id: p.clientId, client_secret: p.clientSecret, code, redirect_uri: p.redirectUri, grant_type: "authorization_code",
  });
  if (p.name === "google") form.set("code_verifier", verifier);
  const tok = await json(await fetchImpl(p.tokenUrl, {
    method: "POST", body: form, headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000),
  }), "token");
  if (!tok.access_token) throw new Error("token: no access_token");
  const user = await json(await fetchImpl(p.userUrl, {
    headers: { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json", "User-Agent": "gemba-faucet" },
    signal: AbortSignal.timeout(10_000),
  }), "user");

  if (p.name === "google") {
    if (!user.sub) throw new Error("google: no sub");
    if (user.email_verified !== true && user.email_verified !== "true") throw new Error("google: email not verified");
    return { id: String(user.sub) };
  }
  if (!user.id) throw new Error("github: no id");
  const ageDays = (now - Date.parse(user.created_at)) / 86_400_000;
  if (!(ageDays >= githubMinAgeDays)) throw new Error(`github: account younger than ${githubMinAgeDays} days`);
  return { id: String(user.id) };
}
