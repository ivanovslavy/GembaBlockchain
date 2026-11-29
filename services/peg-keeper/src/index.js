// GembaBlockchain TESTNET peg keeper — runs as a systemd service on .162 (systemd/gemba-peg-keeper.service).
//   node src/index.js          → loop every INTERVAL_SEC (default 60)
//   node src/index.js --once   → one cycle, print the report, exit (non-zero if any step failed)
// Env: KEEPER_PK (the keeper key — only in the service's .env, never in git), PEG (GembaPeg address),
//      optional RPC_URLS, GEMBAPAY_RATES_URL, ETH_RPC_URLS, thresholds (see src/keeper.js CFG).
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import { connect } from "./lib.js";
import { cycle, CFG } from "./keeper.js";
import { alertOnReport, verifyMail } from "./mailer.js";

const once = process.argv.includes("--once");
const interval = Number(process.env.INTERVAL_SEC || 60) * 1000;
const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!process.env.KEEPER_PK || !process.env.PEG) { console.error("FATAL: KEEPER_PK and PEG must be set"); process.exit(2); }
let stop = false;
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { stop = true; });

async function main() {
  console.log(`peg keeper start · peg ${process.env.PEG} · every ${interval / 1000}s · cfg ${JSON.stringify(CFG)}`);
  let fails = 0;
  try { console.log(`alerts: ${await verifyMail()} · to ${process.env.MAIL_TO || "alerts@gembamail.com"}`); } catch (e) { console.error(`🔴 alerts: SMTP check failed: ${e.message}`); }
  while (!stop) {
    let report;
    try {
      const provider = await connect();
      // NonceManager: one local nonce per cycle (load-balanced RPC nodes lag each other); reset() after any failed step
      const wallet = new ethers.NonceManager(new ethers.Wallet(process.env.KEEPER_PK, provider));
      report = await cycle({ wallet, peg: process.env.PEG });
      fails = report.errors.length ? fails + 1 : 0;
    } catch (e) {
      fails++;
      report = { at: new Date().toISOString(), errors: [`cycle: ${e.shortMessage || e.message}`] };
      console.error(`🔴 cycle failed: ${e.shortMessage || e.message}`);
    }
    report.consecutiveFailingCycles = fails;
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(path.join(dataDir, "status.json"), JSON.stringify(report, null, 2)); } catch (e) { console.error(`status write: ${e.message}`); }
    await alertOnReport(report);
    if (fails && fails % 10 === 0) console.error(`🔴🔴 ${fails} cycles in a row had errors: ${report.errors.join(" | ")}`);
    if (once) { console.log(JSON.stringify(report, null, 2)); process.exit(report.errors.length ? 1 : 0); }
    for (let t = 0; t < interval && !stop; t += 1000) await sleep(1000);
  }
  console.log("peg keeper stopped");
}
main();
