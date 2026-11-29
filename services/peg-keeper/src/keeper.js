// One keeper cycle: (1) EUR/USD from GembaPay → GembaPeg, (2) every pool back to the peg, (3) inventory refill at the peg.
// 🔴 TESTNET ONLY. Every step logs; a failing step never stops the others (and never sends anything it could not check).
import { ethers } from "ethers";
import { A, ASSETS, POOLS, ABI, poolTarget, deviation, gembaPayEurUsd, chainlinkEurUsd, padded } from "./lib.js";

const n = (k, d) => (process.env[k] !== undefined ? Number(process.env[k]) : d);
export const CFG = {
  rateMinChangeBps: n("RATE_MIN_CHANGE_BPS", 10),   // push the rate when it moved ≥ 0.10 %
  rateHeartbeatSec: n("RATE_HEARTBEAT_SEC", 1800),  // …or every 30 min anyway (the peg calls a rate older than 1 h stale)
  maxSourceDiffBps: n("MAX_SOURCE_DIFF_BPS", 100),  // GembaPay vs Chainlink disagree by > 1 % → do not push
  poolDevBps: n("POOL_DEV_BPS", 25),                // pool > 0.25 % off the peg → arbitrage it back
  inventory: n("INVENTORY_UNITS", 50_000),          // keeper stock per asset (whole units)
  minGasGmb: n("MIN_GAS_GMB", 100),
};

const PEG_ABI = [
  "function eurUsdE8() view returns (uint256)",
  "function rateUpdatedAt() view returns (uint256)",
  "function setRate(uint256)",
  "function swap(address,address,uint256,uint256,address) payable returns (uint256)",
  "function quote(address,address,uint256) view returns (uint256)",
  "function gmbReserve() view returns (uint256)",
];
const pegToken = (asset) => (asset === "GMB" ? ethers.ZeroAddress : ASSETS[asset].token);

