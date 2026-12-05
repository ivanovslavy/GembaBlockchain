-- GembaScan SEO filter (Apache mod_lua output filters) — live at /etc/apache2/gembascan/gembascan-seo.lua
-- on the explorer box, wired in gembascan-apache-le-ssl.conf. Blockscout itself is NOT modified.
--
-- seo_head:   for every server-rendered HTML page of the Blockscout frontend, replaces Blockscout's
--             title / description / canonical / OpenGraph / Twitter tags with GembaScan's own (per page type),
--             adds JSON-LD (WebSite + SearchAction, Organization, BreadcrumbList), noindex for search/404 pages,
--             and on the home page a <noscript> text block for crawlers that do not run JavaScript.
-- seo_sitemap: keeps only indexable 200 URLs in Blockscout's generated sitemap.xml
--             (drops /token/undefined, ?tab= duplicates and pages of features this chain does not have).
-- Only values parsed from the request path that match strict patterns (0x-hex, digits) are echoed into the page.

local BASE = "https://testnet.gembascan.io"
local SITE = "GembaScan"
local NET = "GembaBlockchain testnet"
-- share cards, one per page type: explorer/brand/og/<kind>.png (generate-og-image.mjs + og-cards.mjs, gated by
-- check-og.mjs), served from /var/www/gembascan-brand/og/. Bump OG_VER whenever the cards change (chat apps cache).
local OG_BASE = BASE .. "/brand/og/"
local OG_VER = "?v=2"
local OG_ALT = "GembaScan — block explorer for the GembaBlockchain testnet"
local DEFAULT_DESC = "GembaScan is the block explorer for the GembaBlockchain testnet (EVM chainId 821207, currency GMB): blocks, transactions, addresses, tokens and verified smart contracts."

