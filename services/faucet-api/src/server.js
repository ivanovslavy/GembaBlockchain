// gembachain.io faucet backend (TESTNET ONLY). Listens on 127.0.0.1; Apache proxies
// https://gembachain.io/api/faucet/* here. See README.md.
import "dotenv/config";
import { loadConfig } from "./config.js";
import { createChain } from "./chain.js";
import { createApp } from "./app.js";

const cfg = loadConfig();
const chain = createChain(cfg.chain);
const app = createApp({ cfg, chain });
app.listen(cfg.port, cfg.host, () => {
  console.log(`faucet-api on ${cfg.host}:${cfg.port} · faucet ${cfg.chain.faucet} · relayer ${chain.relayer} · login: ${Object.keys(cfg.providers).join(", ") || "NONE"}`);
});
