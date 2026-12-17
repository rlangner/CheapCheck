import { describe, expect, it } from 'vitest';
import { parseAliExpressHtml } from '../server/extractors/aliexpress.js';
import { parseEbayHtml } from '../server/extractors/ebay.js';
import { parseGenericHtml } from '../server/extractors/generic.js';
import { detectBlockOrCaptcha } from '../server/extractors/http.js';
import { heuristicParseQuery, heuristicVerifyPage } from '../server/llm/client.js';
import { canonicalizeUrl } from '../server/utils.js';

describe('URL canonicalization', () => {
  it('canonicalizes AliExpress and eBay URLs stripping tracking parameters', () => {
    expect(
      canonicalizeUrl(
        'https://www.aliexpress.us/item/3256812101577738.html?spm=a2g0o.detail&pdp_npi=foo&utm_source=google'
      )
    ).toBe('https://www.aliexpress.us/item/3256812101577738.html');

    expect(
      canonicalizeUrl('https://www.ebay.com/itm/AMD-Radeon-MI50-32GB/123456789012?hash=item123&mkcid=1')
    ).toBe('https://www.ebay.com/itm/123456789012');
  });
});

describe('AliExpress multi-SKU bait-and-switch extraction & verification', () => {
  const sampleAliHtml = `
    <html>
      <head><title>AMD Radeon Instinct MI50 16GB 32GB HBM2 GPU - AliExpress</title></head>
      <body>
        <script>
          window.runParams = {
            "data": {
              "productInfoComponent": {
                "subject": "AMD Radeon Instinct MI50 16GB 32GB HBM2 Deep Learning GPU"
              },
              "skuComponent": {
                "productSKUPropertyList": [
                  {
                    "skuPropertyId": 14,
                    "skuPropertyName": "Color",
                    "skuPropertyValues": [
                      { "propertyValueId": 101, "propertyValueDisplayName": "MI50 16GB" },
                      { "propertyValueId": 102, "propertyValueDisplayName": "MI50 32GB" },
                      { "propertyValueId": 103, "propertyValueDisplayName": "Fan Shroud Only" }
                    ]
                  }
                ]
              },
              "priceComponent": {
                "skuPriceList": [
                  {
                    "skuIdStr": "sku-shroud",
                    "skuPropIds": "103",
                    "skuVal": {
                      "availQuantity": 50,
                      "skuActivityAmount": { "value": 19.99, "currency": "USD" }
                    }
                  },
                  {
                    "skuIdStr": "sku-16gb",
                    "skuPropIds": "101",
                    "skuVal": {
                      "availQuantity": 12,
                      "skuActivityAmount": { "value": 251.29, "currency": "USD" }
                    }
                  },
                  {
                    "skuIdStr": "sku-32gb",
                    "skuPropIds": "102",
                    "skuVal": {
                      "availQuantity": 4,
                      "skuActivityAmount": { "value": 719.49, "currency": "USD" }
                    }
                  }
                ]
              },
              "shippingComponent": { "deliveryLayoutInfo": "Free shipping" }
            }
          };
        </script>
      </body>
    </html>
  `;

  it('extracts every SKU option and selects the true 32GB $719.49 price instead of the $251.29 16GB bait price', () => {
    const page = parseAliExpressHtml(
      sampleAliHtml,
      'https://www.aliexpress.us/item/3256812101577738.html'
    );
    expect(page).not.toBeNull();
    expect(page!.variants).toHaveLength(3);
    expect(page!.shippingPrice).toBe(0);

    const spec = heuristicParseQuery('MI50 32gb');
    expect(spec.mustMatch).toContain('MI50');
    expect(spec.mustMatch).toContain('32GB');
    expect(spec.excludeTerms).toContain('16GB');

    const decision = heuristicVerifyPage(page!, spec);
    expect(decision.matches).toBe(true);
    expect(decision.selectedVariantId).toBe('sku-32gb');
    expect(decision.verifiedItemPrice).toBe(719.49);
    expect(decision.reason).toContain('skipped cheaper non-matching option');
  });

  it('rejects the listing if the 32GB variant is out of stock even when 16GB is in stock', () => {
    const oosHtml = sampleAliHtml.replace('"availQuantity": 4', '"availQuantity": 0');
    const page = parseAliExpressHtml(
      oosHtml,
      'https://www.aliexpress.us/item/3256812101577738.html'
    )!;
    const spec = heuristicParseQuery('MI50 32gb');
    const decision = heuristicVerifyPage(page, spec);
    expect(decision.matches).toBe(false);
    expect(decision.reason.toLowerCase()).toContain('out of stock');
  });
});

