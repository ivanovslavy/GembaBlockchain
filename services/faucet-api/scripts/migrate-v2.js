// Migrate the public testnet faucet: GembaFaucet (0x0147…) → GembaFaucetV2 (relayer-gated). TESTNET ONLY.
//   live: KEY_FILE=<file holding the founder key> RELAYER=0x… node scripts/migrate-v2.js
//   fork: IMPERSONATE=1 RPC_URL=http://127.0.0.1:8546 RELAYER=0x… RECORD=/tmp/x.json node scripts/migrate-v2.js
// The founder key is found by deriving each 64-hex string's address in-process; nothing from KEY_FILE is
// printed. Idempotent: every step is skipped when the chain already shows it done; tx hashes go to RECORD.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const here = path.dirname(fileURLToPath(import.meta.url));
const RPC = process.env.RPC_URL || "https://rpc2.gembascan.io";
const RECORD = process.env.RECORD || path.join(here, "../deployments/faucet-v2-testnet.json");
const FOUNDER = "0x5578c75F22dE0bf1caA4BdD46BA28406C696a5dC";
const OLD = "0x0147581e2351dD182edD651DFEfD955CB353f8aA";
const TOKENS = {
  USDT: "0xF61647866ad7be8137230Ad688092D2f3F4A1666",
  USDC: "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF",
  EURC: "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e",
};
// Slavy 30.11.2026: 10 GMB + 10 of each stablecoin per person per 24 h. Global daily budgets bound abuse.
const GMB_AMOUNT = ethers.parseEther(process.env.GMB_AMOUNT || "10");
const GMB_CAP = ethers.parseEther(process.env.GMB_DAILY_CAP || "500");
const TOK_AMOUNT = ethers.parseUnits(process.env.TOKEN_AMOUNT || "10", 6);
const TOK_CAP = ethers.parseUnits(process.env.TOKEN_DAILY_CAP || "2000", 6);
const RELAYER_GAS = ethers.parseEther(process.env.RELAYER_GAS || "20");
const RELAYER = ethers.getAddress(process.env.RELAYER || "");

const art = JSON.parse(fs.readFileSync(path.join(here, "../../../contracts/out/GembaFaucetV2.sol/GembaFaucetV2.json"), "utf8"));
const OLD_ABI = ["function pause()", "function paused() view returns (bool)", "function withdrawGMB(address,uint256)", "function owner() view returns (address)"];
const TOK_ABI = ["function setMinter(address,bool)", "function isMinter(address) view returns (bool)", "function owner() view returns (address)"];

const provider = new ethers.JsonRpcProvider(RPC, 821207, { staticNetwork: true, cacheTimeout: -1 });
const rec = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, "utf8")) : { network: "gemba-testnet-1", chainId: 821207, txs: {} };
const save = () => { fs.mkdirSync(path.dirname(RECORD), { recursive: true }); fs.writeFileSync(RECORD, JSON.stringify(rec, null, 2) + "\n"); };

