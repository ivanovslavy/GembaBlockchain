// The GembaScan share cards, one per page type (kind). Used by generate-og-image.mjs and check-og.mjs.
// Card texts follow the page descriptions in ../proxy/gembascan-seo.lua (nothing new is claimed).
// Every kind here must be used by the Lua filter (og = "<kind>") and vice versa — check-og.mjs enforces it.
import path from 'path'
import { fileURLToPath } from 'url'

export const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'og')
export const OG_W = 1200
export const OG_H = 630
export const MAX_BYTES = 100 * 1024
export const HOST = 'testnet.gembascan.io'

export const CARDS = {
  home: { title: 'Block explorer', sub: 'for the GembaBlockchain testnet', text: 'Blocks, transactions, addresses, tokens and verified contracts. EVM chainId 821207 · currency GMB.', url: '' },
  explorer: { title: 'GembaBlockchain testnet', sub: 'explorer', text: 'Search and inspect blocks, transactions, addresses, tokens and verified smart contracts.', url: '' },
  blocks: { title: 'Blocks', text: 'Latest blocks: height, age, transactions, gas used and the validator that produced each block.', url: '/blocks' },
  block: { badge: 'Block', title: 'Block details', text: 'Transactions, gas used, timestamp and the validator that produced the block.', url: '/block/…' },
  txs: { title: 'Transactions', text: 'Latest transactions: status, method, from/to, value in GMB and fee.', url: '/txs' },
  tx: { badge: 'Transaction', title: 'Transaction details', text: 'Status, block, from/to, value in GMB, fee and token transfers.', url: '/tx/…' },
  'internal-txs': { title: 'Internal transactions', text: 'Contract-to-contract value transfers on the GembaBlockchain testnet.', url: '/internal-txs' },
  address: { badge: 'Address', title: 'Address details', text: 'GMB balance, transactions, token transfers and — for contracts — the code.', url: '/address/…' },
  accounts: { title: 'Top accounts', text: 'Addresses on the GembaBlockchain testnet ranked by GMB balance.', url: '/accounts' },
  tokens: { title: 'Tokens', text: 'ERC-20, ERC-721 and ERC-1155 tokens on the GembaBlockchain testnet, with holders and transfers.', url: '/tokens' },
  token: { badge: 'Token', title: 'Token details', text: 'Holders, transfers and contract details of a token on the GembaBlockchain testnet.', url: '/token/…' },
  'token-transfers': { title: 'Token transfers', text: 'Latest token transfers on the GembaBlockchain testnet.', url: '/token-transfers' },
  'verified-contracts': { title: 'Verified contracts', text: 'Smart contracts with verified source code: read the code, the ABI and call the contracts.', url: '/verified-contracts' },
  'contract-verification': { title: 'Verify a smart contract', text: 'Verify and publish the Solidity or Vyper source code of a contract deployed on the GembaBlockchain testnet.', url: '/contract-verification' },
  'gas-tracker': { title: 'Gas tracker', text: 'Current gas prices on the GembaBlockchain testnet.', url: '/gas-tracker' },
  'api-docs': { title: 'API', text: 'Etherscan-compatible RPC API, REST API v2 and GraphQL for the GembaBlockchain testnet.', url: '/api-docs' },
}
