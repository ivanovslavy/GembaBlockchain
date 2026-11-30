// HMAC-signed cookies (no server-side session store needed). The session carries only the
// salted login hash + provider + expiry — never an email, name or OAuth token.
import crypto from "node:crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");

export function sign(secret, obj) {
  const body = b64u(JSON.stringify(obj));
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verify(secret, token, now = Date.now()) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const i = token.lastIndexOf(".");
  if (i < 1) return null;
  const body = token.slice(0, i);
  const mac = Buffer.from(token.slice(i + 1));
  const want = Buffer.from(crypto.createHmac("sha256", secret).update(body).digest("base64url"));
  if (mac.length !== want.length || !crypto.timingSafeEqual(mac, want)) return null;
  try {
    const obj = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!obj || typeof obj.exp !== "number" || obj.exp < now) return null;
    return obj;
  } catch {
    return null;
  }
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function cookie(name, value, { maxAgeSec, secure, path }) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    `Max-Age=${maxAgeSec}`,
    "HttpOnly",
    "SameSite=Lax",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

/** The on-chain person id: HMAC-SHA256(USER_SALT, "provider:accountId") as bytes32 — not reversible to the account. */
export function userHash(salt, provider, id) {
  return "0x" + crypto.createHmac("sha256", salt).update(`${provider}:${id}`).digest("hex");
}
