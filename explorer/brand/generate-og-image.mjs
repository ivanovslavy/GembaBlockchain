#!/usr/bin/env node
// GembaScan share image (PNG 1200×630) → explorer/brand/og-gembascan.png.
// Deploy: copy to /var/www/gembascan-brand/ on the explorer box; NEXT_PUBLIC_OG_IMAGE_URL points at it
// (see ../docker-compose.public-testnet.yml). Run: npm install && npm run og — then commit the PNG.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(HERE, '..', '..', 'frontend', 'landing', 'public', 'gemba-favicon.svg')).toString('base64')
const FONTS = '<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500&family=Outfit:wght@600;700;800&display=block" rel="stylesheet">'
const html = `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#0a0a18;color:#e8e8f5;font-family:'DM Sans',sans-serif;overflow:hidden}
.c{position:absolute;inset:40px;border-radius:28px;background:linear-gradient(160deg,#141428 0%,#0e0e20 100%);border:1px solid rgba(255,255,255,.09);padding:54px 64px;display:flex;flex-direction:column;overflow:hidden}
.glow{position:absolute;right:-160px;top:-200px;width:640px;height:640px;border-radius:50%;background:radial-gradient(circle,rgba(79,70,229,.32),rgba(6,182,212,.10) 45%,transparent 68%)}
.top{display:flex;align-items:center;gap:16px;font-family:Outfit;font-weight:700;font-size:36px;position:relative}
.top img{width:64px;height:64px}.top b{color:#8b7cff}
h1{font-family:Outfit;font-weight:800;font-size:80px;line-height:1.04;letter-spacing:-1.5px;margin-top:auto;position:relative}
h1 span{display:block;font-size:50px;background:linear-gradient(90deg,#6d63ff,#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent;margin-top:8px}
p{font-size:28px;line-height:1.38;color:#b7b7cc;margin-top:22px;max-width:1000px;position:relative}
.url{margin-top:30px;font-size:24px;color:#8b7cff;font-weight:500;position:relative}
</style></head><body><div class="c"><div class="glow"></div>
<div class="top"><img src="${logo}" alt=""><span>Gemba<b>Scan</b></span></div>
<h1>Block explorer<span>for the GembaBlockchain testnet</span></h1>
<p>Blocks, transactions, addresses, tokens and verified contracts. EVM chainId 821207 · currency GMB.</p>
<div class="url">testnet.gembascan.io</div>
</div></body></html>`

const browser = await chromium.launch()
const tab = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage()
await tab.setContent(html, { waitUntil: 'networkidle' })
await tab.evaluate(() => document.fonts.ready)
await tab.screenshot({ path: path.join(HERE, 'og-gembascan.png'), type: 'png' })
await browser.close()
console.log('og: explorer/brand/og-gembascan.png')
