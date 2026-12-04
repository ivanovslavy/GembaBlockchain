#!/usr/bin/env node
// Share images: one PNG 1200×630 per page → public/og/<page>.png, plus public/apple-touch-icon.png (180×180).
// Needs Playwright's Chromium (devDependency). Run: npm run og — then commit the PNGs.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUB = path.join(ROOT, 'public')
const logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(PUB, 'gemba-favicon.svg')).toString('base64')
const CARDS = [
  { file: 'home', title: "Bulgaria's first blockchain", grad: 'built for society, not speculation', text: 'Public, permissionless Proof-of-Stake L1 with full EVM. Utility coin GMB. Live testnet with a free faucet.', url: 'gembachain.io' },
  { file: 'terms', title: 'Terms of Service', grad: '', text: 'GMB is a utility token for network gas and the ecosystem services — not a security, not e-money, not an investment.', url: 'gembachain.io/terms' },
  { file: 'privacy', title: 'Privacy Policy', grad: '', text: 'What we collect, why, the legal bases, your GDPR rights — and why on-chain data is public and permanent.', url: 'gembachain.io/privacy' },
]
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const FONTS = '<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500&family=Outfit:wght@600;700;800&display=block" rel="stylesheet">'
const card = (c) => `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#0a0a18;color:#e8e8f5;font-family:'DM Sans',sans-serif;overflow:hidden}
.c{position:absolute;inset:40px;border-radius:28px;background:linear-gradient(160deg,#141428 0%,#0e0e20 100%);border:1px solid rgba(255,255,255,.09);padding:54px 64px;display:flex;flex-direction:column;overflow:hidden}
.glow{position:absolute;right:-160px;top:-200px;width:640px;height:640px;border-radius:50%;background:radial-gradient(circle,rgba(79,70,229,.32),rgba(6,182,212,.10) 45%,transparent 68%)}
.top{display:flex;align-items:center;gap:16px;font-family:Outfit;font-weight:700;font-size:36px;position:relative}
.top img{width:64px;height:64px}.top b{color:#8b7cff;font-weight:700}
h1{font-family:Outfit;font-weight:800;font-size:76px;line-height:1.04;letter-spacing:-1.5px;margin-top:auto;position:relative}
h1 span{display:block;font-size:52px;background:linear-gradient(90deg,#6d63ff,#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent;margin-top:8px}
p{font-size:28px;line-height:1.38;color:#b7b7cc;margin-top:22px;max-width:1000px;position:relative}
.url{margin-top:30px;font-size:24px;color:#8b7cff;font-weight:500;position:relative}
</style></head><body><div class="c"><div class="glow"></div>
<div class="top"><img src="${logo}" alt=""><span>Gemba<b>Blockchain</b></span></div>
<h1>${esc(c.title)}${c.grad ? `<span>${esc(c.grad)}</span>` : ''}</h1><p>${esc(c.text)}</p><div class="url">${esc(c.url)}</div>
</div></body></html>`
const touch = `<!doctype html><html><head><style>*{margin:0}body{width:180px;height:180px;background:#0a0a18;display:grid;place-items:center}img{width:150px;height:150px}</style></head><body><img src="${logo}"></body></html>`

const browser = await chromium.launch()
const tab = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage()
fs.mkdirSync(path.join(PUB, 'og'), { recursive: true })
for (const c of CARDS) {
  await tab.setContent(card(c), { waitUntil: 'networkidle' })
  await tab.evaluate(() => document.fonts.ready)
  await tab.screenshot({ path: path.join(PUB, 'og', `${c.file}.png`), type: 'png' })
}
await tab.setViewportSize({ width: 180, height: 180 })
await tab.setContent(touch, { waitUntil: 'load' })
await tab.screenshot({ path: path.join(PUB, 'apple-touch-icon.png'), type: 'png' })
await browser.close()
console.log(`og: ${CARDS.length} cards in public/og, public/apple-touch-icon.png`)
