// Shared constants, ABIs and math for the peg keeper and the testnet setup script.
// 🔴 TESTNET ONLY (gemba-testnet-1, EVM 821207) — see README.md.
import { ethers } from "ethers";

export const CHAIN_ID = 821207n;
export const RPC_URLS = (process.env.RPC_URLS || "https://rpc1.gembascan.io,https://rpc2.gembascan.io,https://rpc3.gembascan.io").split(",");

export const A = {
  FOUNDER: "0x5578c75F22dE0bf1caA4BdD46BA28406C696a5dC",
  WGMB: "0x4A74DB9c9cE285960d01B53a626945DDd100e8d8",
  USDT: "0xF61647866ad7be8137230Ad688092D2f3F4A1666",
  USDC: "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF",
  EURC: "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e",
  V3_FACTORY: "0x6B10501aAe5decA1EaC80BA2e0028cEcdeA217B6",
  NPM: "0x90EfBf15F047b2652715D6D3d3fb17111382C8B7",
  ROUTER02: "0x40BC6E83abA6Cc3548FE68932F4c09016257C32C",
};

// asset → { token used in the pool, decimals, currency }
export const ASSETS = {
  GMB: { token: A.WGMB, dec: 18, cur: "EUR" },
  EURC: { token: A.EURC, dec: 6, cur: "EUR" },
  USDC: { token: A.USDC, dec: 6, cur: "USD" },
  USDT: { token: A.USDT, dec: 6, cur: "USD" },
};

// The six pools — every pair of {GMB, EURC, USDC, USDT}, full range.
export const POOLS = [
  { a: "GMB", b: "EURC", fee: 500 },
  { a: "GMB", b: "USDC", fee: 500 },
  { a: "GMB", b: "USDT", fee: 500 },
  { a: "USDT", b: "USDC", fee: 100 },
  { a: "EURC", b: "USDC", fee: 500 },
  { a: "EURC", b: "USDT", fee: 500 },
];
export const SPACING = { 100: 1, 500: 10, 3000: 60, 10000: 200 };
export const fullRange = (fee) => {
  const s = SPACING[fee];
  return { tickLower: Math.ceil(-887272 / s) * s, tickUpper: Math.floor(887272 / s) * s };
};

export const ABI = {
  erc20: [
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address,address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function decimals() view returns (uint8)",
    "function transfer(address,uint256) returns (bool)",
  ],
  stable: [
    "function owner() view returns (address)",
    "function isMinter(address) view returns (bool)",
    "function setMinter(address,bool)",
    "function mint(address,uint256)",
  ],
  wgmb: ["function deposit() payable", "function withdraw(uint256)"],
  factory: ["function getPool(address,address,uint24) view returns (address)"],
  pool: [
    "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
    "function token0() view returns (address)",
    "function liquidity() view returns (uint128)",
  ],
  npm: [
    "function multicall(bytes[]) payable returns (bytes[])",
    "function createAndInitializePoolIfNecessary(address,address,uint24,uint160) payable returns (address)",
    "function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)",
    "function refundETH() payable",
    "event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  ],
  router: [
    "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)",
  ],
  chainlink: ["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"],
};

/** EUR value of ONE raw unit of an asset, given USD per EUR. */
export const eurPerRaw = (asset, eurUsd) => {
  const { dec, cur } = ASSETS[asset];
  return (cur === "USD" ? 1 / eurUsd : 1) / 10 ** dec;
};

/** Pool orientation + the target sqrtPriceX96 (token1 per token0) for the given EUR/USD. */
export function poolTarget(p, eurUsd) {
  const ta = ASSETS[p.a].token, tb = ASSETS[p.b].token;
  const aIs0 = BigInt(ta) < BigInt(tb);
  const [s0, s1] = aIs0 ? [p.a, p.b] : [p.b, p.a];
  const price = eurPerRaw(s0, eurUsd) / eurPerRaw(s1, eurUsd);
  return { s0, s1, token0: ASSETS[s0].token, token1: ASSETS[s1].token, sqrtX96: sqrtPriceX96(price) };
}

export function sqrtPriceX96(price) {
  // float sqrt is good to ~1e-16 relative — far below any threshold used here
  const r = Math.sqrt(price);
  const e = Math.floor(Math.log2(r));
  const mant = BigInt(Math.round(r / 2 ** (e - 52))); // 53-bit mantissa
  const shift = 96 + e - 52;
  return shift >= 0 ? mant << BigInt(shift) : mant >> BigInt(-shift);
}

/** price(cur)/price(target) − 1, from two sqrtPriceX96 values. */
export function deviation(curX96, targetX96) {
  const ratio = Number((curX96 * 10n ** 15n) / targetX96) / 1e15;
  return ratio * ratio - 1;
}

/** USD per EUR from GembaPay's live rates (base USD → rates.EUR is EUR per USD). */
export async function gembaPayEurUsd(url = process.env.GEMBAPAY_RATES_URL || "https://api.gembapay.com/api/customer/rates") {
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`GembaPay rates HTTP ${r.status}`);
  const j = await r.json();
  const eur = Number(j?.rates?.EUR);
  if (j?.base !== "USD" || !(eur > 0.4 && eur < 2)) throw new Error(`GembaPay rates: unexpected payload (base ${j?.base}, EUR ${j?.rates?.EUR})`);
  return { eurUsd: 1 / eur, at: Number(j.timestamp) || Date.now() };
}

