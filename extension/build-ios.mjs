import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const extDir = path.resolve(import.meta.dirname);
const distIosDir = path.join(extDir, 'dist-ios');
const outFile = path.join(distIosDir, 'cheapcheck.user.js');
const pingFile = path.join(distIosDir, 'ping-test.user.js');

const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
const version = manifest.version || '1.0.5';

fs.mkdirSync(distIosDir, { recursive: true });

// Use @grant none so quoid/userscripts on iOS Safari uses its simplest native injection path
// (avoids content-world GM bridge bugs; same-origin fetch() + localStorage work natively on all marketplaces).
const banner = `// ==UserScript==
// @name         CheapCheck iOS v${version}
// @namespace    https://local.cheapcheck.app/
// @version      ${version}
// @description  Exposes bait-and-switch variant prices, accessories, sold items, and auctions on Google, AliExpress, eBay, Facebook Marketplace, and Mercari in iOS Safari.
// @author       CheapCheck
// @match        https://www.google.com/search*
// @match        https://google.com/search*
// @match        https://shopping.google.com/*
// @match        https://*.aliexpress.us/*
// @match        https://aliexpress.us/*
// @match        https://*.aliexpress.com/*
// @match        https://aliexpress.com/*
// @match        https://*.ebay.com/*
// @match        https://ebay.com/*
// @match        https://*.ebay.ca/*
// @match        https://*.ebay.co.uk/*
// @match        https://*.facebook.com/*
// @match        https://facebook.com/*
// @match        https://*.mercari.com/*
// @match        https://mercari.com/*
// @match        https://*.backmarket.com/*
// @match        https://*.amazon.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==
`;

await esbuild.build({
  entryPoints: [path.join(extDir, 'src/ios/userscript.ts')],
  outfile: outFile,
  bundle: true,
  format: 'iife',
  target: ['safari16'],
  minify: false,
  banner: { js: banner },
});

// Tiny 10-line diagnostic script to confirm Userscripts execution on iPhone Safari
const pingScript = `// ==UserScript==
// @name         CheapCheck Ping Test
// @version      1.0.0
// @match        https://*.ebay.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==
(function () {
  if (window.top !== window.self) return;
  var el = document.createElement('div');
  el.textContent = 'Userscripts OK on ' + location.hostname;
  el.style.position = 'fixed';
  el.style.top = '10px';
  el.style.left = '10px';
  el.style.zIndex = '2147483647';
  el.style.background = '#16a34a';
  el.style.color = '#ffffff';
  el.style.padding = '8px 12px';
  el.style.borderRadius = '8px';
  el.style.fontWeight = '700';
  el.style.fontFamily = '-apple-system, sans-serif';
  (document.body || document.documentElement).appendChild(el);
})();
`;
fs.writeFileSync(pingFile, pingScript, 'utf8');

const stat = fs.statSync(outFile);
console.log(
  `[ios] Built iOS Safari userscript v${version} -> extension/dist-ios/cheapcheck.user.js (${Math.round(stat.size / 1024)} KB)`
);
