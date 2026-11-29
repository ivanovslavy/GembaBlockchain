import { defineChain, http, fallback } from "viem";
import { createConfig } from "wagmi";
import { injected, walletConnect } from "wagmi/connectors";

const TESTNET_RPCS = [
  // testnet.gembascan.io/rpc removed 2026-07-18 — it returns 410 Gone (retired with the
  // explorer's /rpc proxy); viem's fallback skipped it anyway. rpc1/2/3 are the live set.
  "https://rpc1.gembascan.io",
  "https://rpc2.gembascan.io",
  "https://rpc3.gembascan.io",
];

export const gembaTestnet = defineChain({
  id: 821207,
  name: "GembaBlockchain Testnet",
  nativeCurrency: { name: "Gemba", symbol: "GMB", decimals: 18 },
  rpcUrls: { default: { http: TESTNET_RPCS } },
  blockExplorers: { default: { name: "GembaScan", url: "https://testnet.gembascan.io" } },
  testnet: true,
});

// Mainnet (gemba-1, chainId 821206) — not live yet; DEX addresses fill in at launch.
// Mainnet RPC = FRESH gmb1/2/3.gembascan.io subdomains (owner 2026-07-17; gmb1→.82,
// gmb2→.83, gmb3→.84) — rpc1/2/3 stay testnet-only, and *.gembachain.io is NOT an RPC
// host (CLAUDE.md §11).
export const MAINNET_RPCS = [
  "https://gmb1.gembascan.io",
  "https://gmb2.gembascan.io",
  "https://gmb3.gembascan.io",
];
export const gembaMainnet = defineChain({
  id: 821206,
  name: "Gemba",
  nativeCurrency: { name: "Gemba", symbol: "GMB", decimals: 18 },
  rpcUrls: { default: { http: MAINNET_RPCS } },
  blockExplorers: { default: { name: "GembaScan", url: "https://gembascan.io" } },
});

// GembaSwap (Uniswap V2) deployments per chain. Mainnet TBD at launch.
export const DEX = {
  // Regenesis 2026-06-27 — redeployed via deterministic CREATE2 (new addresses), verified on GembaScan.
  821207: {
    router: "0x49Da581bf5C09aE24312574D4835d416EE5eEfd5",
    factory: "0x15752A99d2e06d001F5d228AA158EbD687276DB4",
    wgmb: "0x4A74DB9c9cE285960d01B53a626945DDd100e8d8",
    locker: "0xa2bf89D6FDAA3d72310DD82A9da40032abd398c6",
    // Built-in tokens: the faucet's test stablecoins, held at the peg since 29.11.2026 by GembaPeg + the peg keeper on
    // .162 (1 GMB = 1 EURC = 1 EUR, 1 USDT = 1 USDC = 1 USD, EUR/USD live from GembaPay; services/peg-keeper).
    tokens: [
      { address: "0xF61647866ad7be8137230Ad688092D2f3F4A1666", symbol: "USDT", name: "Tether USD (Test)", decimals: 6 },
      { address: "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF", symbol: "USDC", name: "USD Coin (Test)", decimals: 6 },
      { address: "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e", symbol: "EURC", name: "Euro Coin (Test)", decimals: 6 },
    ],
    // Official Uniswap V3 (deployed 28.11.2026, GembaTools scripts/deployed-uniswap-v3-gembatestnet.json). Swaps go
    // straight through SwapRouter02's V3 functions — no platform fee, like GembaSwap's V2 router.
    v3: {
      factory: "0x6B10501aAe5decA1EaC80BA2e0028cEcdeA217B6",
      positionManager: "0x90EfBf15F047b2652715D6D3d3fb17111382C8B7",
      swapRouter02: "0x40BC6E83abA6Cc3548FE68932F4c09016257C32C",
      quoterV2: "0x8af7146e7BE7Fa53faaF70235D409417e5A686A5",
    },
  },
  821206: { router: "", factory: "", wgmb: "", locker: "" },
};

export const SUPPORTED_CHAINS = [gembaTestnet]; // add gembaMainnet at launch
export const DEFAULT_CHAIN_ID = 821207;

const WC_PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || "";
const connectors = [injected({ shimDisconnect: true })];
if (WC_PROJECT_ID) {
  connectors.push(walletConnect({
    projectId: WC_PROJECT_ID,
    metadata: { name: "GembaSwap", description: "Swap on GembaBlockchain", url: "https://swap.gembachain.io", icons: ["https://swap.gembachain.io/favicon.svg"] },
    showQrModal: true,
  }));
}

