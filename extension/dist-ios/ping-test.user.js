// ==UserScript==
// @name         CheapCheck Ping Test
// @version      1.0.22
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
