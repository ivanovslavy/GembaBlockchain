import { useEffect, useState } from "react";
import { useAccount, useReadContract, useReadContracts, useWaitForTransactionReceipt } from "wagmi";
import { encodeFunctionData, formatUnits, getAddress, parseUnits, zeroAddress } from "viem";
import { useWriteContract } from "../lib/write.js";
import { approveAndWait, GAS_RESERVE } from "../lib/approve.js";
import { DEX, DEFAULT_CHAIN_ID, ERC20_ABI, V3_FACTORY_ABI, V3_POOL_ABI, NPM_ABI } from "../config/chains.js";
import { getAmountsForLiquidity, sqrtPriceX96FromAmounts, fullRange } from "../lib/v3math.js";

// Uniswap V3 liquidity for <token> / GMB (29.11.2026) — full-range positions (an NFT), as on gembatools.io.
// Safety: (1) the parent never shows this for a taxed token; (2) every transaction is SIMULATED first (pad: true) — a
// V3 pool reverts a taxed transfer, so a fee-on-transfer token the probes missed fails here and nothing is sent;
// (3) GMB goes in as msg.value and the multicall always ends with refundETH(): what the mint does not use comes back in
// the same transaction (without it the rest would sit in the position manager for anyone to take).
const fmt = (v, d, p = 6) => { try { return Number(formatUnits(v ?? 0n, d)).toLocaleString(undefined, { maximumFractionDigits: p }); } catch { return "0"; } };
const parse = (a, d) => { try { return a ? parseUnits(a, d) : 0n; } catch { return 0n; } };
const U128 = (1n << 128n) - 1n;
const FEES = [[500, "0.05%"], [3000, "0.3%"], [10000, "1%"]];
const MIN_BPS = 9800n;   // amount minimums: 98 % of what is put in (2 % slippage)
const enc = (functionName, args) => encodeFunctionData({ abi: NPM_ABI, functionName, args });
const dl = () => BigInt(Math.floor(Date.now() / 1000) + 1200);

function failMsg(e, what) {
  if (e?.code === "WRONG_NETWORK") return e.message;
  if (e?.code === "SIM_REVERT") return `${what} would fail on-chain, so nothing was sent. If this token takes a fee on transfers it cannot go into a V3 pool — tick "Fee-on-transfer" and use Uniswap V2. (${e.message.slice(0, 100)})`;
  if (e?.shortMessage?.startsWith("The approval")) return e.shortMessage;
  return `${what} failed — please try again or check your wallet.`;
}