/** Chainlink EUR/USD on Ethereum — only a cross-check guard. null if unreachable. */
export async function chainlinkEurUsd() {
  const feed = "0xb49f677943BC038e9857d61E7d053CaA2C1734C1";
  for (const url of (process.env.ETH_RPC_URLS || "https://ethereum-rpc.publicnode.com,https://eth.llamarpc.com,https://cloudflare-eth.com").split(",")) {
    try {
      const p = new ethers.JsonRpcProvider(url, 1, { staticNetwork: true });
      const [, ans, , updatedAt] = await new ethers.Contract(feed, ABI.chainlink, p).latestRoundData();
      if (Date.now() / 1000 - Number(updatedAt) > 2 * 86400) continue;
      return Number(ans) / 1e8;
    } catch { /* next */ }
  }
  return null;
}

/**
 * Paced JSON-RPC provider. Every service on .162 shares ONE source IP towards rpc1/2/3, and each node's nginx
 * allows 25 req/s per IP (burst 50, then 503). A cycle used to fire ~50 calls within one second at rpc1, on top of
 * the other services' ~18 req/s → ~7 % of cycles died on 503 (29.11.2026). So: at most one call per
 * RPC_MIN_GAP_MS (default 100 ms ≈ 10 req/s), and one retry after 1 s on HTTP 503/429.
 */
const GAP_MS = Number(process.env.RPC_MIN_GAP_MS || 100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throttled = (e) => /\b(503|429)\b/.test(`${e?.info?.responseStatus ?? ""} ${e?.shortMessage ?? ""} ${e?.message ?? ""}`);
class PacedProvider extends ethers.JsonRpcProvider {
  #next = 0;
  async _send(payload) {
    for (let attempt = 0; ; attempt++) {
      const now = Date.now(), at = Math.max(now, this.#next);
      this.#next = at + GAP_MS;
      if (at > now) await sleep(at - now);
      try { return await super._send(payload); } catch (e) {
        if (attempt === 0 && throttled(e)) { await sleep(1000); continue; }
        throw e;
      }
    }
  }
}

let rr = 0; // round-robin: each cycle starts at the next node, so rpc1/2/3 share the load
/** First RPC that answers with the right chain, starting from the next node on every call. */
export async function connect() {
  const start = rr++ % RPC_URLS.length;
  for (const url of [...RPC_URLS.slice(start), ...RPC_URLS.slice(0, start)]) {
    try {
      const p = new PacedProvider(url, undefined, { staticNetwork: false });
      const { chainId } = await p.getNetwork();
      if (chainId !== CHAIN_ID && !process.env.ALLOW_FORK) throw new Error(`chain ${chainId}`);
      await p.getBlockNumber();
      return p;
    } catch (e) { console.warn(`rpc ${url}: ${e.shortMessage || e.message}`); }
  }
  throw new Error("no GembaBlockchain RPC reachable");
}

/** Gemba V3 gas rule: estimates are too low — max(estimate × 2, floor). */
export async function padded(fn, args, overrides = {}, floor = 800_000n) {
  const est = await fn.estimateGas(...args, overrides);
  const g = est * 2n;
  return { ...overrides, gasLimit: g > floor ? g : floor };
}
