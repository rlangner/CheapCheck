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
// @inject-into  content
// @run-at       document-end
// ==/UserScript==
`;

await esbuild.build({
  entryPoints: [path.join(extDir, 'src/ios/userscript.ts')],
  outfile: outFile,
  bundle: true,
  format: 'iife',
  target: ['safari15'],
  minify: true,
  banner: {
    js: `${banner}try{document.documentElement&&document.documentElement.setAttribute("data-cc-diag","TOP:v${version}");}catch(e){}\n`,
  },
});

// Tiny diagnostic script to confirm Userscripts execution & CheapCheck state on iPhone/iPad Safari
const pingScript = `// ==UserScript==
// @name         CheapCheck Ping Test
// @version      ${version}
// @match        https://*.ebay.com/*
// @match        https://*.facebook.com/*
// @match        https://facebook.com/*
// @grant        none
// @inject-into  content
// @run-at       document-end
// ==/UserScript==
(function () {
  if (window.top !== window.self) return;
  var el = document.createElement('div');
  el.id = 'cheapcheck-ping-diag';
  el.style.setProperty('position', 'fixed', 'important');
  el.style.setProperty('top', '12px', 'important');
  el.style.setProperty('left', '12px', 'important');
  el.style.setProperty('z-index', '2147483647', 'important');
  el.style.setProperty('background', '#16a34a', 'important');
  el.style.setProperty('color', '#ffffff', 'important');
  el.style.setProperty('padding', '8px 12px', 'important');
  el.style.setProperty('border-radius', '8px', 'important');
  el.style.setProperty('font-weight', '700', 'important');
  el.style.setProperty('font-size', '12px', 'important');
  el.style.setProperty('max-width', '90vw', 'important');
  el.style.setProperty('font-family', '-apple-system, sans-serif', 'important');
  function refresh() {
    var diag = document.documentElement.getAttribute('data-cc-diag') || 'NO_CC_BOOT';
    var r = document.getElementById('cheapcheck-ios-root');
    var box = r ? Math.round(r.getBoundingClientRect().width) + 'x' + Math.round(r.getBoundingClientRect().height) + '@y' + Math.round(r.getBoundingClientRect().top) : 'NO_ROOT';
    el.textContent = 'Ping OK (' + location.hostname + ') | ' + diag + ' | root=' + box;
  }
  refresh();
  (document.documentElement || document.body).appendChild(el);
  setTimeout(refresh, 1500);
  setTimeout(refresh, 3500);
})();
`;
fs.writeFileSync(pingFile, pingScript, 'utf8');

const stat = fs.statSync(outFile);
console.log(
  `[ios] Built iOS Safari userscript v${version} -> extension/dist-ios/cheapcheck.user.js (${Math.round(stat.size / 1024)} KB)`
);