export const wagmiConfig = createConfig({
  chains: SUPPORTED_CHAINS,
  connectors,
  transports: {
    // T-3 — RPC trust assumption (testnet read path): viem `fallback` tries the RPCs in order and the UI
    // trusts whatever the first healthy endpoint returns. There is NO cross-checking of replies between RPCs —
    // a single malicious/compromised RPC could feed the UI a wrong balance/quote/reserve. Accepted for a
    // valueless testnet read path; do not rely on it for value-critical reads without multi-RPC agreement.
    // `rank: true` makes viem actively measure latency/health and prefer the best-performing RPC.
    [gembaTestnet.id]: fallback(TESTNET_RPCS.map((u) => http(u)), { rank: true }),
  },
});

// ---- ABIs (minimal) ----
export const ROUTER_ABI = [
  { name: "WETH", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "factory", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "getAmountsOut", type: "function", stateMutability: "view", inputs: [{ name: "amountIn", type: "uint256" }, { name: "path", type: "address[]" }], outputs: [{ name: "amounts", type: "uint256[]" }] },
  { name: "swapExactTokensForTokens", type: "function", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { name: "swapExactETHForTokens", type: "function", stateMutability: "payable", inputs: [{ type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { name: "swapExactTokensForETH", type: "function", stateMutability: "nonpayable", inputs: [{ type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { name: "quote", type: "function", stateMutability: "pure", inputs: [{ name: "amountA", type: "uint256" }, { name: "reserveA", type: "uint256" }, { name: "reserveB", type: "uint256" }], outputs: [{ type: "uint256" }] },
  // liquidity (token + native GMB, via the WGMB-backed router)
  { name: "addLiquidityETH", type: "function", stateMutability: "payable", inputs: [{ name: "token", type: "address" }, { name: "amountTokenDesired", type: "uint256" }, { name: "amountTokenMin", type: "uint256" }, { name: "amountETHMin", type: "uint256" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
  { name: "removeLiquidityETH", type: "function", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "liquidity", type: "uint256" }, { name: "amountTokenMin", type: "uint256" }, { name: "amountETHMin", type: "uint256" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256" }, { type: "uint256" }] },
  { name: "removeLiquidityETHSupportingFeeOnTransferTokens", type: "function", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "liquidity", type: "uint256" }, { name: "amountTokenMin", type: "uint256" }, { name: "amountETHMin", type: "uint256" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256" }] },
];

// GembaSwap pair (LP token is an ERC-20; reuse ERC20_ABI for balanceOf/approve/allowance).
export const PAIR_ABI = [
  { name: "getReserves", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint112" }, { type: "uint112" }, { type: "uint32" }] },
  { name: "token0", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "token1", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { name: "totalSupply", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
];

// LiquidityLocker — lock/extend/withdraw LP (or any ERC-20) tokens.
export const LOCKER_ABI = [
  { name: "lock", type: "function", stateMutability: "nonpayable", inputs: [{ name: "token", type: "address" }, { name: "amount", type: "uint256" }, { name: "unlockTime", type: "uint64" }], outputs: [{ type: "uint256" }] },
  { name: "withdraw", type: "function", stateMutability: "nonpayable", inputs: [{ name: "lockId", type: "uint256" }], outputs: [] },
  { name: "extend", type: "function", stateMutability: "nonpayable", inputs: [{ name: "lockId", type: "uint256" }, { name: "newUnlockTime", type: "uint64" }], outputs: [] },
  { name: "getLock", type: "function", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "tuple", components: [{ name: "owner", type: "address" }, { name: "token", type: "address" }, { name: "amount", type: "uint256" }, { name: "unlockTime", type: "uint64" }, { name: "withdrawn", type: "bool" }] }] },
  { name: "userLockIds", type: "function", stateMutability: "view", inputs: [{ name: "user", type: "address" }], outputs: [{ type: "uint256[]" }] },
];
export const FACTORY_ABI = [
  { name: "getPair", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "address" }] },
];
export const ERC20_ABI = [
  { name: "name", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { name: "symbol", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { name: "decimals", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "allowance", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "approve", type: "function", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
];

export const WGMB_ABI = [
  { name: "deposit", type: "function", stateMutability: "payable", inputs: [], outputs: [] },
  { name: "withdraw", type: "function", stateMutability: "nonpayable", inputs: [{ type: "uint256" }], outputs: [] },
];

export const NATIVE = { address: "native", symbol: "GMB", name: "Gemba", decimals: 18, isNative: true };

// ---- Uniswap V3 ----
export const V3_FEES = [100, 500, 3000, 10000];
export const V3_FACTORY_ABI = [
  { name: "getPool", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }], outputs: [{ type: "address" }] },
];
export const V3_POOL_ABI = [
  { name: "slot0", type: "function", stateMutability: "view", inputs: [], outputs: [{ name: "sqrtPriceX96", type: "uint160" }, { name: "tick", type: "int24" }, { type: "uint16" }, { type: "uint16" }, { type: "uint16" }, { type: "uint8" }, { type: "bool" }] },
  { name: "liquidity", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint128" }] },
];
// QuoterV2 is nonpayable on-chain but only ever eth_call-ed — declared view so it can be read like a view.
export const QUOTER_V2_ABI = [
  { name: "quoteExactInputSingle", type: "function", stateMutability: "view",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" }, { name: "amountIn", type: "uint256" }, { name: "fee", type: "uint24" }, { name: "sqrtPriceLimitX96", type: "uint160" }] }],
    outputs: [{ name: "amountOut", type: "uint256" }, { type: "uint160" }, { type: "uint32" }, { type: "uint256" }] },
];
export const SWAP_ROUTER02_ABI = [
  { name: "exactInputSingle", type: "function", stateMutability: "payable",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" }, { name: "fee", type: "uint24" }, { name: "recipient", type: "address" }, { name: "amountIn", type: "uint256" }, { name: "amountOutMinimum", type: "uint256" }, { name: "sqrtPriceLimitX96", type: "uint160" }] }],
    outputs: [{ type: "uint256" }] },
  { name: "unwrapWETH9", type: "function", stateMutability: "payable", inputs: [{ name: "amountMinimum", type: "uint256" }, { name: "recipient", type: "address" }], outputs: [] },
  { name: "multicall", type: "function", stateMutability: "payable", inputs: [{ name: "deadline", type: "uint256" }, { name: "data", type: "bytes[]" }], outputs: [{ type: "bytes[]" }] },
];
/** SwapRouter02's "the router itself" recipient (Constants.ADDRESS_THIS) — used before unwrapWETH9. */
export const ROUTER02_SELF = "0x0000000000000000000000000000000000000002";
export const NPM_ABI = [
  { name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "tokenOfOwnerByIndex", type: "function", stateMutability: "view", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256" }] },
  { name: "positions", type: "function", stateMutability: "view", inputs: [{ type: "uint256" }],
    outputs: [{ name: "nonce", type: "uint96" }, { name: "operator", type: "address" }, { name: "token0", type: "address" }, { name: "token1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickLower", type: "int24" }, { name: "tickUpper", type: "int24" }, { name: "liquidity", type: "uint128" }, { type: "uint256" }, { type: "uint256" }, { name: "tokensOwed0", type: "uint128" }, { name: "tokensOwed1", type: "uint128" }] },
  { name: "createAndInitializePoolIfNecessary", type: "function", stateMutability: "payable", inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint160" }], outputs: [{ type: "address" }] },
  { name: "mint", type: "function", stateMutability: "payable",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "token0", type: "address" }, { name: "token1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickLower", type: "int24" }, { name: "tickUpper", type: "int24" }, { name: "amount0Desired", type: "uint256" }, { name: "amount1Desired", type: "uint256" }, { name: "amount0Min", type: "uint256" }, { name: "amount1Min", type: "uint256" }, { name: "recipient", type: "address" }, { name: "deadline", type: "uint256" }] }],
    outputs: [{ type: "uint256" }, { type: "uint128" }, { type: "uint256" }, { type: "uint256" }] },
  { name: "decreaseLiquidity", type: "function", stateMutability: "payable",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "tokenId", type: "uint256" }, { name: "liquidity", type: "uint128" }, { name: "amount0Min", type: "uint256" }, { name: "amount1Min", type: "uint256" }, { name: "deadline", type: "uint256" }] }],
    outputs: [{ type: "uint256" }, { type: "uint256" }] },
  { name: "collect", type: "function", stateMutability: "payable",
    inputs: [{ name: "params", type: "tuple", components: [{ name: "tokenId", type: "uint256" }, { name: "recipient", type: "address" }, { name: "amount0Max", type: "uint128" }, { name: "amount1Max", type: "uint128" }] }],
    outputs: [{ type: "uint256" }, { type: "uint256" }] },
  { name: "burn", type: "function", stateMutability: "payable", inputs: [{ type: "uint256" }], outputs: [] },
  { name: "refundETH", type: "function", stateMutability: "payable", inputs: [], outputs: [] },
  { name: "unwrapWETH9", type: "function", stateMutability: "payable", inputs: [{ type: "uint256" }, { type: "address" }], outputs: [] },
  { name: "sweepToken", type: "function", stateMutability: "payable", inputs: [{ type: "address" }, { type: "uint256" }, { type: "address" }], outputs: [] },
  { name: "multicall", type: "function", stateMutability: "payable", inputs: [{ type: "bytes[]" }], outputs: [{ type: "bytes[]" }] },
];
// Tax / launch-guard probes of GembaTools tokens (Tax, Advanced, Rocket): a token answering any of these takes (or can
// take) a cut on transfers → it may only go to Uniswap V2. A V3 pool rejects a taxed transfer and every sell would fail.
const VIEW_U = (name, type = "uint256") => ({ name, type: "function", stateMutability: "view", inputs: [], outputs: [{ type }] });
export const TAX_PROBE_ABI = [VIEW_U("taxFee"), VIEW_U("sellTax", "uint16"), VIEW_U("currentSellTaxBps"), VIEW_U("tradingOpenedAt")];
