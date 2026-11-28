import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { encodeFunctionData, encodeDeployData, decodeFunctionResult, parseAbi, parseEther, formatEther } from "viem";
import { installTestWallet } from "./test-wallet.js";

// GembaSwap e2e (29.11.2026) through the real UI on a GembaBlockchain fork:
//  · the wallet starts on SEPOLIA (the 28.11 incident): the header offers "Switch to GembaBlockchain", and "Wrap" makes
//    the wallet switch first — the deposit lands on GembaBlockchain, never on Sepolia;
//  · MAX in Swap = the whole GMB balance minus the 0.01 GMB fee reserve;
//  · ONE click "Approve X & Swap" → approve + swap; "Approve X & Add liquidity" → approve + add; "Approve LP & Remove
//    liquidity" → approve + remove; MAX in Liquidity = what the balances allow at the pool's ratio.
const require = createRequire(import.meta.url);
const ERC20 = require("/home/slavy/Documents/Solidity_Projects/GembaTools/artifacts/contracts/GembaERC20.sol/GembaERC20.json");
const FORK = "http://127.0.0.1:8556";
const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";   // anvil PUBLIC dev account #0
const WGMB = "0x4A74DB9c9cE285960d01B53a626945DDd100e8d8";
const ROUTER = "0x49Da581bf5C09aE24312574D4835d416EE5eEfd5";
const FACTORY = "0x15752A99d2e06d001F5d228AA158EbD687276DB4";
const ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function getPair(address,address) view returns (address)",
  "function addLiquidityETH(address,uint256,uint256,uint256,address,uint256) payable returns (uint256,uint256,uint256)",
]);
let id = 0;
const rpc = async (method, params = []) => {
  const j = await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }).then((r) => r.json());
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
const call = async (to, functionName, args) => decodeFunctionResult({ abi: ABI, functionName, data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ABI, functionName, args }) }, "latest"]) });
const send = async (tx) => {
  const h = await rpc("eth_sendTransaction", [{ from: ACCOUNT, gas: "0x7A1200", ...tx }]);
  for (let i = 0; i < 30; i++) { const r = await rpc("eth_getTransactionReceipt", [h]); if (r) { expect(r.status).toBe("0x1"); return r; } await new Promise((s) => setTimeout(s, 500)); }
  throw new Error("no receipt");
};
const gmb = async () => BigInt(await rpc("eth_getBalance", [ACCOUNT, "latest"]));

