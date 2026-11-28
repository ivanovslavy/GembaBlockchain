import { useEffect, useMemo, useState } from "react";
import { useAccount, useChainId, useBalance, useReadContract, useWaitForTransactionReceipt } from "wagmi";
import { useWriteContract } from "../lib/write.js";
import { readContracts } from "wagmi/actions";
import { parseUnits, formatUnits, isAddress, getAddress } from "viem";
import { DEX, NATIVE, ROUTER_ABI, ERC20_ABI, WGMB_ABI, wagmiConfig, DEFAULT_CHAIN_ID } from "../config/chains.js";
import ConnectButton from "./ConnectButton.jsx";
import { approveAndWait, GAS_RESERVE } from "../lib/approve.js";

const fmt = (v, d, p = 6) => { try { const n = Number(formatUnits(v, d)); return n.toLocaleString(undefined, { maximumFractionDigits: p }); } catch { return "0"; } };
const parse = (a, d) => { try { return a ? parseUnits(a, d) : 0n; } catch { return 0n; } };

export default function SwapForm() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const dex = DEX[chainId] || DEX[DEFAULT_CHAIN_ID];
  const wgmbToken = { address: dex.wgmb, symbol: "WGMB", name: "Wrapped GMB", decimals: 18 };

  const [tokens, setTokens] = useState([NATIVE, wgmbToken]);
  const [tIn, setTIn] = useState(NATIVE);
  const [tOut, setTOut] = useState(wgmbToken);
  const [amount, setAmount] = useState("");
  const [slip, setSlip] = useState("0.5");
  const [picking, setPicking] = useState(null); // 'in' | 'out' | null
  const [err, setErr] = useState("");
  const [txHash, setTxHash] = useState(null);
  const [step, setStep] = useState(""); // "" | "approve" | "swap" — the one-click approve + swap

  const amountIn = parse(amount, tIn.decimals);
  const wrapAddr = (t) => (t.isNative ? getAddress(dex.wgmb) : getAddress(t.address));
  const path = useMemo(() => {
    if (tIn.isNative) return [getAddress(dex.wgmb), wrapAddr(tOut)];
    if (tOut.isNative) return [wrapAddr(tIn), getAddress(dex.wgmb)];
    return [wrapAddr(tIn), wrapAddr(tOut)];
  }, [tIn, tOut]);
  const wgmbLower = dex.wgmb.toLowerCase();
  // GMB <-> WGMB is wrap/unwrap (1:1 via the WGMB contract), NOT a router swap.
  const isWrap = tIn.isNative && !tOut.isNative && tOut.address?.toLowerCase() === wgmbLower;
  const isUnwrap = !tIn.isNative && tIn.address?.toLowerCase() === wgmbLower && tOut.isNative;
  const isWrapUnwrap = isWrap || isUnwrap;
  const samePair = (tIn.isNative && tOut.isNative) || (!tIn.isNative && !tOut.isNative && tIn.address?.toLowerCase() === tOut.address?.toLowerCase());

  // quote (router) — skipped for wrap/unwrap (1:1)
  const { data: amountsOut, isError: quoteErr } = useReadContract({
    address: dex.router, abi: ROUTER_ABI, functionName: "getAmountsOut", args: [amountIn, path],
    query: { enabled: !!address && amountIn > 0n && !samePair && !isWrapUnwrap, refetchInterval: 8000 },
  });
  const routerOut = amountsOut ? amountsOut[amountsOut.length - 1] : 0n;
  const out = isWrapUnwrap ? amountIn : routerOut;
  const slipBps = BigInt(Math.round(Number(slip || "0.5") * 100));
  const minOut = isWrapUnwrap ? amountIn : routerOut - (routerOut * slipBps) / 10000n;

  // balances
  const { data: balNative, refetch: refetchNative } = useBalance({ address, query: { enabled: !!address && tIn.isNative } });
  const { data: balErc, refetch: refetchErc } = useReadContract({ address: tIn.isNative ? undefined : tIn.address, abi: ERC20_ABI, functionName: "balanceOf", args: [address], query: { enabled: !!address && !tIn.isNative } });
  const balIn = tIn.isNative ? (balNative?.value ?? 0n) : (balErc ?? 0n);

  // allowance (erc20 in)
  const { data: allowance, refetch: refetchAllow } = useReadContract({ address: tIn.isNative ? undefined : tIn.address, abi: ERC20_ABI, functionName: "allowance", args: [address, dex.router], query: { enabled: !!address && !tIn.isNative } });
  const needApprove = !tIn.isNative && !isUnwrap && amountIn > 0n && (allowance ?? 0n) < amountIn;

  const { writeContractAsync, isPending } = useWriteContract();
  const { isLoading: mining, isSuccess: mined } = useWaitForTransactionReceipt({ hash: txHash, query: { enabled: !!txHash } });
  // after a mined tx the "You pay" balance (and MAX) must be the new one, not the one before it
  useEffect(() => { if (mined) { refetchNative(); if (!tIn.isNative) refetchErc(); refetchAllow(); } }, [mined]); // eslint-disable-line react-hooks/exhaustive-deps

  function flip() { setTIn(tOut); setTOut(tIn); setAmount(""); }

  async function importToken(addr) {
    setErr("");
    if (!isAddress(addr)) { setErr("Invalid address."); return; }
    try {
      const [sym, dec] = await readContracts(wagmiConfig, { contracts: [
        { address: getAddress(addr), abi: ERC20_ABI, functionName: "symbol" },
        { address: getAddress(addr), abi: ERC20_ABI, functionName: "decimals" },
      ] });
      const t = { address: getAddress(addr), symbol: sym.result || "TOKEN", name: sym.result || "Token", decimals: Number(dec.result ?? 18) };
      setTokens((p) => (p.find((x) => !x.isNative && x.address?.toLowerCase() === t.address.toLowerCase()) ? p : [...p, t]));
      (picking === "in" ? setTIn : setTOut)(t); setPicking(null);
    } catch { setErr("Could not read token (not an ERC-20?)."); }
  }

  // one click: approve exactly amountIn, wait for it, then swap
  async function doApproveAndSwap() {
    setErr(""); setTxHash(null);
    try {
      setStep("approve");
      await approveAndWait(writeContractAsync, { token: tIn.address, owner: address, spender: dex.router, amount: amountIn });
      await refetchAllow();
      setStep("swap");
      await doSwap();
    } catch (e) { console.error(e); setErr(e?.code === "WRONG_NETWORK" ? e.message : e?.shortMessage?.startsWith("The approval") ? e.shortMessage : "Approval failed — please try again or check your wallet."); }
    finally { setStep(""); }
  }
  // MAX: the whole token balance; for GMB the balance minus a small reserve for the network fee
  function setMax() {
    const v = tIn.isNative ? (balIn > GAS_RESERVE ? balIn - GAS_RESERVE : 0n) : balIn;
    setAmount(formatUnits(v, tIn.decimals));
  }
  async function doSwap() {
    setErr(""); setTxHash(null);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    try {
      let h;
      if (isWrap) h = await writeContractAsync({ address: dex.wgmb, abi: WGMB_ABI, functionName: "deposit", value: amountIn });
      else if (isUnwrap) h = await writeContractAsync({ address: dex.wgmb, abi: WGMB_ABI, functionName: "withdraw", args: [amountIn] });
      else if (tIn.isNative) h = await writeContractAsync({ address: dex.router, abi: ROUTER_ABI, functionName: "swapExactETHForTokens", args: [minOut, path, address, deadline], value: amountIn });
      else if (tOut.isNative) h = await writeContractAsync({ address: dex.router, abi: ROUTER_ABI, functionName: "swapExactTokensForETH", args: [amountIn, minOut, path, address, deadline] });
      else h = await writeContractAsync({ address: dex.router, abi: ROUTER_ABI, functionName: "swapExactTokensForTokens", args: [amountIn, minOut, path, address, deadline] });
      setTxHash(h); setAmount("");
    } catch (e) { console.error(e); setErr(e?.code === "WRONG_NETWORK" ? e.message : "Swap failed — please try again or check your wallet."); }
  }

  const rate = out > 0n && amountIn > 0n ? (Number(formatUnits(out, tOut.decimals)) / Number(formatUnits(amountIn, tIn.decimals))) : 0;
  const insufficient = amountIn > balIn;
  const wrongChain = isConnected && chainId !== DEFAULT_CHAIN_ID;

  // T-1: flag tokens the user imported themselves. Built-in = native GMB or the canonical WGMB; anything else
  // was pasted in by address with no allowlist behind it, so warn before the user trades/approves it.
  const isUnverified = (t) => !t.isNative && t.address?.toLowerCase() !== wgmbLower;
  const showUnverified = isUnverified(tIn) || isUnverified(tOut);

  return (
    <>
      <div className="tokrow">
        <div className="lbl"><span>You pay</span>{address && <span>Balance: {fmt(balIn, tIn.decimals)} {tIn.symbol} <button className="pill" data-testid="swap-max" onClick={setMax} title={tIn.isNative ? "Whole balance minus 0.01 GMB for the network fee" : "Whole balance"}>max</button></span>}</div>
        <div className="line">
          <input className="amt" inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          <button className="tokbtn" onClick={() => setPicking("in")}>{tIn.symbol} ▾</button>
        </div>
      </div>

      <div className="flip"><button onClick={flip} title="flip">⇅</button></div>

      <div className="tokrow">
        <div className="lbl"><span>You receive</span></div>
        <div className="line">
          <input className="amt" placeholder="0.0" value={out > 0n ? fmt(out, tOut.decimals) : ""} readOnly />
          <button className="tokbtn" onClick={() => setPicking("out")}>{tOut.symbol} ▾</button>
        </div>
      </div>

      {amountIn > 0n && out > 0n && (
        <div className="meta">
          <div className="r"><span>Rate</span><span>1 {tIn.symbol} ≈ {rate.toLocaleString(undefined, { maximumFractionDigits: 6 })} {tOut.symbol}</span></div>
          <div className="r"><span>Min received</span><span>{fmt(minOut, tOut.decimals)} {tOut.symbol}</span></div>
          {!isWrapUnwrap && <div className="r"><span>Slippage</span><span className="slip"><input value={slip} onChange={(e) => setSlip(e.target.value.replace(/[^0-9.]/g, ""))} />%</span></div>}
          {isWrapUnwrap && <div className="r"><span>{isWrap ? "Wrap" : "Unwrap"}</span><span>1:1 · no fee</span></div>}
        </div>
      )}

      {showUnverified && <div className="warn">⚠ Unverified token — you imported this address yourself. GembaSwap does not vouch for it; trade at your own risk.</div>}

      {!isConnected ? <div style={{ marginTop: 14 }}><ConnectButton /></div>
        : wrongChain ? <div style={{ marginTop: 14 }}><ConnectButton /></div>
        : samePair ? <button className="btn" disabled>Select two different tokens</button>
        : insufficient ? <button className="btn" disabled>Insufficient {tIn.symbol}</button>
        : amountIn === 0n ? <button className="btn" disabled>Enter an amount</button>
        : !isWrapUnwrap && (quoteErr || out === 0n) ? <button className="btn" disabled>No liquidity for this pair</button>
        : step ? <button className="btn" disabled>{step === "approve" ? `Approving ${tIn.symbol}… (the swap follows)` : "Swap — confirm in wallet…"}</button>
        : needApprove ? <button className="btn" disabled={isPending || mining} onClick={doApproveAndSwap}>{`Approve ${tIn.symbol} & Swap`}</button>
        : <button className="btn" disabled={isPending || mining} onClick={doSwap}>{isPending ? "Confirm in wallet…" : mining ? "Processing…" : isWrap ? "Wrap" : isUnwrap ? "Unwrap" : "Swap"}</button>}

      {err && <div className="err">{err}</div>}
      {mined && txHash && <div className="ok">✓ Swap confirmed. <a href={`https://testnet.gembascan.io/tx/${txHash}`} target="_blank" rel="noreferrer">View</a></div>}

      {picking && (
        <div className="modal" onClick={() => setPicking(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}><b style={{ color: "var(--heading)" }}>Select token</b><button className="pill" onClick={() => setPicking(null)}>✕</button></div>
            {tokens.map((t) => (
              <div className="tokopt" key={t.address || "native"} onClick={() => { (picking === "in" ? setTIn : setTOut)(t); setPicking(null); }}>
                <span className="dot" style={{ width: 26, height: 26, borderRadius: 99, background: "var(--grad)", display: "inline-block" }} />
                <div><div style={{ color: "var(--heading)", fontWeight: 700 }}>{t.symbol}</div><div style={{ fontSize: 12, color: "var(--text-dim)" }}>{t.name}</div></div>
              </div>
            ))}
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 6 }}>Import by address</div>
              <input className="addr" placeholder="0x…" onKeyDown={(e) => { if (e.key === "Enter") importToken(e.target.value.trim()); }} />
            </div>
            {err && <div className="err">{err}</div>}
          </div>
        </div>
      )}
    </>
  );
}
