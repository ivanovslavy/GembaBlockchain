#!/usr/bin/env node
// Regenerates public/sitemap.xml (lastmod = last git commit of each page's sources) and public/robots.txt.
// Run before `vite build` (npm run build does it). Only gembachain.io pages belong here — other hosts have their own sitemaps.
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SITE = 'https://gembachain.io'
const PAGES = [
  { loc: '/', sources: ['index.html', 'src'] },
  { loc: '/terms/', sources: ['public/terms'] },
  { loc: '/privacy/', sources: ['public/privacy'] },
]
// Common robots posture of all Gemba sites: search, AI and assistant crawlers named explicitly.
const BOTS = ['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot',
  'Claude-User', 'Claude-SearchBot', 'Claude-Web', 'anthropic-ai', 'PerplexityBot', 'Perplexity-User', 'Google-Extended',
  'Applebot-Extended', 'Bingbot-Extended', 'CCBot', 'Amazonbot', 'Bytespider', 'Meta-ExternalAgent', 'Meta-ExternalFetcher',
  'MistralAI-User', 'cohere-ai', 'YouBot', 'DuckAssistBot', 'Diffbot', 'ImagesiftBot', 'Timpibot', 'omgili', 'AI2Bot',
  'PetalBot', 'Webzio-Extended']

const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
const lastmod = (src) => (git(['status', '--porcelain', '--', ...src]) ? new Date().toISOString().slice(0, 10) : git(['log', '-1', '--format=%cs', '--', ...src]))

fs.writeFileSync(path.join(ROOT, 'public', 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  PAGES.map((p) => `  <url><loc>${SITE}${p.loc}</loc><lastmod>${lastmod(p.sources)}</lastmod></url>\n`).join('') + '</urlset>\n')
fs.writeFileSync(path.join(ROOT, 'public', 'robots.txt'),
  '# gembachain.io — open to search engines and AI crawlers (common posture of all Gemba sites).\n\nUser-agent: *\nAllow: /\nDisallow: /api/\n\n' +
  BOTS.map((b) => `User-agent: ${b}\nAllow: /\nDisallow: /api/\n`).join('\n') + `\nSitemap: ${SITE}/sitemap.xml\n`)
console.log('seo: public/sitemap.xml, public/robots.txt')
