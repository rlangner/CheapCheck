# CheapCheck — Chrome Extension (Variant-Verified Price Finder)

CheapCheck is a **Chrome / Chromium Manifest V3 Browser Extension** (works in Chrome, Brave, Edge, and Arc) that catches bait-and-switch variant prices, accessories, broken/for-parts items, sold listings, and auctions right on **Google Search / Shopping**, **AliExpress**, **eBay**, **Facebook Marketplace**, and **Mercari** — using your **real browser session** with **$0 search API fees** and **$0 mandatory LLM fees**.

## Why a Browser Extension?
- **No Playwright / headless bot flags**: Product pages load in a real background tab inside your actual browser profile.
- **No Search API credits**: Runs directly on the Google, AliExpress, and eBay search pages you already browse.
- **No mandatory LLM credits**: Uses a fast built-in deterministic variant & bait matcher by default (`$0`, instant). Optional **Local Ollama** (`$0`) or **Gemini / OpenAI-compatible** tie-breaker is available in the popup settings for ambiguous listings only.

## Install in Chrome / Brave / Edge (Unpacked)

1. Build the extension:
   ```bash
   npm install
   npm run build:ext
   ```
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select:
   ```
   /home/techmnt/test/cheap/extension/dist
   ```

## How to Use

1. Search for a product as usual on **Google**, **AliExpress**, or **eBay** (e.g., `MI50 32gb`).
2. **Instant Triage**: Obvious accessories (`fan shroud`, `radiator`, `heatsink only`), auctions, and wrong-tier listings (`16GB` only) are immediately badged on the page with zero network calls.
3. **Verify Real Variant Prices**:
   - Click **Check Real Price** on any individual product card, **or**
   - Click **Verify Top 20** in the bottom-right **CheapCheck** floating bar.
   - CheapCheck opens each uncached listing sequentially in a temporary background tab, inspects its real SKU matrix (AliExpress `window.runParams` / live SKU options, eBay variations/shipping/condition, Shopify JSON, JSON-LD, Amazon), closes the tab, caches the result for 6 hours, and updates both the inline card badges and the compact sortable price table.
4. **Tweak & Re-filter Instantly**: Edit the `Must match` / `Exclude` chips inside the floating table drawer to re-filter cached listings immediately without reopening tabs.
5. **Single-Page Variant Scanner**: When viewing any product page directly, click the **CheapCheck** toolbar icon and press **Scan Variants** to list all SKU prices sorted cheapest-first.

## Install on iPhone (iOS Safari Userscript — No Mac Required)

1. Build and serve the iOS Safari userscript over your local Wi-Fi:
   ```bash
   npm run serve:ios
   ```
   *(Or run `npm run build:ios` to just output `extension/dist-ios/cheapcheck.user.js`.)*
2. On your iPhone, install the free open-source **Userscripts** app (by Justin Wasack) from the App Store, pick a scripts folder in it, and enable it under **Settings → Safari → Extensions** (allow on all websites).
3. Open the `http://<your-pc-ip>:8787/` link printed by `npm run serve:ios` in iPhone Safari, tap **Download cheapcheck.user.js**, and move it into your Userscripts folder in the **Files** app.
4. Search on **Google**, **AliExpress**, **eBay**, **Facebook Marketplace**, or **Mercari** in Safari:
   - Use the bottom **CheapCheck** pill to **Verify 20** listings silently, or tap any product page to scan live SKU variants and cache the result back to your search.

## Scripts

- `npm run build:ext` — Build the Chrome MV3 extension into `extension/dist`
- `npm run build:ios` — Build the iOS Safari userscript into `extension/dist-ios/cheapcheck.user.js`
- `npm run serve:ios` — Build and serve `cheapcheck.user.js` over local Wi-Fi for 1-tap iPhone Safari download
- `npm run typecheck` — Type-check extension, server, and client
- `npm test` — Run all Vitest unit & integration tests