let founder;
if (process.env.IMPERSONATE) {
  await provider.send("anvil_impersonateAccount", [FOUNDER]);
  founder = await provider.getSigner(FOUNDER);
} else {
  for (const m of fs.readFileSync(process.env.KEY_FILE, "utf8").matchAll(/(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/g)) {
    try { const w = new ethers.Wallet("0x" + m[1]); if (w.address === FOUNDER) { founder = w.connect(provider); break; } } catch {}
  }
  if (!founder) throw new Error("founder key not found in KEY_FILE");
}
console.log(`founder ${FOUNDER} · ${ethers.formatEther(await provider.getBalance(FOUNDER))} GMB · rpc ${RPC}`);

/** Gemba gas rule: estimates run low — use max(estimate × 2, floor). */
async function send(label, contract, fn, args, overrides = {}, floor = 150_000n) {
  const est = await contract[fn].estimateGas(...args, overrides);
  const tx = await contract[fn](...args, { ...overrides, gasLimit: est * 2n > floor ? est * 2n : floor });
  const rc = await tx.wait();
  if (rc.status !== 1) throw new Error(`${label} failed`);
  rec.txs[label] = tx.hash; save();
  console.log(`✓ ${label}  ${tx.hash}`);
  return rc;
}

// 1. deploy
if (!rec.faucetV2 || (await provider.getCode(rec.faucetV2)) === "0x") {
  const f = await new ethers.ContractFactory(art.abi, art.bytecode.object, founder).deploy(FOUNDER);
  const rc = await f.deploymentTransaction().wait();
  rec.faucetV2 = await f.getAddress(); rec.txs.deployV2 = rc.hash; save();
  console.log(`✓ deploy GembaFaucetV2 ${rec.faucetV2}  ${rc.hash}`);
}
const v2 = new ethers.Contract(rec.faucetV2, art.abi, founder);

// 2. assets
const want = [["GMB", ethers.ZeroAddress, GMB_AMOUNT, GMB_CAP], ...Object.entries(TOKENS).map(([s, a]) => [s, a, TOK_AMOUNT, TOK_CAP])];
for (const [sym, a, amt, cap] of want) {
  const cur = await v2.assets(a);
  if (cur.supported && cur.amount === amt && cur.dailyCap === cap) continue;
  await send(`configure${sym}`, v2, "configureAsset", [a, true, amt, cap]);
}

// 3. relayer
if (!(await v2.relayers(RELAYER))) await send("setRelayer", v2, "setRelayer", [RELAYER, true]);
if ((await provider.getBalance(RELAYER)) < RELAYER_GAS / 2n) {
  const tx = await founder.sendTransaction({ to: RELAYER, value: RELAYER_GAS, gasLimit: 50_000n });
  await tx.wait(); rec.txs.fundRelayer = tx.hash; save();
  console.log(`✓ fund relayer ${ethers.formatEther(RELAYER_GAS)} GMB  ${tx.hash}`);
}

// 4. minter rights: grant V2 first, then pause + revoke the old faucet (no window where nobody can mint)
for (const [sym, a] of Object.entries(TOKENS)) {
  const t = new ethers.Contract(a, TOK_ABI, founder);
  if (!(await t.isMinter(rec.faucetV2))) await send(`minterV2${sym}`, t, "setMinter", [rec.faucetV2, true], {}, 80_000n);
}
const old = new ethers.Contract(OLD, OLD_ABI, founder);
if (!(await old.paused())) await send("pauseOld", old, "pause", [], {}, 80_000n);
for (const [sym, a] of Object.entries(TOKENS)) {
  const t = new ethers.Contract(a, TOK_ABI, founder);
  if (await t.isMinter(OLD)) await send(`revokeOld${sym}`, t, "setMinter", [OLD, false], {}, 80_000n);
}

// 5. move the old faucet's GMB reserve into V2
const oldBal = await provider.getBalance(OLD);
if (oldBal > 0n) await send("moveReserve", old, "withdrawGMB", [rec.faucetV2, oldBal], {}, 120_000n);

// 6. final state
const rows = [];
for (const [sym, a] of want.map((w) => [w[0], w[1]])) {
  const s = await v2.assets(a);
  rows.push(`${sym}: ${s.supported ? "on" : "OFF"} · ${sym === "GMB" ? ethers.formatEther(s.amount) : ethers.formatUnits(s.amount, 6)}/claim · cap ${sym === "GMB" ? ethers.formatEther(s.dailyCap) : ethers.formatUnits(s.dailyCap, 6)}/24h`);
}
const minters = {};
for (const [sym, a] of Object.entries(TOKENS)) {
  const t = new ethers.Contract(a, TOK_ABI, provider);
  minters[sym] = { v2: await t.isMinter(rec.faucetV2), old: await t.isMinter(OLD) };
}
console.log("\n=== state ===");
console.log(`V2 ${rec.faucetV2} · reserve ${ethers.formatEther(await provider.getBalance(rec.faucetV2))} GMB · relayer ${RELAYER} ok=${await v2.relayers(RELAYER)} gas ${ethers.formatEther(await provider.getBalance(RELAYER))} GMB`);
rows.forEach((r) => console.log("  " + r));
console.log(`minters: ${JSON.stringify(minters)}`);
console.log(`old faucet: paused=${await old.paused()} · reserve ${ethers.formatEther(await provider.getBalance(OLD))} GMB`);
rec.state = { at: new Date().toISOString(), relayer: RELAYER, gmbPerClaim: ethers.formatEther(GMB_AMOUNT), tokenPerClaim: ethers.formatUnits(TOK_AMOUNT, 6), gmbDailyCap: ethers.formatEther(GMB_CAP), tokenDailyCap: ethers.formatUnits(TOK_CAP, 6) };
save();
