// Chain-safe writes (28.11.2026). A transaction must go to GembaBlockchain, never to whatever network the wallet happens
// to be on. Live: MetaMask keeps a network PER SITE; the site showed GembaBlockchain (wagmi's useChainId() falls back to
// the config's only chain when the wallet is on an unsupported one), MetaMask's connection for this site was on Sepolia,
// and "wrap GMB" requests were signed and sent on Sepolia (SepoliaETH to the WGMB address — empty there). Every write now:
//   1. asks the wallet itself which chain it is on (connector.getChainId(), not the app's state);
//   2. if it differs, asks the wallet to switch to GembaBlockchain (MetaMask shows its prompt);
//   3. sends with `chainId` pinned, so wagmi refuses the request if the wallet is still elsewhere.
// If the switch is refused or fails nothing is sent and the form shows the readable message below.
import { useConfig, useWriteContract as useWagmiWriteContract } from "wagmi";
import { getAccount, getPublicClient, switchChain } from "wagmi/actions";
import { DEFAULT_CHAIN_ID } from "../config/chains.js";

const NAMES = { 821207: "GembaBlockchain Testnet", 821206: "Gemba", 1: "Ethereum", 11155111: "Sepolia", 56: "BNB Chain", 137: "Polygon" };
export const wrongNetworkMessage = (target, current) =>
  `Your wallet is on ${NAMES[current] || `chain ${current}`}, but this site is on ${NAMES[target] || `chain ${target}`}. ` +
  `Switch the network in your wallet for this site and try again — nothing was sent.`;

export async function ensureWalletChain(config, target) {
  const { connector } = getAccount(config);
  if (!connector) return;
  const current = await connector.getChainId();
  if (current === target) return;
  try { await switchChain(config, { chainId: target }); } catch { /* refused — checked again below */ }
  const now = await connector.getChainId();
  if (now !== target) {
    const e = new Error(wrongNetworkMessage(target, now));
    e.shortMessage = e.message; e.code = "WRONG_NETWORK";
    throw e;
  }
}

/** Drop-in for wagmi's useWriteContract: same return shape, every write pinned to GembaBlockchain. */
export function useWriteContract(params) {
  const w = useWagmiWriteContract(params);
  const config = useConfig();
  // req.pad (Uniswap V3 calls): the transaction is SIMULATED first — if it would revert nothing is sent and the error
  // says so (code SIM_REVERT) — and the gas limit is max(estimate × 2, 800 000): GembaBlockchain's estimates under-count
  // V3's cold storage writes (first swaps / decreaseLiquidity ran out of gas at the plain estimate, 28.11.2026).
  const writeContractAsync = async ({ pad, ...req }, opts) => {
    const chainId = req.chainId ?? DEFAULT_CHAIN_ID;
    await ensureWalletChain(config, chainId);
    let gas = req.gas;
    if (pad) {
      try {
        const est = await getPublicClient(config, { chainId }).estimateContractGas({ ...req, account: getAccount(config).address });
        gas = est * 2n > 800_000n ? est * 2n : 800_000n;
      } catch (e) {
        const x = new Error(e?.shortMessage || e?.message || "simulation failed");
        x.shortMessage = x.message; x.code = "SIM_REVERT"; x.cause = e;
        throw x;
      }
    }
    const r = { ...req, chainId, ...(gas ? { gas } : {}) };
    return opts ? w.writeContractAsync(r, opts) : w.writeContractAsync(r);
  };
  return { ...w, writeContractAsync };
}
