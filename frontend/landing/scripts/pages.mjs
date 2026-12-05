// The indexable pages of gembachain.io — ONE list, used by generate-seo (sitemap), generate-og-images (share cards)
// and check-og (build gate). A new page = one entry here; its card is generated and checked by `npm run build`.
//   loc      — the URL path (as in the sitemap)
//   html     — the page's source HTML (relative to frontend/landing); the built copy is dist/<loc>/index.html
//   sources  — files whose last git commit date is the page's <lastmod>
//   og       — the card file under public/ (must be the page's own, 1200×630, < 100 KB)
//   card     — optional card text; without it the card uses the page's own og:title + og:description
export const SITE = 'https://gembachain.io'
export const PAGES = [
  {
    loc: '/', html: 'index.html', sources: ['index.html', 'src'], og: 'og/home.png',
    card: { title: "Bulgaria's first blockchain", grad: 'built for society, not speculation', text: 'Public, permissionless Proof-of-Stake L1 with full EVM. Utility coin GMB. Live testnet with a free faucet.' },
  },
  {
    loc: '/terms/', html: 'public/terms/index.html', sources: ['public/terms'], og: 'og/terms.png',
    card: { title: 'Terms of Service', text: 'GMB is a utility token for network gas and the ecosystem services — not a security, not e-money, not an investment.' },
  },
  {
    loc: '/privacy/', html: 'public/privacy/index.html', sources: ['public/privacy'], og: 'og/privacy.png',
    card: { title: 'Privacy Policy', text: 'What we collect, why, the legal bases, your GDPR rights — and why on-chain data is public and permanent.' },
  },
]
export const OG_MAX_BYTES = 100 * 1024
export const OG_W = 1200
export const OG_H = 630
