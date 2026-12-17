import { describe, expect, it } from 'vitest';
import {
  clearScanQueue,
  consumeReturnDrawerFlag,
  loadScanQueue,
  normalizeSameSiteOrigin,
  saveScanQueue,
  setReturnDrawerFlag,
  type IosScanQueue,
} from '../extension/src/ios/gm.js';
import {
  parseAliExpressFetchedHtml,
  parseEbayFetchedHtml,
  parseFacebookFetchedHtml,
  parseFetchedProductHtml,
} from '../extension/src/ios/html-parser.js';
import {
  detectPageMode,
  extractMobileSearchQuery,
  sanitizeExtractedQuery,
} from '../extension/src/ios/mobile-parsers.js';
import { matchExtractedPage, parseQueryToSpec } from '../extension/src/matcher.js';

describe('iOS mobile URL & page mode detection', () => {
  it('detects mobile and desktop search vs product pages across supported sites', () => {
    expect(detectPageMode('https://m.aliexpress.us/w/wholesale-mi50-32gb.html')).toBe('search');
    expect(detectPageMode('https://m.aliexpress.us/item/3256812101577738.html')).toBe('product');
    expect(detectPageMode('https://m.facebook.com/marketplace/search/?query=M1+Max+64gb')).toBe(
      'search'
    );
    expect(detectPageMode('https://m.facebook.com/marketplace/item/1767214464355360/')).toBe(
      'product'
    );
    expect(detectPageMode('https://www.ebay.com/sch/i.html?_nkw=rtx+3080ti')).toBe('search');
    expect(detectPageMode('https://www.ebay.com/itm/318540916428')).toBe('product');
    expect(detectPageMode('https://www.mercari.com/search/?keyword=laptop+32gb+1tb+rtx')).toBe(
      'search'
    );
    expect(detectPageMode('https://www.mercari.com/us/item/m92894737851/')).toBe('product');
    expect(
      detectPageMode(
        'https://www.backmarket.com/en-us/p/macbook-pro-14-m1-max/caf908bc-39b5-427c-8d08-d736986dbedd'
      )
    ).toBe('product');
    expect(extractMobileSearchQuery('https://m.aliexpress.us/wholesale?keywords=mi50+32gb')).toBe(
      'mi50 32gb'
    );

    // Strips Facebook Bloks Private Use Area icon-font glyphs (tofu blocks) while keeping real queries
    expect(sanitizeExtractedQuery('\uE001')).toBe('');
    expect(sanitizeExtractedQuery('\u{F0123}')).toBe('');
    expect(sanitizeExtractedQuery('Search Marketplace')).toBe('');
    expect(sanitizeExtractedQuery('\uE001 M1 Max \u{F0005}')).toBe('M1 Max');
    expect(sanitizeExtractedQuery('32gb 1tb rtx')).toBe('32gb 1tb rtx');
  });
});

