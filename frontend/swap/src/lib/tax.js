// Taxed (fee-on-transfer) token detection for the V2/V3 choice (29.11.2026). A token answering any GembaTools tax /
// launch-guard getter (GembaERC20Tax.taxFee, GembaERC20Advanced.sellTax / tradingOpenedAt, GembaRocketToken
// .currentSellTaxBps) is treated as taxed: it may only use Uniswap V2. Tokens from elsewhere are caught by the
// "Fee-on-transfer (tax) token" checkbox and, last line, by the simulation before any V3 transaction (a V3 pool reverts a
// taxed transfer, so the simulation fails and nothing is sent).
import { useReadContracts } from "wagmi";
import { TAX_PROBE_ABI, DEFAULT_CHAIN_ID } from "../config/chains.js";

export function useIsTaxToken(token) {
  const enabled = !!token;
  const q = useReadContracts({
    contracts: enabled ? TAX_PROBE_ABI.map((f) => ({ address: token, abi: TAX_PROBE_ABI, functionName: f.name, chainId: DEFAULT_CHAIN_ID })) : [],
    allowFailure: true,
    query: { enabled, retry: false, staleTime: 30_000 },
  });
  if (!enabled) return { isTax: false, loading: false };
  if (!q.data) return { isTax: false, loading: q.isLoading };
  return { isTax: q.data.some((r) => r?.status === "success"), loading: false };
}
