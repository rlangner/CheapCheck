// ==UserScript==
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
