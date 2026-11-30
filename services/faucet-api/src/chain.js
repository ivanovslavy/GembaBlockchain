// The relayer: the only account GembaFaucetV2 accepts claims from. Its key is generated on the
// server and lives only in the service .env; it holds just enough GMB for gas. Sends are
// serialized (one nonce stream) and pre-flighted with staticCall so a doomed claim costs nothing.
import { ethers } from "ethers";

export const FAUCET_ABI = [
  "function claim(bytes32 user, address to, address[] list)",
  "function availableAt(bytes32 user, address to, address asset) view returns (uint256)",
  "function remainingToday(address asset) view returns (uint256)",
  "function assets(address) view returns (bool supported, uint128 amount, uint128 dailyCap, uint64 windowStart, uint128 windowDispensed)",
  "function relayers(address) view returns (bool)",
  "function paused() view returns (bool)",
];

export function createChain(cfg) {
  let idx = 0;
  // cacheTimeout -1: ethers otherwise replays identical reads for 250 ms — a second claim right
  // after the first then got the OLD nonce ("nonce has already been used"; caught by the E2E test).
  const providers = cfg.rpcUrls.map((u) => new ethers.JsonRpcProvider(u, Number(cfg.chainId), { staticNetwork: true, cacheTimeout: -1 }));
  let nextNonce = null; // local nonce stream (sends are serialized); re-read from the chain after any failure
  const provider = () => providers[idx % providers.length];
  const rotate = () => { idx++; };
  const keyWallet = new ethers.Wallet(cfg.relayerPk);
  let queue = Promise.resolve();

  async function withRpc(fn) {
    let last;
    for (let i = 0; i < providers.length; i++) {
      try { return await fn(provider()); } catch (e) { last = e; if (!isTransport(e)) throw e; rotate(); }
    }
    throw last;
  }

  /** Per asset: { symbol, address, amount, supported, availableAt (s, 0 = now), capLeft }. */
  async function status(user, to) {
    return withRpc(async (p) => {
      const f = new ethers.Contract(cfg.faucet, FAUCET_ABI, p);
      const now = (await p.getBlock("latest")).timestamp; // chain time, as the contract sees it
      return Promise.all(cfg.assets.map(async (a) => {
        const [info, at, left] = await Promise.all([
          f.assets(a.address),
          user && to ? f.availableAt(user, to, a.address) : 0n,
          f.remainingToday(a.address),
        ]);
        const ready = info.supported && Number(at) <= now && left >= info.amount;
        return {
          symbol: a.symbol, address: a.address,
          amount: ethers.formatUnits(info.amount, a.decimals),
          supported: info.supported, availableAt: Number(at), capReached: left < info.amount, ready,
        };
      }));
    });
  }

  /** Claim `addresses` for `user` → tx hash (after 1 confirmation). Serialized. */
  function claim(user, to, addresses) {
    const run = async () => {
      // pre-flight may fail over to another RPC; the send itself is never retried (no double tx)
      const { p, est } = await withRpc(async (p) => {
        const f = new ethers.Contract(cfg.faucet, FAUCET_ABI, keyWallet.connect(p));
        await f.claim.staticCall(user, to, addresses);
        return { p, est: await f.claim.estimateGas(user, to, addresses) };
      });
      const f = new ethers.Contract(cfg.faucet, FAUCET_ABI, keyWallet.connect(p));
      try {
        if (nextNonce === null) nextNonce = await p.getTransactionCount(keyWallet.address, "pending");
        const tx = await f.claim(user, to, addresses, { gasLimit: (est * 3n) / 2n + 50_000n, nonce: nextNonce });
        nextNonce++;
        const rc = await tx.wait(1, 60_000);
        if (!rc || rc.status !== 1) throw new Error("claim tx failed");
        return tx.hash;
      } catch (e) {
        nextNonce = null;
        throw e;
      }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  async function health() {
    return withRpc(async (p) => {
      const f = new ethers.Contract(cfg.faucet, FAUCET_ABI, p);
      const [gas, reserve, isRelayer, paused] = await Promise.all([
        p.getBalance(keyWallet.address), p.getBalance(cfg.faucet), f.relayers(keyWallet.address), f.paused(),
      ]);
      return { relayer: keyWallet.address, relayerGas: ethers.formatEther(gas), faucetGmb: ethers.formatEther(reserve), isRelayer, paused };
    });
  }

  return { status, claim, health, relayer: keyWallet.address };
}

function isTransport(e) {
  const c = e?.code;
  return c === "NETWORK_ERROR" || c === "SERVER_ERROR" || c === "TIMEOUT" || /\b(503|502|429|ECONN|ETIMEDOUT)\b/.test(e?.message || "");
}

/** Human reason from a GembaFaucetV2 revert. */
export function revertReason(e) {
  const iface = new ethers.Interface([
    "error NotRelayer()", "error UserCooldown(address asset, uint256 availableAt)",
    "error WalletCooldown(address asset, uint256 availableAt)", "error DailyCapReached(address asset)",
    "error FaucetEmpty()", "error AssetNotSupported(address asset)", "error EnforcedPause()",
  ]);
  const data = e?.data || e?.info?.error?.data || e?.error?.data;
  try { return iface.parseError(data)?.name || null; } catch { return null; }
}
