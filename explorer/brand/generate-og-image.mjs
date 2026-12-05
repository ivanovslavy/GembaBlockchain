#!/usr/bin/env node
// GembaScan share cards: one light PNG 1200×630 PER PAGE TYPE → explorer/brand/og/<kind>.png
// (Blockscout pages are generated on the fly, so the cards are per type, not per block/tx/address —
// the block number / hash / address itself goes into og:title + og:description in ../proxy/gembascan-seo.lua).
// Also writes og-gembascan.png (= the home card): Blockscout's own NEXT_PUBLIC_OG_IMAGE_URL fallback.
//
// Run: `npm run og` (= this generator, then check-og.mjs which fails loudly). Commit the PNGs.
// Deploy: copy og/*.png to /var/www/gembascan-brand/og/ and og-gembascan.png to /var/www/gembascan-brand/
// on the explorer box (served at /brand/...), and the Lua filter to /etc/apache2/gembascan/gembascan-seo.lua —
// see ../README.md "Share cards".
//
// Light by design (WhatsApp & co. show the large preview only for small images): flat colours,
// the GembaBlockchain fonts inlined as data: URLs (no network), then a palette PNG via sharp.
// A new page type = add it here AND map it in gembascan-seo.lua (og = "<kind>"); check-og.mjs enforces both.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { CARDS, OUT, OG_W, OG_H, HOST } from './og-cards.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(HERE, '..', '..', 'frontend', 'landing', 'public', 'gemba-favicon.svg')).toString('base64')
const font = (pkg, file) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(HERE, 'node_modules', '@fontsource', pkg, 'files', file)).toString('base64')
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const css = `
@font-face{font-family:Outfit;font-weight:700;src:url(${font('outfit', 'outfit-latin-700-normal.woff2')}) format('woff2')}
@font-face{font-family:Outfit;font-weight:800;src:url(${font('outfit', 'outfit-latin-800-normal.woff2')}) format('woff2')}
@font-face{font-family:'DM Sans';font-weight:400;src:url(${font('dm-sans', 'dm-sans-latin-400-normal.woff2')}) format('woff2')}
@font-face{font-family:'DM Sans';font-weight:500;src:url(${font('dm-sans', 'dm-sans-latin-500-normal.woff2')}) format('woff2')}
*{margin:0;box-sizing:border-box}
body{width:${OG_W}px;height:${OG_H}px;background:#0a0a18;color:#e8e8f5;font-family:'DM Sans',sans-serif;overflow:hidden}
.c{position:absolute;inset:40px;border-radius:28px;background:#121226;border:1px solid #24243c;padding:54px 64px;display:flex;flex-direction:column;overflow:hidden}
.top{display:flex;align-items:center;gap:16px;font-family:Outfit;font-weight:700;font-size:36px}
.top img{width:64px;height:64px}.top b{color:#8b7cff;font-weight:700}
.badge{margin-left:auto;font-family:'DM Sans';font-weight:500;font-size:22px;color:#0a0a18;background:#8b7cff;padding:8px 20px;border-radius:999px}
h1{font-family:Outfit;font-weight:800;line-height:1.04;letter-spacing:-1.5px;margin-top:auto;flex-shrink:0}
h1 span{display:block;font-size:50px;color:#6d8bff;margin-top:8px}
p{font-size:28px;line-height:1.38;color:#b7b7cc;margin-top:22px;max-width:1000px;flex-shrink:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.url{margin-top:30px;font-size:24px;color:#8b7cff;font-weight:500;flex-shrink:0}`
const card = (c) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="c">
<div class="top"><img src="${logo}" alt=""><span>Gemba<b>Scan</b></span>${c.badge ? `<span class="badge">${esc(c.badge)}</span>` : ''}</div>
<h1 style="font-size:${c.title.length > 22 ? 68 : 80}px">${esc(c.title)}${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</h1>
<p>${esc(c.text)}</p><div class="url">${esc(HOST + c.url)}</div>
</div></body></html>`

fs.mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
try {
  const tab = await (await browser.newContext({ viewport: { width: OG_W, height: OG_H }, deviceScaleFactor: 1 })).newPage()
  for (const [kind, c] of Object.entries(CARDS)) {
    await tab.setContent(card(c), { waitUntil: 'load' })
    await tab.evaluate(() => document.fonts.ready)
    const overflow = await tab.evaluate(() => [...document.querySelectorAll('.c > *')].some((e) => e.getBoundingClientRect().bottom > 630 - 40 - 20)
      || [...document.querySelectorAll('p')].some((p) => p.scrollHeight > p.clientHeight + 1))
    if (overflow) throw new Error(`og card "${kind}": text does not fit the card — shorten it in og-cards.mjs`)
    const png = await sharp(await tab.screenshot({ type: 'png' })).png({ palette: true, colours: 128, compressionLevel: 9, effort: 10 }).toBuffer()
    fs.writeFileSync(path.join(OUT, `${kind}.png`), png)
    if (kind === 'home') fs.writeFileSync(path.join(HERE, 'og-gembascan.png'), png)
    console.log(`og: explorer/brand/og/${kind}.png ${png.length} B`)
  }
} finally {
  await browser.close()
}
