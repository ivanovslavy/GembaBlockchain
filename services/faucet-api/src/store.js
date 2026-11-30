// Restart-durable per-IP cooldowns (the per-person and per-wallet limits live ON-CHAIN in
// GembaFaucetV2; only the IP limit is off-chain). A small JSON file, written atomically.
import fs from "node:fs";
import path from "node:path";

export class CooldownStore {
  constructor(file, cooldownMs) {
    this.file = file;
    this.cooldownMs = cooldownMs;
    this.map = new Map();
    this.locks = new Set();
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const [k, t] of Object.entries(raw)) this.map.set(k, Number(t));
    } catch { /* first start */ }
  }

  /** ms until `key` may succeed again (0 = now). */
  remaining(key, now = Date.now()) {
    const t = this.map.get(key);
    return t === undefined ? 0 : Math.max(0, this.cooldownMs - (now - t));
  }

  record(key, now = Date.now()) {
    for (const [k, t] of this.map) if (now - t >= this.cooldownMs) this.map.delete(k);
    this.map.set(key, now);
    this.#save();
  }

  /** In-process mutual exclusion so two parallel requests can't both pass the checks. */
  lock(keys) {
    if (keys.some((k) => this.locks.has(k))) return null;
    keys.forEach((k) => this.locks.add(k));
    return () => keys.forEach((k) => this.locks.delete(k));
  }

  #save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.map)), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