export async function cycle({ wallet, peg: pegAddr, log = console.log }) {
  const me = await wallet.getAddress();
  const fail = (label, e) => { wallet.reset?.(); report.errors.push(`${label}: ${e.shortMessage || e.message}`); log(`🔴 ${label}: ${e.shortMessage || e.message}`); };
  const peg = new ethers.Contract(pegAddr, PEG_ABI, wallet);
  const report = { at: new Date().toISOString(), rate: null, pools: [], refills: [], errors: [] };

  // ── 1. rate ──────────────────────────────────────────────────────────────────────────────────
  try {
    const { eurUsd } = await gembaPayEurUsd();
    const cl = await chainlinkEurUsd();
    report.rate = { gembapay: eurUsd, chainlink: cl };
    if (cl && Math.abs(eurUsd - cl) / cl * 10_000 > CFG.maxSourceDiffBps) {
      throw new Error(`GembaPay ${eurUsd.toFixed(5)} vs Chainlink ${cl.toFixed(5)} differ > ${CFG.maxSourceDiffBps / 100} % — NOT pushed`);
    }
    const target = BigInt(Math.round(eurUsd * 1e8));
    const cur = await peg.eurUsdE8(), at = await peg.rateUpdatedAt();
    const age = BigInt((await wallet.provider.getBlock("latest")).timestamp) - at; // chain time, as the peg sees it
    const moved = (target > cur ? target - cur : cur - target) * 10_000n >= cur * BigInt(CFG.rateMinChangeBps);
    if (moved || age > BigInt(CFG.rateHeartbeatSec)) {
      const cap = (cur * 199n) / 10_000n; // stay inside the contract's 2 % step
      const next = target > cur + cap ? cur + cap : target < cur - cap ? cur - cap : target;
      const tx = await peg.setRate(next, await padded(peg.setRate, [next], {}, 120_000n));
      await tx.wait();
      report.rate.pushed = Number(next) / 1e8;
      log(`rate ${Number(cur) / 1e8} → ${Number(next) / 1e8} (GembaPay ${eurUsd.toFixed(6)}, Chainlink ${cl?.toFixed(6) ?? "n/a"}) tx ${tx.hash}`);
    }
  } catch (e) { fail("rate", e); }

  const eurUsd = Number(await peg.eurUsdE8()) / 1e8;

  // ── 2. pools ─────────────────────────────────────────────────────────────────────────────────
  const factory = new ethers.Contract(A.V3_FACTORY, ABI.factory, wallet.provider);
  const router = new ethers.Contract(A.ROUTER02, ABI.router, wallet);
  for (const p of POOLS) {
    const name = `${p.a}/${p.b} ${p.fee / 1e4}%`;
    try {
      const t = poolTarget(p, eurUsd);
      const addr = await factory.getPool(t.token0, t.token1, p.fee);
      if (addr === ethers.ZeroAddress) { report.pools.push({ name, missing: true }); continue; }
      const pool = new ethers.Contract(addr, ABI.pool, wallet.provider);
      const [sqrt] = await pool.slot0();
      const dev = deviation(sqrt, t.sqrtX96);
      const row = { name, pool: addr, devBps: +(dev * 10_000).toFixed(2) };
      if (Math.abs(dev) * 10_000 > CFG.poolDevBps) {
        // price = token1 per token0. Too high → sell token0 down to the target, else sell token1 up to it.
        const zeroForOne = dev > 0;
        const [inA, outA] = zeroForOne ? [t.s0, t.s1] : [t.s1, t.s0];
        const tokIn = new ethers.Contract(ASSETS[inA].token, ABI.erc20, wallet);
        const bal = await tokIn.balanceOf(me);
        if (bal === 0n) throw new Error(`no ${inA} inventory`);
        await ensureAllowance(tokIn, A.ROUTER02, me);
        const params = { tokenIn: ASSETS[inA].token, tokenOut: ASSETS[outA].token, fee: p.fee, recipient: me, amountIn: bal, amountOutMinimum: 0n, sqrtPriceLimitX96: t.sqrtX96 };
        const out = await router.exactInputSingle.staticCall(params);
        params.amountOutMinimum = (out * 995n) / 1000n;
        const b0 = await tokIn.balanceOf(me);
        const tx = await router.exactInputSingle(params, await padded(router.exactInputSingle, [params]));
        await tx.wait();
        const used = b0 - (await tokIn.balanceOf(me));
        const [after] = await pool.slot0();
        row.fixed = { sold: `${ethers.formatUnits(used, ASSETS[inA].dec)} ${inA}`, got: `${ethers.formatUnits(out, ASSETS[outA].dec)} ${outA}`, devAfterBps: +(deviation(after, t.sqrtX96) * 10_000).toFixed(2), tx: tx.hash };
        log(`pool ${name}: ${row.devBps} bps off → sold ${row.fixed.sold} for ${row.fixed.got}, now ${row.fixed.devAfterBps} bps (tx ${tx.hash})`);
      }
      report.pools.push(row);
    } catch (e) { fail(`pool ${name}`, e); }
  }

  // ── 3. inventory refill at the peg ───────────────────────────────────────────────────────────
  try {
    await refill({ wallet, peg, me, eurUsd, report, log });
  } catch (e) { fail("refill", e); }

  report.gmbReserve = ethers.formatEther(await peg.gmbReserve());
  report.gas = ethers.formatEther(await wallet.provider.getBalance(me));
  return report;
}

async function ensureAllowance(token, spender, me) {
  if ((await token.allowance(me, spender)) < ethers.MaxUint256 / 2n) {
    const tx = await token.approve(spender, ethers.MaxUint256, await padded(token.approve, [spender, ethers.MaxUint256], {}, 100_000n));
    await tx.wait();
  }
}

