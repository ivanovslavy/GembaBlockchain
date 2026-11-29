// ONE-TIME testnet setup of the GMB / EURC / USDC / USDT peg (run from the laptop, not from a server):
//   1. deploy GembaPeg (owner = founder, keeper = KEEPER_ADDRESS) at the live GembaPay EUR/USD rate;
//   2. make GembaPeg a minter of USDT / USDC / EURC and fund it with PEG_RESERVE_GMB;
//   3. create the six Uniswap V3 pools at the peg and add full-range liquidity (GMB pools: POOL_GMB GMB each);
//   4. stock the keeper (KEEPER_GMB GMB for gas + INVENTORY of each asset).
// Idempotent: every finished step is in deployments/gemba-peg-testnet.json and is skipped on a re-run.
//   live:  KEY_FILE=<file with the founder key> KEEPER_ADDRESS=0x… node scripts/setup-testnet.js
//   fork:  IMPERSONATE=1 ALLOW_FORK=1 RPC_URLS=http://127.0.0.1:8546 KEEPER_ADDRESS=0x… RECORD=/tmp/x.json node scripts/setup-testnet.js
// The founder key is found by deriving each 64-hex string's address in-process; nothing from KEY_FILE is printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { A, ASSETS, POOLS, ABI, poolTarget, deviation, fullRange, gembaPayEurUsd, chainlinkEurUsd, connect, padded } from "../src/lib.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const RECORD = process.env.RECORD || path.join(here, "../deployments/gemba-peg-testnet.json");
const art = JSON.parse(fs.readFileSync(path.join(here, "../abi/GembaPeg.json"), "utf8"));
const POOL_GMB = Number(process.env.POOL_GMB || 333_333);
const PEG_RESERVE_GMB = Number(process.env.PEG_RESERVE_GMB || 300_000);
const KEEPER_GMB = Number(process.env.KEEPER_GMB || 1_000);
const INVENTORY = Number(process.env.INVENTORY_UNITS || 50_000);
const FEE_BPS = 10;

const rec = fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, "utf8")) : { network: "gemba-testnet-1", chainId: 821207, pools: {}, txs: {} };
const save = () => fs.writeFileSync(RECORD, JSON.stringify(rec, null, 2) + "\n");
const log = (...a) => console.log(...a);

