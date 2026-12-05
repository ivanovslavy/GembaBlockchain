#!/usr/bin/env node
// Gate for the GembaScan share cards — exits 1 (loudly) if:
//  - a kind in og-cards.mjs has no PNG, or a PNG is not exactly 1200×630 PNG or is >= 100 KB;
//  - the Lua filter (../proxy/gembascan-seo.lua) maps a page to a kind without a card, or a card is unused;
//  - the Lua filter's og:image is not an absolute https://testnet.gembascan.io/brand/og/<kind>.png?v=N.
// Runs in `npm run og` after the generator; run `npm run check-og` before every deploy.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import sharp from 'sharp'
import { CARDS, OUT, OG_W, OG_H, MAX_BYTES } from './og-cards.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const errors = []
for (const kind of Object.keys(CARDS)) {
  const f = path.join(OUT, `${kind}.png`)
  if (!fs.existsSync(f)) { errors.push(`og/${kind}.png missing — run npm run og`); continue }
  const m = await sharp(f).metadata()
  const size = fs.statSync(f).size
  if (m.format !== 'png' || m.width !== OG_W || m.height !== OG_H) errors.push(`og/${kind}.png is ${m.format} ${m.width}x${m.height}, must be png ${OG_W}x${OG_H}`)
  if (size >= MAX_BYTES) errors.push(`og/${kind}.png is ${size} B, must be under ${MAX_BYTES}`)
  else console.log(`ok og/${kind}.png ${m.width}x${m.height} ${size} B`)
}
const lua = fs.readFileSync(path.join(HERE, '..', 'proxy', 'gembascan-seo.lua'), 'utf8')
const used = new Set([...lua.matchAll(/og\s*=\s*"([a-z-]+)"/g)].map((x) => x[1]))
if (!used.size) errors.push('gembascan-seo.lua maps no page to a card (og = "<kind>")')
for (const k of used) if (!CARDS[k]) errors.push(`gembascan-seo.lua uses og = "${k}" but og-cards.mjs has no such card`)
for (const k of Object.keys(CARDS)) if (!used.has(k)) errors.push(`card "${k}" is not used by gembascan-seo.lua`)
const base = lua.match(/local OG_BASE = BASE \.\. "([^"]+)"/)?.[1]
const ver = lua.match(/local OG_VER = "([^"]+)"/)?.[1]
if (base !== '/brand/og/' || !/^\?v=\d+$/.test(ver || '')) errors.push(`gembascan-seo.lua: OG_BASE must be BASE .. "/brand/og/" and OG_VER "?v=N" (got ${base}, ${ver})`)
if (!/local BASE = "https:\/\/testnet\.gembascan\.io"/.test(lua)) errors.push('gembascan-seo.lua: BASE must be https://testnet.gembascan.io (absolute og:image)')
if (errors.length) {
  console.error('\nOG CHECK FAILED:\n - ' + errors.join('\n - ') + '\n')
  process.exit(1)
}
console.log(`og check: ${Object.keys(CARDS).length} cards ok, all used by gembascan-seo.lua`)