test("GembaSwap: wrong-network guard, MAX, one-click approve + swap / add / remove", async ({ page }) => {
  await rpc("anvil_setBalance", [ACCOUNT, "0x3635C9ADC5DEA00000"]);   // 1000 GMB
  // a fresh token with a V2 pair: 10 GMB + 100 000 TKN
  const dep = await send({ data: encodeDeployData({ abi: ERC20.abi, bytecode: ERC20.bytecode, args: ["E2E Swap", "ESW", 18, 1_000_000n, ACCOUNT] }) });
  const token = dep.contractAddress;
  await send({ to: token, data: encodeFunctionData({ abi: ABI, functionName: "approve", args: [ROUTER, parseEther("100000")] }) });
  await send({ to: ROUTER, value: "0x8AC7230489E80000", data: encodeFunctionData({ abi: ABI, functionName: "addLiquidityETH", args: [token, parseEther("100000"), 0n, 0n, ACCOUNT, 9_999_999_999n] }) });
  const pair = await call(FACTORY, "getPair", [token, WGMB]);

  // the wallet starts on SEPOLIA (no node there in this harness: anything sent on it would fail loudly)
  await page.addInitScript(installTestWallet, { rpcUrls: { 821207: FORK }, account: ACCOUNT, chainId: 11155111, knownChains: [11155111, 821207] });
  await page.route(/^https?:\/\//, async (route) => {
    const u = route.request().url();
    if (u.startsWith("http://127.0.0.1")) return route.continue();
    if (/^https:\/\/rpc[123]\.gembascan\.io/.test(u)) {
      const r = await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: route.request().postData() });
      return route.fulfill({ status: 200, contentType: "application/json", body: await r.text() });
    }
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("banner").getByRole("button", { name: "Connect Wallet" }).click();
  await expect(page.getByRole("button", { name: "Switch to GembaBlockchain" }).first()).toBeVisible();   // the wallet's chain, not the app's

  // ── Wrap 1 GMB while the wallet is on Sepolia → it is switched first, the deposit lands on GembaBlockchain ──
  const w0 = await call(WGMB, "balanceOf", [ACCOUNT]);
  await page.locator(".tokrow input.amt").first().fill("1");
  await page.getByRole("button", { name: "Wrap", exact: true }).click();
  await expect(page.locator(".ok")).toContainText("confirmed", { timeout: 60_000 });
  expect(await call(WGMB, "balanceOf", [ACCOUNT]) - w0).toBe(parseEther("1"));
  expect(await page.evaluate(() => window.__walletLog)).toContain("wallet_switchEthereumChain");

  // ── MAX (GMB) = balance − 0.01 GMB ──
  await page.getByTestId("swap-max").click();
  const shown = parseEther(await page.locator(".tokrow input.amt").first().inputValue());
  const bal = await gmb();
  expect(shown).toBeLessThanOrEqual(bal - parseEther("0.01"));
  expect(shown).toBeGreaterThan(bal - parseEther("0.011"));

  // ── ESW → GMB: "Approve ESW & Swap" is ONE click ──
  await page.locator(".tokrow .tokbtn").nth(0).click();
  await page.locator(".modal input.addr").fill(token); await page.locator(".modal input.addr").press("Enter");
  await page.locator(".tokrow .tokbtn").nth(1).click();
  await page.locator(".modal .tokopt").filter({ has: page.locator("div > div", { hasText: /^GMB$/ }) }).first().click();
  await page.getByTestId("swap-max").click();                                                       // MAX (token) = the whole balance
  expect(parseEther(await page.locator(".tokrow input.amt").first().inputValue())).toBe(await call(token, "balanceOf", [ACCOUNT]));
  await page.locator(".tokrow input.amt").first().fill("1000");
  const t0 = await call(token, "balanceOf", [ACCOUNT]), g0 = await gmb();
  await page.getByRole("button", { name: "Approve ESW & Swap" }).click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 90_000 });
  expect(t0 - await call(token, "balanceOf", [ACCOUNT])).toBe(parseEther("1000"));
  expect(await gmb()).toBeGreaterThan(g0);

  // ── Liquidity: MAX at the pool's ratio, then "Approve ESW & Add liquidity" in ONE click ──
  await page.getByRole("button", { name: "Liquidity", exact: true }).click();
  await page.locator("input.input.mono").fill(token);
  await expect(page.getByTestId("venue-v3")).toHaveClass(/on/, { timeout: 30_000 });          // V3 is the default …
  await page.getByTestId("venue-v2").click();                                                   // … V2 chosen here
  await expect(page.getByTestId("liq-max-token")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".meta").first()).toContainText("ESW / GMB", { timeout: 30_000 });
  await page.getByTestId("liq-max-token").click();
  const maxTok = parseEther(await page.locator(".tokrow input.amt").first().inputValue());
  expect(maxTok).toBe(await call(token, "balanceOf", [ACCOUNT]));                                // the token is the limit here
  await page.locator(".tokrow input.amt").first().fill("5000");
  const lp0 = await call(pair, "balanceOf", [ACCOUNT]);
  await page.getByRole("button", { name: "Approve ESW & Add liquidity" }).click();
  await expect(page.locator(".ok")).toContainText("Confirmed", { timeout: 90_000 });
  const lp1 = await call(pair, "balanceOf", [ACCOUNT]);
  expect(lp1).toBeGreaterThan(lp0);

  // ── Remove: max LP, "Approve LP & Remove liquidity" in ONE click ──
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.locator(".tokrow .pill", { hasText: "max" }).click();
  await page.getByRole("button", { name: "Approve LP & Remove liquidity" }).click();
  await expect(page.locator(".ok")).toContainText("Confirmed", { timeout: 90_000 });
  expect(await call(pair, "balanceOf", [ACCOUNT])).toBe(0n);
  console.log(`token ${token} · pair ${pair} · LP ${formatEther(lp1)} added then removed`);
});