export default function V3Liquidity({ token, sym, dec, tokBal, gmbBal, mode, onChanged }) {
  const { address } = useAccount();
  const dex = DEX[DEFAULT_CHAIN_ID];
  const v3 = dex.v3;
  const wgmb = getAddress(dex.wgmb);
  const npm = v3.positionManager;
  const [fee, setFee] = useState(3000);
  const [amtToken, setAmtToken] = useState("");
  const [amtGmbManual, setAmtGmbManual] = useState("");
  const [step, setStep] = useState("");
  const [err, setErr] = useState("");
  const [txHash, setTxHash] = useState(null);
  const [done, setDone] = useState("");
  const { writeContractAsync, isPending } = useWriteContract();
  const { isSuccess: mined } = useWaitForTransactionReceipt({ hash: txHash, query: { enabled: !!txHash } });

  const tokenIs0 = token.toLowerCase() < wgmb.toLowerCase();
  const [t0, t1] = tokenIs0 ? [token, wgmb] : [wgmb, token];
  const [lo, hi] = fullRange(fee);

  const { data: pool, refetch: refetchPool } = useReadContract({ address: v3.factory, abi: V3_FACTORY_ABI, functionName: "getPool", args: [t0, t1, fee] });
  const hasPool = !!pool && pool !== zeroAddress;
  const { data: slot0, refetch: refetchSlot } = useReadContract({ address: hasPool ? pool : undefined, abi: V3_POOL_ABI, functionName: "slot0", query: { enabled: hasPool, refetchInterval: 10000 } });
  const sqrtP = slot0 ? slot0[0] : 0n;
  const live = hasPool && sqrtP > 0n;
  const { data: allowance, refetch: refetchAllow } = useReadContract({ address: token, abi: ERC20_ABI, functionName: "allowance", args: [address, npm], query: { enabled: !!address } });

  // existing pool: for a full-range position the GMB follows the pool's price
  const unit = live ? getAmountsForLiquidity(sqrtP, lo, hi, 10n ** 24n) : null;
  const uTok = unit ? (tokenIs0 ? unit.amount0 : unit.amount1) : 0n;
  const uGmb = unit ? (tokenIs0 ? unit.amount1 : unit.amount0) : 0n;
  const amtTokenWei = parse(amtToken, dec);
  const amtGmbWei = live ? (amtTokenWei > 0n && uTok > 0n ? (amtTokenWei * uGmb) / uTok + 1n : 0n) : parse(amtGmbManual, 18);
  const gmbSpendable = gmbBal > GAS_RESERVE ? gmbBal - GAS_RESERVE : 0n;
  const needApprove = (allowance ?? 0n) < amtTokenWei;
  const short = amtTokenWei > tokBal ? sym : amtGmbWei > gmbSpendable ? "GMB" : null;

  function maxToken() {
    let v = tokBal;
    if (live && uGmb > 0n) { const byGmb = (gmbSpendable * uTok) / uGmb; if (byGmb < v) v = byGmb; }
    setAmtToken(formatUnits(v, dec));
  }

  // ── positions (for Remove) ──
  const { data: nBal, refetch: refetchN } = useReadContract({ address: npm, abi: NPM_ABI, functionName: "balanceOf", args: [address], query: { enabled: !!address && mode === "remove" } });
  const n = Math.min(Number(nBal ?? 0n), 100);
  const { data: idsQ, refetch: refetchIds } = useReadContracts({
    contracts: Array.from({ length: n }, (_, i) => ({ address: npm, abi: NPM_ABI, functionName: "tokenOfOwnerByIndex", args: [address, BigInt(i)] })),
    query: { enabled: mode === "remove" && n > 0 },
  });
  const ids = (idsQ || []).map((r) => r?.result).filter((x) => x !== undefined);
  const { data: posQ, refetch: refetchPos } = useReadContracts({
    contracts: ids.map((id) => ({ address: npm, abi: NPM_ABI, functionName: "positions", args: [id] })),
    query: { enabled: mode === "remove" && ids.length > 0 },
  });
  const mine = ids.map((id, i) => ({ id, p: posQ?.[i]?.result }))
    .filter(({ p }) => p && [p[2], p[3]].some((a) => a.toLowerCase() === token.toLowerCase()) && (p[7] > 0n || p[10] > 0n || p[11] > 0n));

  useEffect(() => {
    if (!mined) return;
    refetchPool(); refetchSlot(); refetchAllow(); refetchN(); refetchIds(); refetchPos(); onChanged?.();
  }, [mined]); // eslint-disable-line react-hooks/exhaustive-deps

  async function add() {
    const amt0 = tokenIs0 ? amtTokenWei : amtGmbWei, amt1 = tokenIs0 ? amtGmbWei : amtTokenWei;
    const calls = [];
    if (!live) calls.push(enc("createAndInitializePoolIfNecessary", [t0, t1, fee, sqrtPriceX96FromAmounts(amt0, amt1)]));
    calls.push(enc("mint", [{ token0: t0, token1: t1, fee, tickLower: lo, tickUpper: hi, amount0Desired: amt0, amount1Desired: amt1,
      amount0Min: (amt0 * MIN_BPS) / 10000n, amount1Min: (amt1 * MIN_BPS) / 10000n, recipient: address, deadline: dl() }]));
    calls.push(enc("refundETH", []));
    const h = await writeContractAsync({ address: npm, abi: NPM_ABI, functionName: "multicall", args: [calls], value: amtGmbWei, pad: true });
    setTxHash(h); setDone(live ? "Position minted ✓" : "Pool created · position minted ✓"); setAmtToken(""); setAmtGmbManual("");
  }
  async function addClick() {
    setErr(""); setTxHash(null); setDone("");
    try {
      if (needApprove) { setStep("approve"); await approveAndWait(writeContractAsync, { token, owner: address, spender: npm, amount: amtTokenWei }); await refetchAllow(); }
      setStep("act"); await add();
    } catch (e) { console.error(e); setErr(failMsg(e, "Adding the liquidity")); }
    finally { setStep(""); }
  }
  async function remove(id, p, pct) {
    setErr(""); setTxHash(null); setDone("");
    const L = (p[7] * BigInt(pct)) / 100n;
    const calls = [];
    if (L > 0n) calls.push(enc("decreaseLiquidity", [{ tokenId: id, liquidity: L, amount0Min: 0n, amount1Min: 0n, deadline: dl() }]));
    // collect into the position manager (recipient 0 = itself), then GMB unwrapped and the token swept to the wallet
    calls.push(enc("collect", [{ tokenId: id, recipient: zeroAddress, amount0Max: U128, amount1Max: U128 }]));
    for (const t of [p[2], p[3]]) calls.push(t.toLowerCase() === wgmb.toLowerCase() ? enc("unwrapWETH9", [0n, address]) : enc("sweepToken", [t, 0n, address]));
    if (pct === 100) calls.push(enc("burn", [id]));
    try {
      setStep(`remove-${id}`);
      const h = await writeContractAsync({ address: npm, abi: NPM_ABI, functionName: "multicall", args: [calls], pad: true });
      setTxHash(h); setDone(pct === 100 ? "Position removed and its NFT burned ✓" : `${pct}% of the position removed ✓`);
    } catch (e) { console.error(e); setErr(failMsg(e, "Removing the liquidity")); }
    finally { setStep(""); }
  }

  const busy = !!step || isPending;
  const feeLbl = (f) => FEES.find(([x]) => x === Number(f))?.[1] || `${Number(f) / 10000}%`;

  return (
    <div data-testid="v3-liquidity">
      {mode === "add" ? (
        <>
          <div className="field">
            <label>Fee tier</label>
            <div className="tabs">
              {FEES.map(([f, l]) => <button key={f} type="button" className={`tab${fee === f ? " on" : ""}`} data-testid={`v3-fee-${f}`} onClick={() => setFee(f)}>{l}</button>)}
            </div>
          </div>
          <div className="meta" style={{ marginBottom: 12 }}>
            <div className="r"><span>V3 pool</span><span data-testid="v3-pool-state">{live ? `${sym} / GMB · ${feeLbl(fee)}` : hasPool ? "exists (not initialised) — your amounts set the price" : "will be created — your amounts set the price"}</span></div>
            <div className="r"><span>Range</span><span>Full range (like V2) · you receive a position NFT</span></div>
          </div>
          <div className="tokrow">
            <div className="lbl"><span>{sym} amount</span><span>Balance: {fmt(tokBal, dec)} <button className="pill" data-testid="v3-max-token" onClick={maxToken}>max</button></span></div>
            <input className="amt" inputMode="decimal" placeholder="0.0" value={amtToken} onChange={(e) => setAmtToken(e.target.value.replace(/[^0-9.]/g, ""))} />
          </div>
          <div className="tokrow">
            <div className="lbl"><span>GMB amount{live ? " (auto, at the pool's price)" : ""}</span><span>Balance: {fmt(gmbBal, 18)}{!live && <> <button className="pill" data-testid="v3-max-gmb" onClick={() => setAmtGmbManual(formatUnits(gmbSpendable, 18))}>max</button></>}</span></div>
            <input className="amt" inputMode="decimal" placeholder="0.0" readOnly={live}
              value={live ? (amtTokenWei > 0n ? fmt(amtGmbWei, 18, 8) : "") : amtGmbManual}
              onChange={(e) => setAmtGmbManual(e.target.value.replace(/[^0-9.]/g, ""))} />
          </div>
          {amtTokenWei === 0n || amtGmbWei === 0n ? <button className="btn" disabled>Enter amounts</button>
            : short ? <button className="btn" disabled>Insufficient {short}</button>
            : step ? <button className="btn" disabled>{step === "approve" ? `Approving ${sym}… (adding follows)` : "Add liquidity (V3) — confirm in wallet…"}</button>
            : <button className="btn" disabled={busy} onClick={addClick}>{needApprove ? `Approve ${sym} & Add liquidity (V3)` : "Add liquidity (V3)"}</button>}
        </>
      ) : (
        <>
          {mine.length === 0 && <div className="meta"><div className="r"><span>No Uniswap V3 positions with {sym} in this wallet.</span></div></div>}
          {mine.map(({ id, p }) => <PositionRow key={String(id)} id={id} p={p} sym={sym} busy={busy} removing={step === `remove-${id}`} onRemove={remove} feeLbl={feeLbl} />)}
        </>
      )}
      {err && <div className="err" data-testid="v3-err">{err}</div>}
      {mined && txHash && <div className="ok" data-testid="v3-done">{done} <a href={`https://testnet.gembascan.io/tx/${txHash}`} target="_blank" rel="noreferrer">View</a></div>}
    </div>
  );
}

function PositionRow({ id, p, sym, busy, removing, onRemove, feeLbl }) {
  const [pct, setPct] = useState(100);
  return (
    <div className="meta" style={{ marginBottom: 10 }} data-testid={`v3-pos-${id}`}>
      <div className="r"><span>Position NFT</span><span>#{String(id)} · {sym} / GMB · {feeLbl(p[4])}</span></div>
      <div className="r"><span>Liquidity</span><span>{p[7] > 0n ? p[7].toString() : "0 (fees only)"}</span></div>
      <div className="r"><span>Remove</span><span>{[25, 50, 100].map((x) => <button key={x} type="button" className={`pill${pct === x ? " on" : ""}`} style={{ marginLeft: 4, fontWeight: pct === x ? 700 : 400 }} onClick={() => setPct(x)}>{x === 100 ? "100% + burn NFT" : `${x}%`}</button>)}</span></div>
      <button className="btn" disabled={busy} onClick={() => onRemove(id, p, pct)}>{removing ? "Removing — confirm in wallet…" : `Remove ${pct}% (GMB and ${sym} back to your wallet)`}</button>
    </div>
  );
}