local function esc(s)
  return (tostring(s):gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;"):gsub('"', "&quot;"):gsub("'", "&#39;"))
end
local function jstr(s) -- JSON string literal, safe inside <script>
  s = tostring(s):gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("<", "\\u003c"):gsub(">", "\\u003e"):gsub("&", "\\u0026")
  return '"' .. s .. '"'
end
local function short(h) return h:sub(1, 10) .. "…" .. h:sub(-6) end

-- list pages: path -> { title, description, breadcrumb name }
local LISTS = {
  ["/blocks"] = { "Blocks", "Latest blocks of the GembaBlockchain testnet (chainId 821207): height, age, transactions, gas used and the validator that produced each block.", og = "blocks" },
  ["/txs"] = { "Transactions", "Latest transactions on the GembaBlockchain testnet (chainId 821207): status, method, from/to, value in GMB and fee.", og = "txs" },
  ["/internal-txs"] = { "Internal transactions", "Internal transactions (contract-to-contract value transfers) on the GembaBlockchain testnet.", og = "internal-txs" },
  ["/tokens"] = { "Tokens", "ERC-20, ERC-721 and ERC-1155 tokens deployed on the GembaBlockchain testnet, with holders and transfers.", og = "tokens" },
  ["/token-transfers"] = { "Token transfers", "Latest token transfers on the GembaBlockchain testnet.", og = "token-transfers" },
  ["/verified-contracts"] = { "Verified contracts", "Smart contracts with verified source code on the GembaBlockchain testnet — read the code, the ABI and call the contracts.", og = "verified-contracts" },
  ["/contract-verification"] = { "Verify a smart contract", "Verify and publish the Solidity or Vyper source code of a smart contract deployed on the GembaBlockchain testnet.", og = "contract-verification" },
  ["/accounts"] = { "Top accounts", "Addresses on the GembaBlockchain testnet ranked by GMB balance.", og = "accounts" },
  ["/gas-tracker"] = { "Gas tracker", "Current gas prices on the GembaBlockchain testnet.", og = "gas-tracker" },
  ["/api-docs"] = { "API", "GembaScan API for the GembaBlockchain testnet: Etherscan-compatible RPC API, REST API v2 and GraphQL.", og = "api-docs" },
}
-- detail pages: pattern -> { kind, list path, list name, description template, id length, use Blockscout title, og = card }
local DETAILS = {
  { "^/tx/(0x%x+)$", "Transaction", "/txs", "Transactions", "Transaction %s on the GembaBlockchain testnet: status, block, from/to, value in GMB, fee and token transfers.", 66, og = "tx" },
  { "^/block/(%d+)$", "Block", "/blocks", "Blocks", "Block %s of the GembaBlockchain testnet: transactions, gas used, timestamp and the validator that produced it.", 0, og = "block" },
  { "^/block/(0x%x+)$", "Block", "/blocks", "Blocks", "Block %s of the GembaBlockchain testnet: transactions, gas used, timestamp and the validator that produced it.", 66, og = "block" },
  { "^/address/(0x%x+)$", "Address", "/accounts", "Top accounts", "Address %s on the GembaBlockchain testnet: GMB balance, transactions, token transfers and — for contracts — the code.", 42, og = "address" },
  { "^/token/(0x%x+)$", "Token", "/tokens", "Tokens", "Token contract %s on the GembaBlockchain testnet: holders, transfers and contract details.", 42, true, og = "token" },
}

local function page_meta(path)
  if path == "/" then
    return { title = "GembaScan — GembaBlockchain testnet block explorer", desc = DEFAULT_DESC, crumbs = nil, home = true, og = "home", alt = OG_ALT }
  end
  local l = LISTS[path]
  if l then
    return { title = l[1] .. " — " .. SITE .. " (" .. NET .. ")", desc = l[2], crumbs = { { l[1], path } },
             og = l.og, alt = SITE .. " — " .. l[1] .. " on the " .. NET }
  end
  for _, d in ipairs(DETAILS) do
    local id = path:match(d[1])
    if id and (d[6] == 0 or #id == d[6]) then
      local shown = (#id > 20) and short(id) or id
      return { title = d[2] .. " " .. shown .. " — " .. SITE, desc = string.format(d[5], id),
               crumbs = { { d[4], d[3] }, { d[2] .. " " .. shown, path } }, bs_title = d[7],
               og = d.og, alt = SITE .. " — " .. d[2] .. " details on the " .. NET }
    end
  end
  return nil
end

local function head_tags(path, m, noindex)
  local url = BASE .. (path == "/" and "/" or path)
  local og_image = OG_BASE .. (m.og or "explorer") .. ".png" .. OG_VER
  local og_alt = m.alt or OG_ALT
  local t = {}
  local function add(key, html) t[#t + 1] = { key, html } end
  local function meta(attr, key, val) add(key, '<meta ' .. attr .. '="' .. key .. '" content="' .. esc(val) .. '"') end
  add("title", "<title>" .. esc(m.title) .. "</title>")
  meta("name", "description", m.desc)
  add("canonical", '<link rel="canonical" href="' .. esc(url) .. '"')
  if noindex then meta("name", "robots", "noindex, follow") end
  meta("name", "theme-color", "#0a0a18")
  meta("property", "og:type", "website")
  meta("property", "og:site_name", SITE)
  meta("property", "og:url", url)
  meta("property", "og:title", m.title)
  meta("property", "og:description", m.desc)
  meta("property", "og:image", og_image)
  meta("property", "og:image:type", "image/png")
  meta("property", "og:image:width", "1200")
  meta("property", "og:image:height", "630")
  meta("property", "og:image:alt", og_alt)
  meta("property", "og:locale", "en_US")
  meta("name", "twitter:card", "summary_large_image")
  meta("name", "twitter:title", m.title)
  meta("name", "twitter:description", m.desc)
  meta("name", "twitter:image", og_image)
  meta("name", "twitter:image:alt", og_alt)
  local graph = {
    '{"@type":"Organization","@id":"https://gembachain.io/#org","name":"GembaBlockchain","legalName":"GEMBA EOOD","url":"https://gembachain.io/","logo":"https://gembachain.io/gemba-icon.png"}',
    '{"@type":"WebSite","@id":"' .. BASE .. '/#website","name":"GembaScan","alternateName":"GembaBlockchain testnet explorer","url":"' .. BASE .. '/","inLanguage":"en","publisher":{"@id":"https://gembachain.io/#org"},'
      .. '"potentialAction":{"@type":"SearchAction","target":{"@type":"EntryPoint","urlTemplate":"' .. BASE .. '/search-results?q={search_term_string}"},"query-input":"required name=search_term_string"}}',
  }
  if m.crumbs then
    local items = { '{"@type":"ListItem","position":1,"name":"GembaScan","item":"' .. BASE .. '/"}' }
    for i, c in ipairs(m.crumbs) do
      items[#items + 1] = '{"@type":"ListItem","position":' .. (i + 1) .. ',"name":' .. jstr(c[1]) .. ',"item":' .. jstr(BASE .. c[2]) .. '}'
    end
    graph[#graph + 1] = '{"@type":"BreadcrumbList","itemListElement":[' .. table.concat(items, ",") .. ']}'
  end
  add("ld+json", '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[' .. table.concat(graph, ",") .. ']}</script>')
  return t
end

local HOME_NOSCRIPT = [[<noscript><div style="max-width:860px;margin:24px auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.6">
<h1>GembaScan — GembaBlockchain testnet block explorer</h1>
<p>GembaScan is the public block explorer of the GembaBlockchain testnet (<code>gemba-testnet-1</code>, EVM chainId 821207, currency GMB).
Search and inspect blocks, transactions, addresses, tokens and verified smart contracts. The full explorer needs JavaScript.</p>
<h2>Explore</h2>
<ul><li><a href="/blocks">Blocks</a></li><li><a href="/txs">Transactions</a></li><li><a href="/tokens">Tokens</a></li>
<li><a href="/verified-contracts">Verified contracts</a></li><li><a href="/contract-verification">Verify a contract</a></li>
<li><a href="/accounts">Top accounts</a></li><li><a href="/api-docs">API</a></li></ul>
<h2>Connect to the network</h2>
<ul><li>Network: GembaBlockchain testnet — EVM chainId 821207 (0xc87d7), symbol GMB</li>
<li>Public JSON-RPC: https://rpc1.gembascan.io, https://rpc2.gembascan.io, https://rpc3.gembascan.io</li>
<li>Free test GMB: <a href="https://gembachain.io/#faucet">gembachain.io faucet</a> (valueless testnet coins)</li></ul>
<p>About the chain: <a href="https://gembachain.io/">gembachain.io</a> · Source code: <a href="https://github.com/ivanovslavy/GembaBlockchain">GitHub</a></p>
</div></noscript>]]

local function rewrite_html(path, html)
  local hs, he = html:find("</head>", 1, true)
  if not hs then return html end
  local head, rest = html:sub(1, hs - 1), html:sub(hs)
  local notfound = head:find("page not found", 1, true) ~= nil
  local m = (not notfound) and page_meta(path) or nil
  -- Blockscout's own title text as "<what> — GembaScan" (other pages; token pages, where it carries the symbol)
  local function bs_title()
    local bt = head:match("<title[^>]*>(.-)</title>") or ""
    bt = bt:gsub("&lt;", "<"):gsub("&gt;", ">"):gsub("&quot;", '"'):gsub("&#x27;", "'"):gsub("&#39;", "'"):gsub("&amp;", "&")
    bt = bt:gsub("%s*|%s*Blockscout%s*$", ""):gsub("^" .. NET .. " ", ""):gsub(" %- " .. NET .. " [%w ]+$", "")
    bt = bt:gsub("^%l", string.upper)
    if bt == "" or bt:find("page not found", 1, true) then bt = notfound and "Page not found" or (NET .. " explorer") end
    return bt .. " — " .. SITE
  end
  if not m then
    m = { title = bs_title(), desc = DEFAULT_DESC, og = "explorer", alt = SITE .. " — " .. NET .. " explorer" }
  elseif m.bs_title then
    m.title = bs_title()
  end
  local noindex = notfound or path == "/search-results" or path:find("^/token/undefined") ~= nil
  -- Blockscout's managed tags (data-next-head) get our content IN PLACE, so after hydration Next.js swaps them for
  -- its client values instead of leaving duplicates; the tags Blockscout does not emit are appended as plain tags.
  local tags = head_tags(path, m, noindex)
  local byk = {}
  for _, kv in ipairs(tags) do byk[kv[1]] = kv end
  local used = {}
  local function tag_for(key)
    local kv = byk[key]
    if not kv or used[key] then return nil end
    used[key] = true
    if key == "title" then return (kv[2]:gsub("^<title>", '<title data-next-head="">')) end
    return kv[2] .. ' data-next-head=""/>'
  end
  head = head:gsub("<title[^>]*>.-</title>", function() return tag_for("title") or "" end, 1)
  head = head:gsub('<meta (%a+)="([^"]+)" content="[^"]*" data%-next%-head=""/>', function(attr, key)
    if attr ~= "name" and attr ~= "property" then return nil end
    if byk[key] then return tag_for(key) or "" end
    return nil
  end)
  head = head:gsub('<link rel="canonical" href="[^"]*" data%-next%-head=""/>', function() return tag_for("canonical") or "" end)
  local extra = {}
  for _, kv in ipairs(tags) do
    if not used[kv[1]] then
      used[kv[1]] = true
      extra[#extra + 1] = (kv[1] == "title" or kv[1] == "ld+json") and kv[2] or (kv[2] .. "/>")
    end
  end
  head = head .. table.concat(extra, "")
  if m.home then
    local bs, be = rest:find("<body[^>]*>")
    if bs then rest = rest:sub(1, be) .. HOME_NOSCRIPT .. rest:sub(be + 1) end
  end
  return head .. rest
end

local SKIP = { "^/api/", "^/api$", "^/node%-api", "^/_next/", "^/assets/", "^/brand/", "^/socket/", "^/auth" }

function seo_head(r)
  local path = r.uri or "/"
  for _, p in ipairs(SKIP) do if path:find(p) then return end end
  if not (r.content_type or ""):find("^text/html") then return end
  r.headers_out["Content-Length"] = nil
  coroutine.yield("")
  local buf = {}
  while bucket ~= nil do
    buf[#buf + 1] = bucket
    coroutine.yield("")
  end
  local ok, out = pcall(rewrite_html, path, table.concat(buf))
  coroutine.yield(ok and out or table.concat(buf))
end

local SITEMAP_KEEP = {
  ["/"] = true, ["/blocks"] = true, ["/txs"] = true, ["/internal-txs"] = true, ["/tokens"] = true,
  ["/token-transfers"] = true, ["/verified-contracts"] = true, ["/contract-verification"] = true,
  ["/accounts"] = true, ["/gas-tracker"] = true, ["/api-docs"] = true,
}
local function keep_url(path)
  if path == "" then path = "/" end
  if SITEMAP_KEEP[path] then return true end
  local h = path:match("^/tx/(0x%x+)$"); if h and #h == 66 then return true end
  if path:match("^/block/%d+$") then return true end
  h = path:match("^/address/(0x%x+)$"); if h and #h == 42 then return true end
  h = path:match("^/token/(0x%x+)$"); if h and #h == 42 then return true end
  return false
end

function seo_sitemap(r)
  if r.uri ~= "/sitemap.xml" then return end
  r.headers_out["Content-Length"] = nil
  coroutine.yield("")
  local buf = {}
  while bucket ~= nil do
    buf[#buf + 1] = bucket
    coroutine.yield("")
  end
  local xml = table.concat(buf)
  local ok, out = pcall(function()
    local prefix = BASE:gsub("%p", "%%%0")
    return (xml:gsub("<url>(.-)</url>%s*", function(u)
      local loc = u:match("<loc>(.-)</loc>") or ""
      local path = loc:gsub("^" .. prefix, "")
      if loc:find("^" .. prefix) and keep_url(path) then
        if path == "" then u = u:gsub("<loc>.-</loc>", "<loc>" .. BASE .. "/</loc>", 1) end
        return "<url>" .. u .. "</url>\n"
      end
      return ""
    end))
  end)
  coroutine.yield(ok and out or xml)
end
