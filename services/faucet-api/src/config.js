// Configuration from the environment. Secrets (SESSION_SECRET, USER_SALT, TURNSTILE_SECRET,
// *_CLIENT_SECRET, RELAYER_PK) live only in the service .env on the server — never in git.
// Every external endpoint is overridable so the E2E test can run against local mocks.

const DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_ASSETS = [
  { symbol: "GMB", address: "0x0000000000000000000000000000000000000000", decimals: 18 },
  { symbol: "USDT", address: "0xF61647866ad7be8137230Ad688092D2f3F4A1666", decimals: 6 },
  { symbol: "USDC", address: "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF", decimals: 6 },
  { symbol: "EURC", address: "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e", decimals: 6 },
];

const list = (v, d) => String(v ?? d).split(",").map((s) => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  const need = (k, minLen = 1) => {
    const v = env[k];
    if (!v || v.length < minLen) throw new Error(`config: ${k} missing or shorter than ${minLen}`);
    return v;
  };
  const publicUrl = (env.PUBLIC_URL || "https://gembachain.io").replace(/\/$/, "");
  const base = "/api/faucet";
  const provider = (name, d) => {
    const id = env[`${name.toUpperCase()}_CLIENT_ID`];
    if (!id) return null;
    return {
      name,
      clientId: id,
      clientSecret: need(`${name.toUpperCase()}_CLIENT_SECRET`),
      authUrl: env[`${name.toUpperCase()}_AUTH_URL`] || d.authUrl,
      tokenUrl: env[`${name.toUpperCase()}_TOKEN_URL`] || d.tokenUrl,
      userUrl: env[`${name.toUpperCase()}_USER_URL`] || d.userUrl,
      redirectUri: `${publicUrl}${base}/auth/${name}/callback`,
    };
  };
  return {
    port: Number(env.PORT || 3116),
    host: env.HOST || "127.0.0.1",
    publicUrl,
    base,
    allowedOrigins: list(env.ALLOWED_ORIGINS, `${publicUrl},https://www.gembachain.io`),
    cookieSecure: env.COOKIE_SECURE !== "false",
    sessionSecret: need("SESSION_SECRET", 32),
    userSalt: need("USER_SALT", 16),
    sessionTtlMs: Number(env.SESSION_TTL_MS || DAY),
    turnstile: {
      secret: need("TURNSTILE_SECRET"),
      verifyUrl: env.TURNSTILE_VERIFY_URL || "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      hostnames: list(env.TURNSTILE_HOSTNAMES, "gembachain.io,www.gembachain.io"),
      action: env.TURNSTILE_ACTION || "faucet",
    },
    providers: Object.fromEntries(
      [
        provider("google", {
          authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
          tokenUrl: "https://oauth2.googleapis.com/token",
          userUrl: "https://openidconnect.googleapis.com/v1/userinfo",
        }),
        provider("github", {
          authUrl: "https://github.com/login/oauth/authorize",
          tokenUrl: "https://github.com/login/oauth/access_token",
          userUrl: "https://api.github.com/user",
        }),
      ].filter(Boolean).map((p) => [p.name, p]),
    ),
    githubMinAgeDays: Number(env.GITHUB_MIN_AGE_DAYS ?? 30),
    ipCooldownMs: Number(env.IP_COOLDOWN_MS || DAY),
    // Trust CF-Connecting-IP only because .162 accepts :443 from Cloudflare ranges alone.
    trustCfHeader: env.TRUST_CF_HEADER !== "false",
    dataDir: env.DATA_DIR || "data",
    chain: {
      rpcUrls: list(env.RPC_URLS, "https://rpc1.gembascan.io,https://rpc2.gembascan.io,https://rpc3.gembascan.io"),
      chainId: BigInt(env.CHAIN_ID || 821207),
      faucet: need("FAUCET_ADDRESS"),
      relayerPk: need("RELAYER_PK", 64),
      assets: env.ASSETS_JSON ? JSON.parse(env.ASSETS_JSON) : DEFAULT_ASSETS,
    },
  };
}
