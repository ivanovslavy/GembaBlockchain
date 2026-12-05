# gembachain.io landing

## Build and deploy

`npm run build` (on the laptop; Playwright's Chromium must be installed: `npx playwright install chromium`) does everything:

1. `scripts/generate-seo.mjs` — `public/sitemap.xml` (lastmod from git) + `public/robots.txt`;
2. `scripts/generate-og-images.mjs` — one share card per page, `public/og/<page>.png`, PNG 1200×630, plus `public/apple-touch-icon.png`.
   Flat background + the site's fonts (inlined from `@fontsource`) + palette PNG via sharp → ~20 KB per card
   (WhatsApp and other chats show a large preview only for light images). Fails if the text does not fit the card;
3. `vite build`, SSR build, `scripts/prerender.mjs` — real HTML text in `dist/index.html`;
4. `scripts/check-og.mjs` — **build gate**: every built page (`dist/**/index.html`) must be in `scripts/pages.mjs`,
   have its own `og:image` (no sharing), PNG/JPEG exactly 1200×630, < 100 KB, matching `og:image:width/height/type`,
   `twitter:card = summary_large_image`, `twitter:image` = `og:image`. Then it stamps the card URL with
   `?v=<content hash>` so chat apps refetch a changed card. Any problem → exit 1, nothing to deploy.

**A new page** = add it to `scripts/pages.mjs` (loc, source HTML, og file; `card` text optional — without it the card
uses the page's own og:title + og:description). The sitemap entry and the card then come by themselves; a page that is
built but not listed fails the build.

Deploy: `rsync -rlpc --delete dist/ 46.225.1.162:/gembachain.io/dist/` (owner slavy). Commit the regenerated `public/og/*.png`.

## SEO: brand / publisher (05.12.2026)

GembaBlockchain is **a GEMBA IT product** (hub: https://gembait.com). Kept identical on every GEMBA IT product site:

- JSON-LD in `index.html`: the `WebSite` `publisher` and the product `Organization` (`#org`) `parentOrganization` are the
  canonical company object `{"@type":"Organization","@id":"https://gembait.com/#organization","name":"GEMBA IT","legalName":"GEMBA EOOD","url":"https://gembait.com"}`;
  `alternateName: ["Gemba Blockchain","Gemba Chain"]` (data for Google only — visible titles unchanged).
- Footer of `/`, `/terms/`, `/privacy/`: "A GEMBA IT product" → `https://gembait.com/en/products`. Products link only to the
  hub, never to each other (the chain's own subsites — swap, addresses, GembaScan — stay).
- `public/llms.txt` says "by GEMBA IT (gembait.com)".
- GEMBA IT is the software company only; the industrial business (gembaindustrial.com) is separate and never linked from here.

---

# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
