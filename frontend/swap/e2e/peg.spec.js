import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodeFunctionData, decodeFunctionResult, parseAbi, parseUnits, formatUnits } from "viem";
import { installTestWallet } from "./test-wallet.js";

// Pegged stablecoins (29.11.2026) through the real UI on a GembaBlockchain fork. The fork first gets the REAL testnet
// setup (services/peg-keeper/scripts/setup-testnet.js, founder impersonated): GembaPeg at GembaPay's live EUR/USD + the
// six full-range V3 pools. Then:
//  · USDT / USDC / EURC are built-in tokens (in the picker without importing, no "unverified" warning);
//  · GMB → USDC quotes 1 GMB ≈ EUR/USD USDC (the peg) through the 0.05 % pool and the swap lands;
//  · USDT → USDC goes through the 0.01 % pool at ≈ 1:1 (one-click approve + swap); USDC → EURC at ≈ 1 / (EUR/USD).
const FORK = "http://127.0.0.1:8556";
const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";   // anvil PUBLIC dev account #0
const KEEPER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";    // anvil PUBLIC dev account #1
const FOUNDER = "0x5578c75F22dE0bf1caA4BdD46BA28406C696a5dC";
const USDT = "0xF61647866ad7be8137230Ad688092D2f3F4A1666", USDC = "0xc9af98AD8ae78086620821F9Ceb05842Dd7950CF", EURC = "0x7Ff43282d7939418a3f0A308E2d48Dd93536044e";
const ABI = parseAbi(["function balanceOf(address) view returns (uint256)", "function mint(address,uint256)", "function eurUsdE8() view returns (uint256)"]);
let id = 0;
const rpc = async (method, params = []) => {
  const j = await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }).then((r) => r.json());
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};
const call = async (to, functionName, args = []) => decodeFunctionResult({ abi: ABI, functionName, data: await rpc("eth_call", [{ to, data: encodeFunctionData({ abi: ABI, functionName, args }) }, "latest"]) });
let rate, record;

test.beforeAll(async () => {
  test.setTimeout(600_000);
  record = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "peg-e2e-")), "peg.json");
  execFileSync("node", [path.resolve("../../services/peg-keeper/scripts/setup-testnet.js")], {
    env: { ...process.env, IMPERSONATE: "1", ALLOW_FORK: "1", RPC_URLS: FORK, KEEPER_ADDRESS: KEEPER, RECORD: record },
    stdio: "inherit", timeout: 580_000,
  });
  rate = Number(await call(JSON.parse(fs.readFileSync(record, "utf8")).peg, "eurUsdE8")) / 1e8;
  await rpc("anvil_setBalance", [ACCOUNT, "0x3635C9ADC5DEA00000"]);   // 1000 GMB
  await rpc("anvil_impersonateAccount", [FOUNDER]);
  await rpc("eth_sendTransaction", [{ from: FOUNDER, to: USDT, gas: "0x30D40", data: encodeFunctionData({ abi: ABI, functionName: "mint", args: [ACCOUNT, parseUnits("1000", 6)] }) }]);
});

async function open(page) {
  await page.addInitScript(installTestWallet, { rpcUrls: { 821207: FORK }, account: ACCOUNT, chainId: 821207, knownChains: [821207] });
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
const pick = async (page, slot, symbol) => {
  await page.locator(".tokrow .tokbtn").nth(slot).click();
  const opt = page.locator(".modal .tokopt").filter({ has: page.locator("div > div", { hasText: new RegExp(`^${symbol}$`) }) });
  await expect(opt).toHaveCount(1);                       // built in — no import by address needed
  await opt.click();
};
const outValue = async (page) => Number(await page.locator(".tokrow input.amt").nth(1).inputValue());
const near = (got, want, tol) => expect(Math.abs(got - want) / want, `${got} vs ${want}`).toBeLessThan(tol);

test("pegged stablecoins: built-in tokens, GMB = €1 at GembaPay's EUR/USD, USDT ≈ USDC, USDC → EURC", async ({ page }) => {
  await open(page);

  // ── GMB → USDC: 1 GMB = 1 EUR = rate USDC, 0.05 % pool ──
  await pick(page, 1, "USDC");
  await page.locator(".tokrow input.amt").first().fill("10");
  await expect(page.getByTestId("swap-route")).toContainText("Uniswap V3 · 0.05% pool", { timeout: 30_000 });
  near(await outValue(page), 10 * rate * 0.9995, 0.002);
  await expect(page.getByText(/Unverified token/)).toHaveCount(0);
  const c0 = await call(USDC, "balanceOf", [ACCOUNT]);
  await page.getByRole("button", { name: "Swap", exact: true }).last().click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 90_000 });
  near(Number(formatUnits((await call(USDC, "balanceOf", [ACCOUNT])) - c0, 6)), 10 * rate * 0.9995, 0.002);

  // ── USDT → USDC: ≈ 1:1 through the 0.01 % pool, approve + swap in one click ──
  await page.reload(); await page.getByRole("banner").getByRole("button", { name: "Connect Wallet" }).click();
  await pick(page, 0, "USDT");
  await pick(page, 1, "USDC");
  await page.locator(".tokrow input.amt").first().fill("100");
  await expect(page.getByTestId("swap-route")).toContainText("Uniswap V3 · 0.01% pool", { timeout: 30_000 });
  near(await outValue(page), 99.99, 0.001);
  const c1 = await call(USDC, "balanceOf", [ACCOUNT]);
  await page.getByRole("button", { name: /^(Approve USDT & )?Swap$/ }).last().click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 120_000 });
  near(Number(formatUnits((await call(USDC, "balanceOf", [ACCOUNT])) - c1, 6)), 99.99, 0.001);

  // ── USDC → EURC: 1 EURC = rate USDC ──
  await page.reload(); await page.getByRole("banner").getByRole("button", { name: "Connect Wallet" }).click();
  await pick(page, 0, "USDC");
  await pick(page, 1, "EURC");
  await page.locator(".tokrow input.amt").first().fill("50");
  await expect(page.getByTestId("swap-route")).toContainText("Uniswap V3 · 0.05% pool", { timeout: 30_000 });
  near(await outValue(page), (50 / rate) * 0.9995, 0.002);
  const e0 = await call(EURC, "balanceOf", [ACCOUNT]);
  await page.getByRole("button", { name: /^(Approve USDC & )?Swap$/ }).last().click();
  await expect(page.locator(".ok")).toContainText("Swap confirmed", { timeout: 120_000 });
  near(Number(formatUnits((await call(EURC, "balanceOf", [ACCOUNT])) - e0, 6)), (50 / rate) * 0.9995, 0.002);
});
