// Injected EIP-1193 test wallet for the browser e2e suite.
//
// It is NOT a real wallet: it forwards every JSON-RPC call to the local anvil node, which holds
// the well-known, PUBLIC anvil dev accounts unlocked (account #0 =
// 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266). No private key exists anywhere in this harness —
// anvil signs eth_sendTransaction for its own unlocked dev account.
//
// Also announced via EIP-6963 so wagmi's multi-injected discovery sees it like MetaMask.
// `installTestWallet` is serialised into the page by Playwright's addInitScript.
export function installTestWallet({ rpcUrls, account, chainId, knownChains }) {
  let currentChain = chainId;
  let connected = false;
  const listeners = {};
  const emit = (ev, data) => (listeners[ev] || []).forEach(fn => { try { fn(data); } catch { /* listener error */ } });
  const hex = (n) => "0x" + Number(n).toString(16);
  let id = 0;
  const forward = async (method, params) => {
    const rpcUrl = rpcUrls[String(currentChain)];
    const res = await fetch(rpcUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params || [] }),
    });
    const j = await res.json();
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
    return j.result;
  };
  const log = (window.__walletLog = []);
  const provider = {
    isMetaMask: true,
    isGembaTestWallet: true,
    async request({ method, params }) {
      log.push(method);
      switch (method) {
        case "eth_requestAccounts": connected = true; emit("connect", { chainId: hex(currentChain) }); return [account];
        case "eth_accounts": return connected ? [account] : [];
        case "eth_chainId": return hex(currentChain);
        case "net_version": return String(currentChain);
        case "wallet_requestPermissions": connected = true; return [{ parentCapability: "eth_accounts" }];
        case "wallet_getPermissions": return connected ? [{ parentCapability: "eth_accounts" }] : [];
        case "wallet_revokePermissions": connected = false; return null;
        case "wallet_switchEthereumChain": {
          const next = parseInt(params[0].chainId, 16);
          if (!knownChains.includes(next)) { const e = new Error("Unrecognized chain"); e.code = 4902; throw e; }
          currentChain = next; emit("chainChanged", hex(next)); return null;
        }
        case "wallet_addEthereumChain": return null;
        case "wallet_watchAsset": return true;
        case "eth_sendTransaction": {
          if (!rpcUrls[String(currentChain)]) { const e = new Error("test wallet only sends on a forked chain"); e.code = 4901; throw e; }
          const tx = { ...params[0], from: account };
          return forward("eth_sendTransaction", [tx]);
        }
        default:
          // Reads go to the fork only while on the fork chain; other chains have no node here.
          if (!rpcUrls[String(currentChain)]) { const e = new Error(`no RPC for chain ${currentChain} in the e2e harness`); e.code = -32603; throw e; }
          return forward(method, params);
      }
    },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return provider; },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); return provider; },
  };
  window.ethereum = provider;
  // Test hook: become another unlocked anvil dev account (e.g. the 2nd owner of a PersonalWallet).
  window.__setTestAccount = (a) => { account = a; emit("accountsChanged", [a]); };
  const info = { uuid: "6f0c2a7e-0e2e-4c1e-9a4b-gemba-e2e".slice(0, 36), name: "Gemba Test Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "io.gembatools.testwallet" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}
