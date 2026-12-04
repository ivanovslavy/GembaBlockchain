#!/usr/bin/env node
// After `vite build` + `vite build --ssr src/entry-server.jsx --outDir dist-ssr`:
// puts the rendered landing (real text + links) into dist/index.html, then removes dist-ssr.
import fs from 'fs'
import path from 'path'
import { pathToFileURL, fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ssr = path.join(ROOT, 'dist-ssr', 'entry-server.js')
const { render } = await import(pathToFileURL(ssr).href)
const file = path.join(ROOT, 'dist', 'index.html')
const html = fs.readFileSync(file, 'utf8')
if (!html.includes('<div id="root"></div>')) throw new Error('dist/index.html: empty <div id="root"></div> not found')
const app = render()
if (app.length < 2000) throw new Error(`prerender looks empty (${app.length} bytes)`)
fs.writeFileSync(file, html.replace('<div id="root"></div>', () => `<div id="root">${app}</div>`))
fs.rmSync(path.join(ROOT, 'dist-ssr'), { recursive: true, force: true })
console.log(`prerender: dist/index.html +${app.length} bytes of markup`)