(async () => {
  const provider = await connect();
  let founder;
  if (process.env.IMPERSONATE) {
    await provider.send("anvil_impersonateAccount", [A.FOUNDER]);
    founder = await provider.getSigner(A.FOUNDER);
  } else {
    for (const m of fs.readFileSync(process.env.KEY_FILE, "utf8").matchAll(/(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/g)) {
      try { const w = new ethers.Wallet("0x" + m[1]); if (w.address === A.FOUNDER) { founder = w.connect(provider); break; } } catch {}
    }
    if (!founder) throw new Error("founder key not found in KEY_FILE");
  }
  const keeper = ethers.getAddress(process.env.KEEPER_ADDRESS);
  log(`founder ${A.FOUNDER} · ${ethers.formatEther(await provider.getBalance(A.FOUNDER))} GMB · keeper ${keeper}`);
  const send = async (label, c, fn, args, ov = {}, floor = 300_000n) => {
    const tx = await c[fn](...args, await padded(c[fn], args, ov, floor));
    const r = await tx.wait();
    if (r.status !== 1) throw new Error(`${label} failed`);
    rec.txs[label] = tx.hash; save();
    log(`  ✓ ${label} ${tx.hash}`);
    return r;
  };

  // ── rate ──
  const { eurUsd } = await gembaPayEurUsd();
  const cl = await chainlinkEurUsd();
  log(`EUR/USD: GembaPay ${eurUsd.toFixed(6)} · Chainlink ${cl?.toFixed(6) ?? "n/a"}`);
  if (cl && Math.abs(eurUsd - cl) / cl > 0.01) throw new Error("GembaPay and Chainlink disagree by > 1 % — stopped");
  const rateE8 = BigInt(Math.round(eurUsd * 1e8));

  // ── 1. GembaPeg ──
  if (!rec.peg) {
    const f = new ethers.ContractFactory(art.abi, art.bytecode, founder);
    const args = [A.FOUNDER, keeper, A.USDT, A.USDC, A.EURC, rateE8, FEE_BPS];
    const dtx = await f.getDeployTransaction(...args);
    const est = await provider.estimateGas({ ...dtx, from: A.FOUNDER });
    const c = await f.deploy(...args, { gasLimit: est * 2n });
    const r = await c.deploymentTransaction().wait();
    rec.peg = await c.getAddress(); rec.keeper = keeper; rec.initialRateE8 = rateE8.toString(); rec.feeBps = FEE_BPS;
    rec.compiler = { solc: art.compiler, evm: art.evm, optimizerRuns: 200, source: "contracts/src/peg/GembaPeg.sol:GembaPeg", args: args.map(String) };
    rec.txs.deployPeg = r.hash; save();
    log(`  ✓ GembaPeg ${rec.peg} (tx ${r.hash})`);
  }
  const peg = new ethers.Contract(rec.peg, art.abi, founder);

  // ── 2. minter + reserve ──
  for (const s of ["USDT", "USDC", "EURC"]) {
    const t = new ethers.Contract(A[s], ABI.stable, founder);
    if (!(await t.isMinter(rec.peg))) await send(`setMinter${s}`, t, "setMinter", [rec.peg, true], {}, 80_000n);
  }
  if (!rec.txs.fundPeg) await send("fundPeg", peg, "fund", [], { value: ethers.parseEther(String(PEG_RESERVE_GMB)) }, 80_000n);

  // ── 3. pools ──
  const factory = new ethers.Contract(A.V3_FACTORY, ABI.factory, provider);
  const npm = new ethers.Contract(A.NPM, ABI.npm, founder);
  const unitsFor = (asset, eur) => (ASSETS[asset].cur === "USD" ? eur * eurUsd : eur); // whole units worth `eur` euros
  for (const p of POOLS) {
    const name = `${p.a}/${p.b}-${p.fee}`;
    if (rec.pools[name]?.tokenId) { log(`  · ${name} done (#${rec.pools[name].tokenId})`); continue; }
    const t = poolTarget(p, eurUsd);
    const eurSide = POOL_GMB; // every side is worth €POOL_GMB (GMB pools: exactly POOL_GMB GMB)
    const amt = (asset) => ethers.parseUnits(unitsFor(asset, eurSide).toFixed(6), ASSETS[asset].dec);
    const a0 = amt(t.s0), a1 = amt(t.s1);
    let addr = await factory.getPool(t.token0, t.token1, p.fee);
    if (addr !== ethers.ZeroAddress) {
      const [sqrt] = await new ethers.Contract(addr, ABI.pool, provider).slot0();
      const d = deviation(sqrt, t.sqrtX96);
      if (Math.abs(d) > 0.005) { log(`  ✗ ${name} exists at ${(d * 100).toFixed(3)} % off the peg — SKIPPED (would add liquidity at a wrong price)`); continue; }
    }
    // stables for this pool: minted by the founder (owner of the test stablecoins); approve exactly
    let value = 0n;
    for (const [s, a] of [[t.s0, a0], [t.s1, a1]]) {
      if (s === "GMB") { value = a; continue; }
      const st = new ethers.Contract(ASSETS[s].token, [...ABI.stable, ...ABI.erc20], founder);
      const have = await st.balanceOf(A.FOUNDER);
      if (have < a) await send(`mint${s}-${name}`, st, "mint", [A.FOUNDER, a - have], {}, 100_000n);
      await send(`approve${s}-${name}`, st, "approve", [A.NPM, a], {}, 80_000n);
    }
    const { tickLower, tickUpper } = fullRange(p.fee);
    const mint = { token0: t.token0, token1: t.token1, fee: p.fee, tickLower, tickUpper, amount0Desired: a0, amount1Desired: a1,
      amount0Min: (a0 * 98n) / 100n, amount1Min: (a1 * 98n) / 100n, recipient: A.FOUNDER, deadline: BigInt(Math.floor(Date.now() / 1000) + 1800) };
    const calls = [];
    if (addr === ethers.ZeroAddress) calls.push(npm.interface.encodeFunctionData("createAndInitializePoolIfNecessary", [t.token0, t.token1, p.fee, t.sqrtX96]));
    calls.push(npm.interface.encodeFunctionData("mint", [mint]));
    if (value) calls.push(npm.interface.encodeFunctionData("refundETH", []));
    const r = await send(`pool-${name}`, npm, "multicall", [calls], { value }, 1_500_000n);
    const ev = r.logs.map((l) => { try { return npm.interface.parseLog(l); } catch { return null; } }).find((x) => x?.name === "IncreaseLiquidity");
    addr = await factory.getPool(t.token0, t.token1, p.fee);
    rec.pools[name] = { pool: addr, fee: p.fee, token0: t.token0, token1: t.token1, tokenId: ev?.args.tokenId.toString(),
      amount0: ev?.args.amount0.toString(), amount1: ev?.args.amount1.toString(), owner: A.FOUNDER };
    save();
    log(`  ✓ ${name} pool ${addr} position #${rec.pools[name].tokenId}`);
  }

  // ── 4. keeper stock ──
  if (!rec.txs.keeperGas) {
    const tx = await founder.sendTransaction({ to: keeper, value: ethers.parseEther(String(KEEPER_GMB)) });
    await tx.wait(); rec.txs.keeperGas = tx.hash; save(); log(`  ✓ keeper gas ${tx.hash}`);
  }
  const wgmb = new ethers.Contract(A.WGMB, [...ABI.erc20, ...ABI.wgmb], founder);
  const inv = ethers.parseEther(String(INVENTORY));
  if (!rec.txs.keeperWgmb) {
    await send("wrapKeeperWgmb", wgmb, "deposit", [], { value: inv }, 80_000n);
    await send("keeperWgmb", wgmb, "transfer", [keeper, inv], {}, 80_000n);
  }
  for (const s of ["USDT", "USDC", "EURC"]) {
    if (rec.txs[`keeper${s}`]) continue;
    await send(`keeper${s}`, new ethers.Contract(A[s], ABI.stable, founder), "mint", [keeper, ethers.parseUnits(String(INVENTORY), 6)], {}, 100_000n);
  }
  rec.finishedAt = new Date().toISOString(); save();
  log(`done · founder now ${ethers.formatEther(await provider.getBalance(A.FOUNDER))} GMB · record ${RECORD}`);
})().catch((e) => { console.error(`FATAL: ${e.shortMessage || e.message}`); process.exitCode = 1; });
