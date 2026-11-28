import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { DEFAULT_CHAIN_ID } from "../config/chains.js";

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export default function ConnectButton() {
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  // the WALLET's chain (undefined when it is on a chain this site does not support) — useChainId() would fall back to
  // GembaBlockchain and hide this button while MetaMask is on Sepolia (28.11.2026)
  const chainId = walletChainId;

  if (!isConnected) {
    const injected = connectors.find((c) => c.id === "injected") || connectors[0];
    return <button className="tokbtn" disabled={isPending} onClick={() => connect({ connector: injected })}>{isPending ? "…" : "Connect Wallet"}</button>;
  }
  if (chainId !== DEFAULT_CHAIN_ID) {
    return <button className="tokbtn" onClick={() => switchChain({ chainId: DEFAULT_CHAIN_ID })}>Switch to GembaBlockchain</button>;
  }
  return <button className="tokbtn" onClick={() => disconnect()} title="Disconnect"><span className="dot" style={{ width: 8, height: 8, borderRadius: 99, background: "var(--ok)", display: "inline-block" }} /> {short(address)}</button>;
}