// ───────────────────────── Uniswap V3 (29.11.2026) ─────────────────────────
const TAX = require("/home/slavy/Documents/Solidity_Projects/GembaTools/artifacts/contracts/GembaERC20Tax.sol/GembaERC20Tax.json");
const FOT = require("/home/slavy/Documents/Solidity_Projects/GembaTools/artifacts/contracts/test/FeeOnTransferERC20.sol/FeeOnTransferERC20.json");
const NPM = "0x90EfBf15F047b2652715D6D3d3fb17111382C8B7";
const ROUTER02 = "0x40BC6E83abA6Cc3548FE68932F4c09016257C32C";
const V3 = parseAbi(["function balanceOf(address) view returns (uint256)", "function mint(address,uint256)"]);
async function openSite(page) {
  await page.addInitScript(installTestWallet, { rpcUrls: { 821207: FORK }, account: ACCOUNT, chainId: 821207, knownChains: [11155111, 821207] });
  await page.route(/^https?:\/\//, async (route) => {
    const u = route.request().url();
    if (u.startsWith("http://127.0.0.1")) return route.continue();
    if (/^https:\/\/rpc[123]\.gembascan\.io/.test(u)) {
      const r = await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: route.request().postData() });
      return route.fulfill({ status: 200, contentType: "application/json", body: await r.text() });
    }
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("banner").getByRole("button", { name: "Connect Wallet" }).click();
}
const okTx = async (page) => (await page.locator(".ok a").last().getAttribute("href")).split("/tx/")[1];

