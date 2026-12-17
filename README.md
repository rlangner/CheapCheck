# CheapCheck — Variant-Verified Price Finder

CheapCheck is a **Chrome / Chromium Manifest V3 Extension** (Chrome, Brave, Edge, Arc) and **iOS Safari Userscript** (iPhone / iPad, no Mac required) that exposes bait-and-switch product pricing, accessories, broken/for-parts listings, sold items, wrong hardware models, and auctions across **Google Search / Shopping**, **AliExpress**, **eBay**, **Facebook Marketplace**, **Mercari**, **BackMarket**, **Amazon**, and **Shopify**—running inside your real browser session with **$0 search API fees** and **$0 required LLM fees**.

## Why CheapCheck?

Online search results frequently advertise the lowest-tier SKU on a multi-variant listing (for example, showing `$251` for a `16GB` card when the `32GB` option you searched for is `$719`, or showing `$424` for a base laptop where selecting `32GB` + `1TB` removes the `RTX` GPU option altogether).

- **Real browser session**: Runs directly in your desktop Chromium browser or iPhone Safari—no headless scrapers or external search API credits.
- **Fast built-in matcher ($0)**: Deterministic variant, model, capacity, and bait-detection rules run locally by default. An optional **Local Ollama** (`$0`) or **Gemini / OpenAI-compatible** tie-breaker is available in desktop popup settings for ambiguous listings only.
- **Respects verification gates**: Never attempts to bypass CAPTCHAs or bot challenges—immediately flags or pauses for manual review if a site shows one.

## Supported Marketplaces & Detection

- **Google Search / Shopping**: Scans organic retail links and shopping tiles, then verifies real prices on destination product pages (including BackMarket, eBay, AliExpress, Amazon, and Shopify stores).
- **AliExpress**: Reads full SKU matrices (`window.runParams`, `DCData`, and live mobile SKU tiles). On iOS Safari, includes a **Paced Auto-Scan Queue** that walks uncached listings politely (~5–6s each) with 1-tap **Pause** / **Next →** / **Finish**, automatically pauses on any verification check, and returns to your search with results ranked cheapest-first.
- **eBay**: Scans search, `/shop/`, and `/b/` pages; parses multi-variation MSKU JSON and chained `x-msku-evo` dropdown combinations (e.g., RAM × Storage × GPU); filters out auctions; and refuses to trust starting prices when multi-variation option pricing cannot be read.
- **Facebook Marketplace**: Supports both desktop and mobile Bloks SPA layouts (including in-place Marketplace views), extracts Relay listing JSON, rejects `$0/$1` placeholder bait and sold/pending listings, and caches verified tiles across Back navigation.
- **Mercari**: Reads listing titles, item specs, and sanitized descriptions (stripping comparison spam) and filters out sold items.
- **Smart Hardware & Bait Filtering**:
  - Catches competing GPU/CPU/Apple Silicon models (`RTX 3080 Ti` vs `RX 580` / `3060 Ti`, `M1 Max` vs `M1 Pro` / `M2 Max`).
  - Matches capacity shorthand (`32GB`, `32G`, `32+1T`, `1TB`, `1000GB`, `1024GB`) without falsely rejecting laptops for GPU VRAM (e.g., `RTX 4060 8GB` on a `32GB RAM` laptop).
  - Enforces per-variant features so non-RTX / wrong-tier variants cannot inherit keywords from a stuffed listing title.
  - Flags accessories (`fan shroud`, `heatsink only`, `box only`), broken/for-parts items, sold listings, and active auctions.

## Install on Desktop (Chrome / Brave / Edge / Arc)

1. Install dependencies and build the extension:
   ```bash
   npm install
   npm run build:ext
   ```
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the generated `extension/dist` folder inside this repository.

### Using the Desktop Extension

