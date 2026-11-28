// One click = approve + the action (29.11.2026, as on gembatools.io). A plain ERC-20 cannot approve and spend in ONE
// transaction, so the click sends the approve, waits until it is mined AND until the RPC shows the new allowance (the
// public RPCs behind viem's fallback may lag each other), then the caller sends the swap / add / remove right away.
import { readContract, waitForTransactionReceipt } from "wagmi/actions";
import { ERC20_ABI, wagmiConfig, DEFAULT_CHAIN_ID } from "../config/chains.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function approveAndWait(writeContractAsync, { token, owner, spender, amount }) {
  // T-1: approve exactly the amount this action needs (not maxUint256)
  const hash = await writeContractAsync({ address: token, abi: ERC20_ABI, functionName: "approve", args: [spender, amount] });
  const rc = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: DEFAULT_CHAIN_ID });
  if (rc.status !== "success") { const e = new Error("The approval was mined but reverted — nothing was approved."); e.shortMessage = e.message; throw e; }
  for (let i = 0; i < 20; i++) {
    const a = await readContract(wagmiConfig, { address: token, abi: ERC20_ABI, functionName: "allowance", args: [owner, spender], chainId: DEFAULT_CHAIN_ID }).catch(() => 0n);
    if (a >= amount) return hash;
    await sleep(1500);
  }
  return hash;   // mined: the action may still go through on a node that has it
}

/** GMB kept back by MAX for the network fee (GembaBlockchain bills at least half the gas limit). */
export const GAS_RESERVE = 10n ** 16n;   // 0.01 GMB