describe('iOS silent HTML product parsers', () => {
  it('extracts AliExpress runParams SKU matrix and verifies the real 32GB price', () => {
    const html = `
      <html><head><title>MI50 16GB 32GB GPU - AliExpress</title></head><body>
      <script>
        window.runParams = {
          "data": {
            "productInfoComponent": { "subject": "AMD Radeon Instinct MI50 16GB 32GB HBM2 GPU" },
            "skuComponent": {
              "productSKUPropertyList": [{
                "skuPropertyId": 14,
                "skuPropertyName": "Color",
                "skuPropertyValues": [
                  { "propertyValueId": 1, "propertyValueDisplayName": "MI50 16GB" },
                  { "propertyValueId": 2, "propertyValueDisplayName": "MI50 32GB" }
                ]
              }]
            },
            "priceComponent": {
              "skuPriceList": [
                { "skuIdStr": "s16", "skuPropIds": "1", "skuVal": { "availQuantity": 8, "skuActivityAmount": { "value": 251.29, "currency": "USD" } } },
                { "skuIdStr": "s32", "skuPropIds": "2", "skuVal": { "availQuantity": 3, "skuActivityAmount": { "value": 719.49, "currency": "USD" } } }
              ]
            },
            "shippingComponent": { "deliveryLayoutInfo": "Free shipping" }
          }
        };
      </script></body></html>
    `;
    const page = parseAliExpressFetchedHtml(
      html,
      'https://m.aliexpress.us/item/3256812101577738.html'
    );
    expect(page).not.toBeNull();
    expect(page!.variants).toHaveLength(2);
    const verdict = matchExtractedPage(page!, parseQueryToSpec('MI50 32gb'));
    expect(verdict.matches).toBe(true);
    expect(verdict.verifiedItemPrice).toBe(719.49);
  });

  it('extracts Facebook Marketplace embedded Relay JSON cleanly', () => {
    const html = `
      <html><body>
      <script type="application/json">
        {"require":[["Relay",{"listing":{"id":"1767214464355360","marketplace_listing_title":"Apple MacBook Pro 16 M1 Max 64GB 2TB","listing_price":{"amount":"1650.00","currency":"USD"},"redacted_description":{"text":"Excellent condition, battery 94%"},"is_sold":false,"is_pending":false}}]]}
      </script>
      </body></html>
    `;
    const page = parseFacebookFetchedHtml(
      html,
      'https://m.facebook.com/marketplace/item/1767214464355360/'
    );
    expect(page).not.toBeNull();
    expect(page!.basePrice).toBe(1650);
    const verdict = matchExtractedPage(page!, parseQueryToSpec('M1 Max 64gb'));
    expect(verdict.matches).toBe(true);
    expect(verdict.verifiedItemPrice).toBe(1650);
  });

  it('parses BackMarket JSON-LD 4-digit unformatted prices without 10% truncation and flags Cloudflare blocks', () => {
    const bmHtml = `
      <html><head>
      <script type="application/ld+json">
        {"@type":"Product","name":"MacBook Pro 14 M1 Max 64GB 1TB SSD","offers":{"@type":"Offer","price":"1499.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}
      </script>
      </head><body></body></html>
    `;
    const page = parseFetchedProductHtml(
      bmHtml,
      'https://www.backmarket.com/en-us/p/macbook-pro-14/caf908bc',
      200
    );
    expect(page.status).toBe('ok');
    expect(page.basePrice).toBe(1499);

    const blocked = parseFetchedProductHtml(
      '<html><body>Just a moment... cf-browser-verification</body></html>',
      'https://store.example/item',
      403
    );
    expect(blocked.status).toBe('blocked');
  });

  it('extracts AliExpress DCData/nested skuPriceList and matches "32gb 1tb" across 32G 1T, 32GB+1T, 32+1TB, and 32GB 1TB (16GBx2)', () => {
    const dcHtml = `
      <html><head><title>Ryzen 7 Mini PC 16GB 32GB 512GB 1TB - AliExpress</title></head><body>
      <script>
        window._d_c_ = {
          DCData: {
            "actionModule": {},
            "productSKUPropertyList": [{
              "skuPropertyId": 14,
              "skuPropertyName": "Color",
              "skuPropertyValues": [
                { "propertyValueId": 1, "propertyValueDisplayName": "Barebone No RAM" },
                { "propertyValueId": 2, "propertyValueDisplayName": "16G 512G" },
                { "propertyValueId": 3, "propertyValueDisplayName": "32G 1T" },
                { "propertyValueId": 4, "propertyValueDisplayName": "32GB+1T (16GBx2)" }
              ]
            }],
            "skuPriceList": [
              { "skuIdStr": "bare", "skuPropIds": "1", "skuVal": { "availQuantity": 20, "skuActivityAmount": { "value": 249.00, "currency": "USD" } } },
              { "skuIdStr": "16-512", "skuPropIds": "2", "skuVal": { "availQuantity": 10, "skuActivityAmount": { "value": 349.00, "currency": "USD" } } },
              { "skuIdStr": "32-1t", "skuPropIds": "3", "skuVal": { "availQuantity": 6, "skuActivityAmount": { "value": 459.99, "currency": "USD" } } },
              { "skuIdStr": "32-1t-dual", "skuPropIds": "4", "skuVal": { "availQuantity": 5, "skuActivityAmount": { "value": 479.00, "currency": "USD" } } }
            ]
          }
        };
      </script></body></html>
    `;

    const page = parseAliExpressFetchedHtml(
      dcHtml,
      'https://m.aliexpress.us/item/1005009999999.html'
    );
    expect(page).not.toBeNull();
    expect(page!.variants).toHaveLength(4);

    const spec = parseQueryToSpec('32gb 1tb');
    const verdict = matchExtractedPage(page!, spec);
    expect(verdict.matches).toBe(true);
    expect(verdict.selectedVariantId).toBe('32-1t');
    expect(verdict.verifiedItemPrice).toBe(459.99);

    // Also verify 32GB+1T (16GBx2) matches if it's the only 32GB 1TB option
    const dualOnly = {
      ...page!,
      variants: page!.variants.filter((v) => v.id !== '32-1t'),
    };
    const dualVerdict = matchExtractedPage(dualOnly, spec);
    expect(dualVerdict.matches).toBe(true);
    expect(dualVerdict.selectedVariantId).toBe('32-1t-dual');

    // Also verify "32+1TB" shorthand matches
    const shorthandPage = {
      ...page!,
      variants: [
        {
          id: 'short',
          label: 'Color: 32+1TB US Plug',
          attributes: { Color: '32+1TB US Plug' },
          price: 440,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
    };
    expect(matchExtractedPage(shorthandPage, spec).matches).toBe(true);
  });

  it('parses eBay MSKU JSON (selectMenus + menuItemMap + variationCombinations + variationsMap) and blocks unparsed multi-variation bait prices', () => {
    const ebayMskuHtml = `
      <html><head><title>Dell Precision Laptop 16GB 32GB 512GB 1TB RTX | eBay</title></head><body>
      <div class="x-price-primary"><span class="ux-textspans">US $424.99</span></div>
      <div class="x-msku-evo"><div class="x-msku__box-cont"></div></div>
      <script>
        window.__INITIAL__ = {
          "MSKU": {
            "selectMenus": [
              { "menuId": "0", "displayLabel": "RAM" },
              { "menuId": "1", "displayLabel": "Storage" },
              { "menuId": "2", "displayLabel": "Graphics" }
            ],
            "menuItemMap": {
              "0_0": { "displayName": "16GB" },
              "0_1": { "displayName": "32GB" },
              "1_0": { "displayName": "512GB SSD" },
              "1_1": { "displayName": "1TB SSD" },
              "2_0": { "displayName": "Intel UHD" },
              "2_1": { "displayName": "NVIDIA RTX 3050" }
            },
            "variationCombinations": {
              "0_0:1_0:2_0": "v100",
              "0_0:1_0:2_1": "v101",
              "0_1:1_1:2_0": "v102",
              "0_1:1_1:2_1": "v103"
            },
            "variationsMap": {
              "v100": { "binModel": { "price": { "value": { "value": 424.99, "currency": "USD" } } }, "quantity": { "available": 10, "outOfStock": false } },
              "v101": { "binModel": { "price": { "value": { "value": 699.00, "currency": "USD" } } }, "quantity": { "available": 4, "outOfStock": false } },
              "v102": { "binModel": { "price": { "value": { "value": 945.99, "currency": "USD" } } }, "quantity": { "available": 6, "outOfStock": false } },
              "v103": { "binModel": { "price": { "value": { "value": 1249.99, "currency": "USD" } } }, "quantity": { "available": 0, "outOfStock": true } }
            }
          }
        };
      </script></body></html>
    `;

    const page = parseEbayFetchedHtml(ebayMskuHtml, 'https://www.ebay.com/itm/237032671767');
    expect(page.status).toBe('ok');
    expect(page.variants).toHaveLength(4);

    // Since 32GB + 1TB + RTX (v103) is out of stock and 32GB + 1TB + Intel UHD (v102) has no RTX,
    // CheapCheck MUST reject instead of verifying $424.99 or $945.99!
    const spec = parseQueryToSpec('32gb 1tb rtx');
    const verdict = matchExtractedPage(page, spec);
    expect(verdict.matches).toBe(false);
    expect(verdict.reason).toContain('out of stock');

    // If an eBay page has x-msku-evo pickers but NO parseable MSKU JSON, return status: 'error'
    // so the starting $424.99 price is NEVER falsely verified!
    const unparsedMskuHtml = `
      <html><head><title>Dell Precision Laptop 32GB 1TB RTX | eBay</title></head><body>
      <div class="x-price-primary"><span class="ux-textspans">US $424.99</span></div>
      <div data-testid="x-msku-evo" class="x-msku-evo"><div class="x-msku__box-cont">Select RAM</div></div>
      </body></html>
    `;
    const guarded = parseEbayFetchedHtml(unparsedMskuHtml, 'https://www.ebay.com/itm/237032671767');
    expect(guarded.status).toBe('error');
    expect(guarded.basePrice).toBeNull();
  });
});

describe('iOS AliExpress Auto-Scan Queue persistence', () => {
  function withMockWindow(href: string, fn: () => void): void {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { href, origin: new URL(href).origin },
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };
    try {
      fn();
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  it('saves, loads, expires, and clears the scan queue and return-drawer flag', () => {
    withMockWindow('https://www.aliexpress.us/w/wholesale-32gb-1tb.html', () => {
      const queue: IosScanQueue = {
        returnUrl: 'https://www.aliexpress.us/w/wholesale-32gb-1tb.html',
        spec: parseQueryToSpec('32gb 1tb'),
        urls: [
          'https://www.aliexpress.us/item/1001.html',
          'https://www.aliexpress.us/item/1002.html',
        ],
        currentIndex: 0,
        startedAt: Date.now(),
        paused: false,
        completedCount: 0,
        matchedCount: 0,
      };
      saveScanQueue(queue);
      const loaded = loadScanQueue();
      expect(loaded).not.toBeNull();
      expect(loaded!.urls).toHaveLength(2);
      expect(loaded!.currentIndex).toBe(0);

      // Expired queue is auto-purged
      saveScanQueue({ ...queue, startedAt: Date.now() - 25 * 60 * 1000 });
      expect(loadScanQueue()).toBeNull();

      // Clear works cleanly
      saveScanQueue(queue);
      clearScanQueue();
      expect(loadScanQueue()).toBeNull();

      // Return-drawer flag is consumed once and matches pathname
      setReturnDrawerFlag('https://www.aliexpress.us/w/wholesale-32gb-1tb.html?g=y');
      expect(consumeReturnDrawerFlag('https://www.aliexpress.us/w/wholesale-32gb-1tb.html')).toBe(
        true
      );
      expect(consumeReturnDrawerFlag('https://www.aliexpress.us/w/wholesale-32gb-1tb.html')).toBe(
        false
      );

      // normalizeSameSiteOrigin keeps same-site subdomains on the active origin
      expect(normalizeSameSiteOrigin('https://m.aliexpress.us/item/1001.html')).toBe(
        'https://www.aliexpress.us/item/1001.html'
      );
      expect(normalizeSameSiteOrigin('https://www.ebay.com/itm/1234567890')).toBe(
        'https://www.ebay.com/itm/1234567890'
      );
    });
  });
});
