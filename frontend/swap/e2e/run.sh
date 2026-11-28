#!/usr/bin/env bash
# GembaSwap (swap.gembachain.io) browser e2e on an anvil fork of GembaBlockchain testnet (29.11.2026).
# The site's hard-coded RPCs (rpc1/2/3.gembascan.io) are routed to the fork by Playwright; the injected test wallet
# (e2e/test-wallet.js, a copy of GembaTools-app's) signs with anvil's PUBLIC dev account — no real key anywhere.
#   bash e2e/run.sh            (builds dist first)
set -euo pipefail
cd "$(dirname "$0")/.."
UP=https://rpc2.gembascan.io
B=$(( $(curl -s -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' $UP | python3 -c 'import sys,json;print(int(json.load(sys.stdin)["result"],16))') - 5 ))
anvil --fork-url $UP --fork-block-number $B --port 8556 --chain-id 821207 --silent & A=$!
npx vite build >/dev/null 2>&1
node node_modules/vite/bin/vite.js preview --port 4180 --strictPort >/dev/null & P=$!   # node itself (not npx): the trap's kill reaches it
trap 'kill $A $P 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:4180 && curl -s -o /dev/null -X POST http://127.0.0.1:8556 && break; sleep 1; done
npx playwright test -c e2e/playwright.config.js "$@"