test("GembaSwap V3: V3 by choice (new pool, then at the pool's price, GMB refunded) → swap takes the better V3 → remove + burn; taxed tokens cannot use V3", async ({ page }) => {
  await rpc("anvil_setBalance", [ACCOUNT, "0x3635C9ADC5DEA00000"]);
  const dep = await send({ data: encodeDeployData({ abi: ERC20.abi, bytecode: ERC20.bytecode, args: ["E2E V3", "EV3", 18, 1_000_000n, ACCOUNT] }) });
  const token = dep.contractAddress;
  // a shallow V2 pair (2 GMB + 20 000) so the deeper V3 pool must win the swap
  await send({ to: token, data: encodeFunctionData({ abi: ABI, functionName: "approve", args: [ROUTER, parseEther("20000")] }) });
  await send({ to: ROUTER, value: "0x1BC16D674EC80000", data: encodeFunctionData({ abi: ABI, functionName: "addLiquidityETH", args: [token, parseEther("20000"), 0n, 0n, ACCOUNT, 9_999_999_999n] }) });
  await openSite(page);

  // ── Liquidity: V3 is the default; a NEW pool at 50 GMB : 500 000 EV3 ──
  await page.getByRole("button", { name: "Liquidity", exact: true }).click();
  await page.locator("input.input.mono").fill(token);
  await expect(page.getByTestId("venue-v3")).toHaveClass(/on/, { timeout: 30_000 });
  await expect(page.getByTestId("v3-pool-state")).toContainText("will be created", { timeout: 30_000 });
  const nft0 = await call(NPM, "balanceOf", [ACCOUNT]);
  await page.locator(".tokrow input.amt").nth(0).fill("500000");
  await page.locator(".tokrow input.amt").nth(1).fill("50");
  await page.getByRole("button", { name: "Approve EV3 & Add liquidity (V3)" }).click();
  await expect(page.getByTestId("v3-done")).toContainText("Pool created · position minted ✓", { timeout: 90_000 });
  expect(await call(NPM, "balanceOf", [ACCOUNT])).toBe(nft0 + 1n);
  expect(BigInt(await rpc("eth_getBalance", [NPM, "latest"]))).toBe(0n);                     // nothing left behind

  // ── again, now at the pool's price: GMB is computed, the rest refunded in the same tx ──
  await expect(page.getByTestId("v3-pool-state")).toContainText("EV3 / GMB", { timeout: 30_000 });
  await page.locator(".tokrow input.amt").nth(0).fill("10000");
  await expect(page.locator(".tokrow input.amt").nth(1)).toHaveValue(/^1(\.0+\d*)?$|^1$/);       // 10 000 EV3 ↔ ~1 GMB
  await page.getByRole("button", { name: /^(Approve EV3 & )?Add liquidity \(V3\)$/ }).click();
  await expect(page.getByTestId("v3-done")).toContainText("Position minted ✓", { timeout: 90_000 });
  expect(await call(NPM, "balanceOf", [ACCOUNT])).toBe(nft0 + 2n);
  expect(BigInt(await rpc("eth_getBalance", [NPM, "latest"]))).toBe(0n);

  // ── Swap GMB → EV3: the deeper V3 pool gives more, so it is the route, through SwapRouter02 ──
  await page.getByRole("button", { name: "Swap", exact: true }).click();
  await page.locator(".tokrow .tokbtn").nth(1).click();
  await page.locator(".modal input.addr").fill(token); await page.locator(".modal input.addr").press("Enter");
  await page.locator(".tokrow input.amt").first().fill("1");
  await expect(page.getByTestId("swap-route")).toContainText("Uniswap V3 · 0.3% pool", { timeout: 30_000 });
  const e0 = await call(token, "balanceOf", [ACCOUNT]);
  await page.getByRole("button", { name: "Swap", exact: true }).last().click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 90_000 });
  let tx = await rpc("eth_getTransactionByHash", [await okTx(page)]);
  expect(tx.to.toLowerCase()).toBe(ROUTER02.toLowerCase());
  expect(await call(token, "balanceOf", [ACCOUNT])).toBeGreaterThan(e0);

  // ── and back EV3 → GMB through V3 (approve to SwapRouter02 + swap in one click, GMB unwrapped) ──
  await page.locator(".flip button").click();
  await page.locator(".tokrow input.amt").first().fill("5000");
  await expect(page.getByTestId("swap-route")).toContainText("Uniswap V3", { timeout: 30_000 });
  const g0 = await gmb();
  await page.getByRole("button", { name: "Approve EV3 & Swap" }).click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 90_000 });
  tx = await rpc("eth_getTransactionByHash", [await okTx(page)]);
  expect(tx.to.toLowerCase()).toBe(ROUTER02.toLowerCase());
  expect(await gmb()).toBeGreaterThan(g0);

  // ── Remove: 100 % of a V3 position + burn the NFT, GMB and EV3 back to the wallet ──
  await page.getByRole("button", { name: "Liquidity", exact: true }).click();
  await page.locator("input.input.mono").fill(token);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  const pos = page.locator("[data-testid^=v3-pos-]");
  await expect(pos).toHaveCount(2, { timeout: 30_000 });
  const g1 = await gmb(), t1 = await call(token, "balanceOf", [ACCOUNT]);
  await pos.first().getByRole("button", { name: /^Remove 100%/ }).click();
  await expect(page.getByTestId("v3-done")).toContainText("Position removed and its NFT burned ✓", { timeout: 90_000 });
  expect(await call(NPM, "balanceOf", [ACCOUNT])).toBe(nft0 + 1n);
  expect(await gmb()).toBeGreaterThan(g1);
  expect(await call(token, "balanceOf", [ACCOUNT])).toBeGreaterThan(t1);
  await expect(pos).toHaveCount(1, { timeout: 30_000 });

  // ── a GembaTools TAX token: V3 cannot be chosen ──
  const taxTok = (await send({ data: encodeDeployData({ abi: TAX.abi, bytecode: TAX.bytecode, args: ["E2E Tax", "ETX", 18, 1_000_000n, ACCOUNT, ACCOUNT, 300n] }) })).contractAddress;
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.locator("input.input.mono").fill(taxTok);
  await expect(page.getByTestId("v3-blocked")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("venue-v3")).toBeDisabled();
  await expect(page.getByTestId("venue-v2")).toHaveClass(/on/);

  // ── a foreign fee-on-transfer token the probes do not know: the simulation stops it, nothing is sent ──
  const fot = (await send({ data: encodeDeployData({ abi: FOT.abi, bytecode: FOT.bytecode, args: [500n] }) })).contractAddress;
  await send({ to: fot, data: encodeFunctionData({ abi: V3, functionName: "mint", args: [ACCOUNT, parseEther("100000")] }) });
  await page.locator("input.input.mono").fill(fot);
  await expect(page.getByTestId("venue-v3")).toHaveClass(/on/, { timeout: 30_000 });
  await page.locator(".tokrow input.amt").nth(0).fill("1000");
  await page.locator(".tokrow input.amt").nth(1).fill("1");
  const nftBefore = await call(NPM, "balanceOf", [ACCOUNT]);
  const sends = async () => (await page.evaluate(() => window.__walletLog)).filter((m) => m === "eth_sendTransaction").length;
  await page.getByRole("button", { name: "Approve FEE & Add liquidity (V3)" }).click();
  await expect(page.getByTestId("v3-err")).toContainText("would fail on-chain, so nothing was sent", { timeout: 90_000 });
  const afterApprove = await sends();
  expect(await call(NPM, "balanceOf", [ACCOUNT])).toBe(nftBefore);
  // a second try (already approved) sends NOTHING at all
  await page.getByRole("button", { name: "Add liquidity (V3)" }).click();
  await expect(page.getByTestId("v3-err")).toContainText("would fail on-chain", { timeout: 60_000 });
  expect(await sends()).toBe(afterApprove);
});
