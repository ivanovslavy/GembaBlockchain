#!/usr/bin/env node
// Share cards: one PNG 1200×630 per page in pages.mjs → public/og/<name>.png, plus public/apple-touch-icon.png (180×180).
// Runs in `npm run build` (before vite build); check-og.mjs then gates the build. Needs Playwright's Chromium + sharp.
// Light by design (chat apps show a large preview only for small images): flat background, the site's fonts
// inlined as data: URLs (no network), then a palette PNG via sharp — the cards come out ~20–60 KB.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { SITE, PAGES, OG_W, OG_H } from './pages.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUB = path.join(ROOT, 'public')
const HOST = new URL(SITE).host
const logo = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(PUB, 'gemba-favicon.svg')).toString('base64')
const font = (pkg, file) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(ROOT, 'node_modules', '@fontsource', pkg, 'files', file)).toString('base64')
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const meta = (html, prop) => { const m = html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`)); return m ? unesc(m[1]) : '' }

// The card text: pages.mjs `card`, else the page's own og:title (without the brand) + og:description.
function cardOf(p) {
  if (p.card) return p.card
  const html = fs.readFileSync(path.join(ROOT, p.html), 'utf8')
  const title = meta(html, 'og:title').replace(/\s+[—|-]\s+GembaBlockchain$/, '')
  const text = meta(html, 'og:description') || meta(html, 'description')
  if (!title || !text) throw new Error(`${p.html}: no og:title/og:description to build the card from`)
  return { title, text }
}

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
h1{font-family:Outfit;font-weight:800;line-height:1.04;letter-spacing:-1.5px;margin-top:auto;flex-shrink:0}
h1 span{display:block;font-size:52px;color:#6d8bff;margin-top:8px}
p{font-size:28px;line-height:1.38;color:#b7b7cc;margin-top:22px;max-width:1000px;flex-shrink:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.url{margin-top:30px;font-size:24px;color:#8b7cff;font-weight:500;flex-shrink:0}`
const card = (c, url) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="c">
<div class="top"><img src="${logo}" alt=""><span>Gemba<b>Blockchain</b></span></div>
<h1 style="font-size:${c.title.length > 34 ? 60 : 76}px">${esc(c.title)}${c.grad ? `<span>${esc(c.grad)}</span>` : ''}</h1>
<p>${esc(c.text)}</p><div class="url">${esc(url)}</div>
</div></body></html>`
const touch = `<!doctype html><html><head><style>*{margin:0}body{width:180px;height:180px;background:#0a0a18;display:grid;place-items:center}img{width:150px;height:150px}</style></head><body><img src="${logo}"></body></html>`
const palette = (buf) => sharp(buf).png({ palette: true, colours: 128, compressionLevel: 9, effort: 10 }).toBuffer()

const browser = await chromium.launch()
try {
  const tab = await (await browser.newContext({ viewport: { width: OG_W, height: OG_H }, deviceScaleFactor: 1 })).newPage()
  for (const p of PAGES) {
    await tab.setContent(card(cardOf(p), HOST + p.loc.replace(/\/$/, '')), { waitUntil: 'load' })
    await tab.evaluate(() => document.fonts.ready)
    const overflow = await tab.evaluate(() => [...document.querySelectorAll('.c > *')].some((e) => e.getBoundingClientRect().bottom > 630 - 40 - 20))
    if (overflow) throw new Error(`og card for ${p.loc}: text does not fit the card — shorten the card text in pages.mjs`)
    const out = path.join(PUB, p.og)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, await palette(await tab.screenshot({ type: 'png' })))
    console.log(`og: public/${p.og} ${fs.statSync(out).size} B`)
  }
  await tab.setViewportSize({ width: 180, height: 180 })
  await tab.setContent(touch, { waitUntil: 'load' })
  fs.writeFileSync(path.join(PUB, 'apple-touch-icon.png'), await palette(await tab.screenshot({ type: 'png' })))
} finally {
  await browser.close()
}
