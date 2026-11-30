// Cloudflare Turnstile server-side check (same widget as the gembachain.io contact form).
// Beyond `success` we also pin the hostname and the action, so a token minted on another
// site or for another form cannot be replayed here. Tokens are single-use at Cloudflare.

export async function verifyTurnstile(cfg, token, ip, fetchImpl = fetch) {
  if (typeof token !== "string" || token.length < 10 || token.length > 4096) return { ok: false, why: "missing" };
  const body = new URLSearchParams({ secret: cfg.secret, response: token });
  if (ip) body.append("remoteip", ip);
  let j;
  try {
    const r = await fetchImpl(cfg.verifyUrl, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    j = await r.json();
  } catch {
    return { ok: false, why: "unreachable" };
  }
  if (!j.success) return { ok: false, why: "rejected" };
  if (cfg.hostnames.length && !cfg.hostnames.includes(j.hostname)) return { ok: false, why: "hostname" };
  if (cfg.action && j.action && j.action !== cfg.action) return { ok: false, why: "action" };
  return { ok: true };
}