1. Search normally on **Google**, **AliExpress**, **eBay**, **Facebook Marketplace**, or **Mercari** (e.g., `MI50 32gb`, `32gb 1tb rtx`, or `M1 Max 64gb`).
2. **Instant Triage**: Obvious accessories, wrong models/tiers, auctions, and sold items are badged immediately with zero network requests.
3. **Verify Real Prices**:
   - Click **Check Real Price** on any card, or click **Verify Top 20** in the floating **CheapCheck** bar.
   - CheapCheck inspects each uncached listing sequentially in a temporary background tab, extracts real variant/SKU pricing, closes the tab, caches results for 6 hours, and updates the inline badges and sortable price drawer.
4. **Live Re-filter & Cache Control**: Edit the **Must match** / **Exclude** chips inside the drawer to re-filter cached items instantly, click **Refresh Live** on any row to re-check a single item, or click **Clear cache** in the CheapCheck popup/settings.
5. **Single-Page Variant Scanner**: On any product page, click the **CheapCheck** toolbar icon and press **Scan Variants** to view all SKU options sorted cheapest-first.

## Install on iPhone / iPad (iOS Safari Userscript — No Mac Required)

1. Build and serve the userscript over your local Wi-Fi:
   ```bash
   npm install
   npm run serve:ios
   ```
   *(Or run `npm run build:ios` to generate `extension/dist-ios/cheapcheck.user.js` without starting the local server.)*
2. Install the free, open-source **Userscripts** app (by Justin Wasack) from the iOS App Store, open it once to choose a scripts folder (e.g., `On My iPhone/Userscripts` or iCloud Drive), and enable **Userscripts** under **Settings → Safari → Extensions** (allow on all websites).
3. On your iPhone, open the local `http://<your-lan-ip>:8787/` URL printed by `npm run serve:ios` in Safari, tap **Download cheapcheck.user.js**, and move/replace the file in your Userscripts folder via the **Files** app.
4. Search on **Google**, **AliExpress**, **eBay**, **Facebook Marketplace**, or **Mercari** in Safari:
   - Tap **Verify** on the bottom **CheapCheck** pill to check up to 20 listings (silently on eBay/Mercari/Facebook, or via the paced auto-scan queue on AliExpress), or open any product page directly to scan live SKU variants.
   - Tap **List** to sort by price/store, filter by condition, edit **Match** / **Exclude** chips, or tap **Clear Cache**.

## Project Structure

```text
extension/
  manifest.json        # Chrome MV3 manifest (shared version source for desktop & iOS)
  build.mjs            # Bundles desktop extension -> extension/dist/
  build-ios.mjs        # Bundles iOS Safari userscript -> extension/dist-ios/cheapcheck.user.js
  serve-ios.mjs        # Local Wi-Fi installer server for iPhone Safari (port 8787)
  src/
    background.ts      # MV3 background tab verifier & cache coordinator
    content-search.ts  # Desktop floating bar, drawer & inline badges
    dom-extractor.ts   # Live page extractors (AliExpress, eBay MSKU, Facebook, Mercari, Amazon, Shopify, JSON-LD)
    search-parsers.ts  # Search card scanners across supported marketplaces
    matcher.ts         # Deterministic variant, hardware model, capacity & bait matching
    ios/               # iOS Safari userscript entry, mobile parsers, HTML parser & storage bridge
tests/                 # Vitest unit & integration test suites
server/ & client/      # Earlier local web-app prototype (optional)
```

## Scripts

- `npm run build:ext` — Build the unpacked Chrome MV3 extension into `extension/dist`
- `npm run build:ios` — Build the iOS Safari userscript into `extension/dist-ios/cheapcheck.user.js`
- `npm run serve:ios` — Build and serve `cheapcheck.user.js` over local Wi-Fi for 1-tap iPhone Safari download
- `npm run build` — Build extension, iOS userscript, client, and server
- `npm run typecheck` — Type-check extension, server, and client TypeScript projects
- `npm test` — Run all Vitest unit and integration tests
