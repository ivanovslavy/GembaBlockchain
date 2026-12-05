#!/usr/bin/env node
// Build gate for share cards (last step of `npm run build`), run on dist/:
//  - every built page (dist/**/index.html) is in pages.mjs (= the sitemap), and every page in pages.mjs is built;
//  - each page has its OWN og:image (no sharing), a PNG/JPEG that exists in dist, exactly 1200×630, < 100 KB;
//  - og:image:width/height/type match the file, og:title/og:description/og:image:alt exist,
//    twitter:card = summary_large_image and twitter:image = og:image;
//  - stamps og:image/twitter:image with ?v=<content hash>, so chat apps refetch a changed card.
// Any problem → exit 1 with the list (the build fails loudly; nothing half-checked gets deployed).
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { SITE, PAGES, OG_MAX_BYTES, OG_W, OG_H } from './pages.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const errors = []
const fail = (m) => errors.push(m)

function imageInfo(buf) {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i < buf.length - 9;) {
      if (buf[i] !== 0xff) { i++; continue }
      const m = buf[i + 1]
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
      i += 2 + buf.readUInt16BE(i + 2)
    }
  }
  return null
}
const metaRe = (prop) => new RegExp(`(<meta (?:property|name)="${prop.replace(/[:]/g, '\\$&')}" content=")([^"]*)(")`)
const get = (html, prop) => (html.match(metaRe(prop)) || [])[2]

const built = []
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name === 'index.html') built.push(p) } }
walk(DIST)
const fileOf = (loc) => path.join(DIST, loc, 'index.html')
for (const b of built) if (!PAGES.some((p) => fileOf(p.loc) === b)) fail(`${path.relative(ROOT, b)}: built page is not in scripts/pages.mjs (no sitemap entry, no own share card)`)

const seen = new Map()
for (const p of PAGES) {
  const file = fileOf(p.loc)
  if (!fs.existsSync(file)) { fail(`${p.loc}: not built (${path.relative(ROOT, file)} missing)`); continue }
  let html = fs.readFileSync(file, 'utf8')
  const img = get(html, 'og:image')
  if (!img) { fail(`${p.loc}: no og:image`); continue }
  const url = img.replace(/\?.*$/, '')
  if (url !== `${SITE}/${p.og}`) fail(`${p.loc}: og:image is ${url}, expected its own card ${SITE}/${p.og}`)
  if (seen.has(url)) fail(`${p.loc}: shares its og:image with ${seen.get(url)}`)
  seen.set(url, p.loc)
  const imgFile = path.join(DIST, new URL(url).pathname)
  if (!fs.existsSync(imgFile)) { fail(`${p.loc}: card file missing: ${path.relative(ROOT, imgFile)}`); continue }
  const buf = fs.readFileSync(imgFile)
  const info = imageInfo(buf)
  if (!info) { fail(`${p.loc}: ${url} is not PNG/JPEG`); continue }
  if (info.w !== OG_W || info.h !== OG_H) fail(`${p.loc}: ${url} is ${info.w}×${info.h}, must be ${OG_W}×${OG_H}`)
  if (buf.length >= OG_MAX_BYTES) fail(`${p.loc}: ${url} is ${buf.length} B, must be < ${OG_MAX_BYTES}`)
  if (get(html, 'og:image:width') !== String(info.w) || get(html, 'og:image:height') !== String(info.h)) fail(`${p.loc}: og:image:width/height do not match the file`)
  if (get(html, 'og:image:type') !== info.type) fail(`${p.loc}: og:image:type is ${get(html, 'og:image:type')}, file is ${info.type}`)
  for (const k of ['og:title', 'og:description', 'og:image:alt', 'og:url']) if (!get(html, k)) fail(`${p.loc}: no ${k}`)
  if (get(html, 'og:url') && get(html, 'og:url') !== SITE + p.loc) fail(`${p.loc}: og:url is ${get(html, 'og:url')}`)
  if (get(html, 'twitter:card') !== 'summary_large_image') fail(`${p.loc}: twitter:card is not summary_large_image`)
  const tw = get(html, 'twitter:image')
  if (!tw || tw.replace(/\?.*$/, '') !== url) fail(`${p.loc}: twitter:image ${tw} is not the og:image`)
  const stamped = `${url}?v=${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10)}`
  html = html.replace(metaRe('og:image'), `$1${stamped}$3`).replace(metaRe('twitter:image'), `$1${stamped}$3`)
  fs.writeFileSync(file, html)
  console.log(`check-og: ${p.loc} → ${stamped} (${buf.length} B, ${info.w}×${info.h})`)
}
if (errors.length) {
  console.error(`\n✖ check-og: ${errors.length} problem(s) — build FAILED:\n  - ${errors.join('\n  - ')}\n`)
  process.exit(1)
}
console.log(`check-og: OK — ${PAGES.length} pages, each with its own card`)