describe('eBay extractor', () => {
  it('detects Buy It Now price, shipping, and Used condition', () => {
    const html = `
      <html>
        <body>
          <h1 class="x-item-title__mainTitle"><span>AMD Radeon Instinct MI50 32GB HBM2 GPU Pulled Working</span></h1>
          <div class="x-item-condition-text"><span class="ux-textspans">Used</span></div>
          <div data-testid="x-bin-price"><span class="ux-textspans">US $549.00</span></div>
          <div data-testid="x-bin-action">Buy It Now</div>
          <div class="ux-labels-values--shipping">
            <div class="ux-labels-values__values">+$18.50 shipping</div>
          </div>
        </body>
      </html>
    `;

    const page = parseEbayHtml(html, 'https://www.ebay.com/itm/123456789012');
    expect(page.isAuction).toBe(false);
    expect(page.condition).toBe('used');
    expect(page.basePrice).toBe(549);
    expect(page.shippingPrice).toBe(18.5);

    const decision = heuristicVerifyPage(page, heuristicParseQuery('MI50 32gb'));
    expect(decision.matches).toBe(true);
    expect(decision.verifiedItemPrice).toBe(549);
    expect(decision.shippingPrice).toBe(18.5);
  });

  it('rejects active eBay auctions (Bid only, no Buy It Now)', () => {
    const html = `
      <html>
        <body>
          <h1 class="x-item-title__mainTitle"><span>AMD Radeon Instinct MI50 32GB GPU</span></h1>
          <div class="x-item-condition-text"><span class="ux-textspans">Used</span></div>
          <div class="x-price-primary"><span class="ux-textspans">US $120.00</span></div>
          <div data-testid="x-bid-action">Place bid</div>
        </body>
      </html>
    `;
    const page = parseEbayHtml(html, 'https://www.ebay.com/itm/987654321098');
    expect(page.isAuction).toBe(true);
    const decision = heuristicVerifyPage(page, heuristicParseQuery('MI50 32gb'));
    expect(decision.matches).toBe(false);
    expect(decision.reason.toLowerCase()).toContain('auction');
  });

  it('rejects For Parts / Not Working listings', () => {
    const html = `
      <html>
        <body>
          <h1 class="x-item-title__mainTitle"><span>AMD Radeon Instinct MI50 32GB GPU</span></h1>
          <div class="x-item-condition-text"><span class="ux-textspans">For parts or not working</span></div>
          <div data-testid="x-bin-price"><span class="ux-textspans">US $199.00</span></div>
          <div data-testid="x-bin-action">Buy It Now</div>
        </body>
      </html>
    `;
    const page = parseEbayHtml(html, 'https://www.ebay.com/itm/555555555555');
    expect(page.condition).toBe('for_parts');
    const decision = heuristicVerifyPage(page, heuristicParseQuery('MI50 32gb'));
    expect(decision.matches).toBe(false);
  });
});

describe('Generic JSON-LD & CAPTCHA block detection', () => {
  it('parses JSON-LD ProductGroup variants accurately', () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "ProductGroup",
            "name": "Server GPU MI50",
            "hasVariant": [
              {
                "@type": "Product",
                "name": "MI50 16GB",
                "sku": "mi50-16",
                "offers": { "price": "260.00", "priceCurrency": "USD", "availability": "https://schema.org/InStock" }
              },
              {
                "@type": "Product",
                "name": "MI50 32GB",
                "sku": "mi50-32",
                "offers": { "price": "625.00", "priceCurrency": "USD", "availability": "https://schema.org/InStock" }
              }
            ]
          }
          </script>
        </head>
        <body></body>
      </html>
    `;
    const page = parseGenericHtml(html, 'https://serverstore.example/products/mi50');
    expect(page.variants).toHaveLength(2);
    const decision = heuristicVerifyPage(page, heuristicParseQuery('MI50 32gb'));
    expect(decision.matches).toBe(true);
    expect(decision.verifiedItemPrice).toBe(625);
  });

  it('flags CAPTCHA and bot challenge pages without attempting bypass', () => {
    expect(
      detectBlockOrCaptcha('<html><body>Just a moment... cf-browser-verification</body></html>', 'https://store.example/p', 403).blocked
    ).toBe(true);
    expect(
      detectBlockOrCaptcha('<html><body>Slide to verify</body></html>', 'https://www.aliexpress.us/punish?x=1', 200).blocked
    ).toBe(true);
  });
});