async function refill({ wallet, peg, me, eurUsd, report, log }) {
  const wgmb = new ethers.Contract(A.WGMB, [...ABI.erc20, ...ABI.wgmb], wallet);
  // keep native GMB for gas
  const gas = await wallet.provider.getBalance(me);
  const minGas = ethers.parseEther(String(CFG.minGasGmb));
  if (gas < minGas) {
    const w = await wgmb.balanceOf(me), need = minGas * 2n - gas;
    if (w >= need) { await (await wgmb.withdraw(need, await padded(wgmb.withdraw, [need], {}, 80_000n))).wait(); log(`gas: unwrapped ${ethers.formatEther(need)} WGMB`); }
    else report.errors.push("keeper is low on GMB for gas");
  }
  const eurVal = (asset, raw) => Number(ethers.formatUnits(raw, ASSETS[asset].dec)) * (ASSETS[asset].cur === "USD" ? 1 / eurUsd : 1);
  const bal = {};
  for (const a of Object.keys(ASSETS)) bal[a] = await new ethers.Contract(ASSETS[a].token, ABI.erc20, wallet.provider).balanceOf(me);
  const targetRaw = (a) => ethers.parseUnits(String(CFG.inventory), ASSETS[a].dec);
  for (const low of Object.keys(ASSETS)) {
    if (bal[low] * 10n >= targetRaw(low) * 4n) continue; // ≥ 40 % of the target → fine
    // pay with the asset that is furthest above its own target
    const rich = Object.keys(ASSETS).filter((a) => a !== low && bal[a] > targetRaw(a))
      .sort((x, y) => eurVal(y, bal[y] - targetRaw(y)) - eurVal(x, bal[x] - targetRaw(x)))[0];
    if (!rich) { report.errors.push(`inventory: ${low} low and nothing to pay with`); continue; }
    const wantEur = eurVal(low, targetRaw(low) - bal[low]);
    const haveEur = eurVal(rich, bal[rich] - targetRaw(rich));
    const payEur = Math.min(wantEur, haveEur);
    const unitsRich = payEur / (ASSETS[rich].cur === "USD" ? 1 / eurUsd : 1);
    const pay = ethers.parseUnits(unitsRich.toFixed(ASSETS[rich].dec === 18 ? 6 : 4), ASSETS[rich].dec);
    if (pay === 0n) continue;
    let tx;
    if (rich === "GMB") {
      await (await wgmb.withdraw(pay, await padded(wgmb.withdraw, [pay], {}, 80_000n))).wait();
      tx = await peg.swap(ethers.ZeroAddress, pegToken(low), pay, 0n, me, await padded(peg.swap, [ethers.ZeroAddress, pegToken(low), pay, 0n, me], { value: pay }, 200_000n));
    } else {
      const t = new ethers.Contract(ASSETS[rich].token, ABI.erc20, wallet);
      await ensureAllowance(t, await peg.getAddress(), me);
      const nb = await wallet.provider.getBalance(me);
      tx = await peg.swap(pegToken(rich), pegToken(low), pay, 0n, me, await padded(peg.swap, [pegToken(rich), pegToken(low), pay, 0n, me], {}, 200_000n));
      await tx.wait();
      if (low === "GMB") { // the peg paid native GMB → wrap it into pool inventory
        const got = (await wallet.provider.getBalance(me)) - nb;
        if (got > 0n) await (await wgmb.deposit(await padded(wgmb.deposit, [], { value: got }, 80_000n))).wait();
      }
    }
    await tx.wait();
    report.refills.push(`${ethers.formatUnits(pay, ASSETS[rich].dec)} ${rich} → ${low}`);
    log(`refill: ${ethers.formatUnits(pay, ASSETS[rich].dec)} ${rich} → ${low} at the peg (tx ${tx.hash})`);
    bal[rich] -= pay; bal[low] = await new ethers.Contract(ASSETS[low].token, ABI.erc20, wallet.provider).balanceOf(me);
  }
}
