// Build-time render of the landing for crawlers without JavaScript (see scripts/prerender.mjs).
// The browser still mounts with createRoot (src/main.jsx), which replaces this markup.
import { renderToString } from 'react-dom/server'
import App from './App.jsx'

export function render() {
  return renderToString(<App />)
}
