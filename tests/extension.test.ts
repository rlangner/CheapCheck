import { describe, expect, it } from 'vitest';
import {
  canonicalizeUrl,
  matchExtractedPage,
  parsePriceNumber,
  parseQueryToSpec,
  triageSearchCard,
  unwrapRedirectUrl,
} from '../extension/src/matcher.js';
import { extractSearchQueryFromUrl } from '../extension/src/search-parsers.js';
import type { ExtractedProductPage } from '../extension/src/types.js';

describe('Extension search query & URL handling', () => {
  it('extracts search queries from Google, eBay, and AliExpress URLs', () => {
    expect(extractSearchQueryFromUrl('https://www.google.com/search?q=MI50+32gb&tbm=shop')).toBe(
      'MI50 32gb'
    );
    expect(extractSearchQueryFromUrl('https://www.ebay.com/sch/i.html?_nkw=mi50+32gb')).toBe(
      'mi50 32gb'
    );
    expect(extractSearchQueryFromUrl('https://www.ebay.com/shop/amd-mi50-32gb')).toBe(
      'amd mi50 32gb'
    );
    expect(
      extractSearchQueryFromUrl('https://www.aliexpress.us/w/wholesale-mi50-32gb.html?spm=abc')
    ).toBe('mi50 32gb');
  });

  it('unwraps Google redirects and canonicalizes AliExpress & eBay links', () => {
    expect(
      canonicalizeUrl(
        'https://www.google.com/url?q=https%3A%2F%2Fwww.aliexpress.us%2Fitem%2F3256812101577738.html%3Fspm%3D123&sa=U'
      )
    ).toBe('https://www.aliexpress.us/item/3256812101577738.html');

    expect(
      canonicalizeUrl('https://www.ebay.com/itm/AMD-MI50-32GB/318540916428?_skw=mi50+32gb')
    ).toBe('https://www.ebay.com/itm/318540916428');
  });
});

describe('Extension zero-network instant search triage', () => {
  const spec = parseQueryToSpec('MI50 32gb');

  it('flags accessories, fan shrouds, auctions, and wrong-tier listings instantly', () => {
    expect(
      triageSearchCard(
        { title: 'Fan Shell radiator for AMD Radeon Instinct MI50 16GB/32GB', isAuction: false },
        spec
      ).status
    ).toBe('likely_bait');

    expect(
      triageSearchCard({ title: 'AMD Radeon Instinct MI50 16GB HBM2 GPU', isAuction: false }, spec)
        .status
    ).toBe('likely_bait');

    expect(
      triageSearchCard({ title: 'AMD Radeon Instinct MI50 32GB GPU', isAuction: true }, spec).status
    ).toBe('auction');

    expect(
      triageSearchCard(
        {
          title: 'AMD Radeon Instinct MI50 32GB GPU',
          isAuction: false,
          conditionText: 'For parts or not working',
        },
        spec
      ).status
    ).toBe('likely_bait');
  });

  it('keeps multi-variant listings (16GB/32GB) for real-browser SKU inspection', () => {
    expect(
      triageSearchCard(
        { title: 'AMD Radeon Instinct MI50 16GB 32GB HBM2 Deep Learning GPU', isAuction: false },
        spec
      ).status
    ).toBe('ok');
  });
});

describe('Extension variant price matcher', () => {
  const spec = parseQueryToSpec('MI50 32gb');

  it('picks the true 32GB $719.49 variant and skips the cheaper 16GB $251.29 & shroud bait options', () => {
    const page: ExtractedProductPage = {
      url: 'https://www.aliexpress.us/item/3256812101577738.html',
      finalUrl: 'https://www.aliexpress.us/item/3256812101577738.html',
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: 'AMD Radeon Instinct MI50 16GB 32GB HBM2 GPU',
      description: 'GPU',
      basePrice: 251.29,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'new',
      isAuction: false,
      inStock: true,
      variants: [
        {
          id: 'shroud',
          label: 'Color: Fan Shroud Only',
          attributes: { Color: 'Fan Shroud Only' },
          price: 19.99,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '16gb',
          label: 'Color: MI50 16GB',
          attributes: { Color: 'MI50 16GB' },
          price: 251.29,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '32gb',
          label: 'Color: MI50 32GB',
          attributes: { Color: 'MI50 32GB' },
          price: 719.49,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
      extractedAt: new Date().toISOString(),
    };

    const decision = matchExtractedPage(page, spec);
    expect(decision.matches).toBe(true);
    expect(decision.confidence).toBe('high');
    expect(decision.selectedVariantId).toBe('32gb');
    expect(decision.verifiedItemPrice).toBe(719.49);
    expect(decision.reason).toContain('skipped cheaper option');
  });

  it('rejects if 32GB variant is out of stock', () => {
    const page: ExtractedProductPage = {
      url: 'https://www.aliexpress.us/item/3256812101577738.html',
      finalUrl: 'https://www.aliexpress.us/item/3256812101577738.html',
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: 'AMD Radeon Instinct MI50 16GB 32GB HBM2 GPU',
      description: 'GPU',
      basePrice: 251.29,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'new',
      isAuction: false,
      inStock: true,
      variants: [
        {
          id: '16gb',
          label: 'Color: MI50 16GB',
          attributes: { Color: 'MI50 16GB' },
          price: 251.29,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '32gb',
          label: 'Color: MI50 32GB',
          attributes: { Color: 'MI50 32GB' },
          price: 719.49,
          currency: 'USD',
          shippingPrice: 0,
          inStock: false,
        },
      ],
      extractedAt: new Date().toISOString(),
    };

    const decision = matchExtractedPage(page, spec);
    expect(decision.matches).toBe(false);
    expect(decision.reason.toLowerCase()).toContain('out of stock');
  });
});

describe('Strict GPU model matching (RTX 3080ti vs RX580 / 3060Ti / 3080 non-Ti)', () => {
  const spec = parseQueryToSpec('RTX 3080ti');

  it('rejects RX580, RTX 3060Ti, and plain RTX 3080 during instant search triage', () => {
    expect(spec.mustMatch).toEqual(['RTX', '3080Ti']);

    expect(
      triageSearchCard(
        { title: 'SOYO RX580 8GB 2048SP Gaming Graphics Card', isAuction: false },
        spec
      ).status
    ).toBe('likely_bait');

    expect(
      triageSearchCard(
        { title: 'NVIDIA GeForce RTX 3060Ti 8GB GDDR6 Video Card', isAuction: false },
        spec
      ).status
    ).toBe('likely_bait');

    expect(
      triageSearchCard(
        { title: 'MSI GeForce RTX 3080 10GB Gaming Graphics Card', isAuction: false },
        spec
      ).status
    ).toBe('likely_bait');

    // Matches both "RTX 3080ti" and spaced "RTX 3080 Ti"
    expect(
      triageSearchCard(
        { title: 'EVGA GeForce RTX 3080 Ti 12GB FTW3 Ultra GPU', isAuction: false },
        spec
      ).status
    ).toBe('ok');
  });

  it('never picks RX580 or 3060Ti from a keyword-stuffed multi-SKU AliExpress listing', () => {
    const pageWith3080Ti: ExtractedProductPage = {
      url: 'https://www.aliexpress.us/item/999999999.html',
      finalUrl: 'https://www.aliexpress.us/item/999999999.html',
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: 'RTX 3060Ti 3070 3080Ti RX580 Gaming Graphics Card GPU',
      description: 'Graphics card',
      basePrice: 89.99,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [
        {
          id: 'rx580',
          label: 'Color: RX580 8GB',
          attributes: { Color: 'RX580 8GB' },
          price: 89.99,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '3060ti',
          label: 'Color: RTX 3060TI 8GB',
          attributes: { Color: 'RTX 3060TI 8GB' },
          price: 239.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '3080',
          label: 'Color: RTX 3080 10GB',
          attributes: { Color: 'RTX 3080 10GB' },
          price: 420.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '3080ti',
          label: 'Color: RTX 3080 Ti 12GB',
          attributes: { Color: 'RTX 3080 Ti 12GB' },
          price: 649.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
      extractedAt: new Date().toISOString(),
    };

    const decision = matchExtractedPage(pageWith3080Ti, spec);
    expect(decision.matches).toBe(true);
    expect(decision.selectedVariantId).toBe('3080ti');
    expect(decision.verifiedItemPrice).toBe(649);
  });

  it('rejects a keyword-stuffed listing when only RX580 and 3060Ti variants exist (no 3080Ti)', () => {
    const baitPage: ExtractedProductPage = {
      url: 'https://www.aliexpress.us/item/888888888.html',
      finalUrl: 'https://www.aliexpress.us/item/888888888.html',
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: 'RTX 3060Ti 3080Ti RX580 Graphics Card',
      description: 'Graphics card',
      basePrice: 89.99,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [
        {
          id: 'rx580',
          label: 'Color: RX580 8GB',
          attributes: { Color: 'RX580 8GB' },
          price: 89.99,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: '3060ti',
          label: 'Color: RTX 3060TI 8GB',
          attributes: { Color: 'RTX 3060TI 8GB' },
          price: 239.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
      extractedAt: new Date().toISOString(),
    };

    const decision = matchExtractedPage(baitPage, spec);
    expect(decision.matches).toBe(false);
  });

  it('rejects single-variant RX580 or 3060Ti pages even if description mentions RTX 3080Ti', () => {
    const singleWrong: ExtractedProductPage = {
      url: 'https://www.aliexpress.us/item/777777777.html',
      finalUrl: 'https://www.aliexpress.us/item/777777777.html',
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: 'JGINYUE RTX 3060Ti 8GB Gaming Graphics Card',
      description: 'Compare with RTX 3070 RTX 3080Ti',
      basePrice: 245,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };

    const decision = matchExtractedPage(singleWrong, spec);
    expect(decision.matches).toBe(false);
  });
});

describe('Facebook Marketplace & Mercari support', () => {
  it('extracts search queries and canonicalizes item URLs for Facebook Marketplace and Mercari', () => {
    expect(
      extractSearchQueryFromUrl(
        'https://www.facebook.com/marketplace/search/?query=RTX%203080ti&exact=false'
      )
    ).toBe('RTX 3080ti');
    expect(
      extractSearchQueryFromUrl(
        'https://www.facebook.com/marketplace/austin/search?query=mi50+32gb'
      )
    ).toBe('mi50 32gb');
    expect(
      extractSearchQueryFromUrl('https://www.mercari.com/search/?keyword=RTX%203080ti')
    ).toBe('RTX 3080ti');

    expect(
      canonicalizeUrl('https://www.facebook.com/marketplace/item/123456789012345/?ref=search')
    ).toBe('https://www.facebook.com/marketplace/item/123456789012345/');
    expect(
      canonicalizeUrl('https://www.mercari.com/us/item/m98765432101/?ref=search_results')
    ).toBe('https://www.mercari.com/us/item/m98765432101/');
  });

  it('rejects Facebook Marketplace $1 placeholder prices and defective descriptions', () => {
    const spec = parseQueryToSpec('RTX 3080ti');

    const dollarBait: ExtractedProductPage = {
      url: 'https://www.facebook.com/marketplace/item/111111111/',
      finalUrl: 'https://www.facebook.com/marketplace/item/111111111/',
      store: 'Facebook Marketplace',
      extractor: 'facebook',
      status: 'ok',
      title: 'EVGA RTX 3080 Ti 12GB',
      description: 'Make an offer, not $1',
      basePrice: 1,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    expect(matchExtractedPage(dollarBait, spec).matches).toBe(false);

    const brokenDesc: ExtractedProductPage = {
      ...dollarBait,
      basePrice: 250,
      description: 'Fans spin but no display output, selling as-is',
    };
    expect(matchExtractedPage(brokenDesc, spec).matches).toBe(false);

    const validMercari: ExtractedProductPage = {
      url: 'https://www.mercari.com/us/item/m12345678/',
      finalUrl: 'https://www.mercari.com/us/item/m12345678/',
      store: 'Mercari',
      extractor: 'mercari',
      status: 'ok',
      title: 'ASUS TUF RTX 3080 Ti 12GB Working Great',
      description: 'Pulled from gaming PC, tested and working smoothly.',
      basePrice: 520,
      currency: 'USD',
      shippingPrice: 14.99,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    const res = matchExtractedPage(validMercari, spec);
    expect(res.matches).toBe(true);
    expect(res.verifiedItemPrice).toBe(520);
    expect(res.shippingPrice).toBe(14.99);
  });

  it('matches Apple M1 Max listings (spaced, compact M1Max, or MacBook without literal Apple) and rejects M1 / M1 Pro / M2 Max', () => {
    const spec = parseQueryToSpec('apple M1 Max');
    expect(spec.mustMatch).toEqual(['apple', 'M1 Max']);

    expect(
      triageSearchCard({ title: 'Apple MacBook Pro 16" M1 Max 64GB 1TB', isAuction: false }, spec)
        .status
    ).toBe('ok');
    expect(
      triageSearchCard({ title: 'MacBook Pro 16 M1Max 32GB Space Gray', isAuction: false }, spec)
        .status
    ).toBe('ok');
    expect(
      triageSearchCard({ title: 'Mac Studio M1-Max 64GB 2TB', isAuction: false }, spec).status
    ).toBe('ok');

    // Wrong Apple Silicon models should be rejected
    expect(
      triageSearchCard({ title: 'Apple MacBook Pro 16 M1 Pro 16GB', isAuction: false }, spec).status
    ).toBe('likely_bait');
    expect(
      triageSearchCard({ title: 'Apple MacBook Air M1 256GB', isAuction: false }, spec).status
    ).toBe('likely_bait');
    expect(
      triageSearchCard({ title: 'Apple MacBook Pro M2 Max 32GB', isAuction: false }, spec).status
    ).toBe('likely_bait');

    const fbM1Max: ExtractedProductPage = {
      url: 'https://www.facebook.com/marketplace/item/1570767804810345/',
      finalUrl: 'https://www.facebook.com/marketplace/item/1570767804810345/',
      store: 'Facebook Marketplace',
      extractor: 'facebook',
      status: 'ok',
      title: 'MacBook Pro 16" M1Max 64GB RAM 2TB SSD',
      description: 'Mint condition with original charger.',
      basePrice: 1450,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    const decision = matchExtractedPage(fbM1Max, spec);
    expect(decision.matches).toBe(true);
    expect(decision.verifiedItemPrice).toBe(1450);
  });

  it('matches specs found in page specs/details when omitted from the title (e.g. Mercari laptop with RTX in specs, 8GB GPU VRAM alongside 32GB RAM)', () => {
    const spec = parseQueryToSpec('laptop 32gb 1tb rtx');

    // Search card title omits "rtx" — triage should keep it for page verification
    expect(
      triageSearchCard(
        { title: 'ASUS ROG Zephyrus G16 32GB 1TB Gaming Laptop', isAuction: false },
        spec
      ).status
    ).toBe('ok');

    // Mercari item page: "RTX" is in specsText, not in title
    const mercariLaptop: ExtractedProductPage = {
      url: 'https://www.mercari.com/us/item/m92894737851/',
      finalUrl: 'https://www.mercari.com/us/item/m92894737851/',
      store: 'Mercari',
      extractor: 'mercari',
      status: 'ok',
      title: 'ASUS ROG Zephyrus G16 32GB 1TB Gaming Laptop',
      description: 'Lightly used gaming laptop in great condition.',
      specsText: 'Category: Laptops | Graphics: NVIDIA GeForce RTX 4070 8GB | RAM: 32GB | Storage: 1TB SSD',
      basePrice: 1150,
      currency: 'USD',
      shippingPrice: 15,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    const res = matchExtractedPage(mercariLaptop, spec);
    expect(res.matches).toBe(true);
    expect(res.reason).toContain('confirmed via page specs/details: rtx');

    // Also verify a laptop whose title mentions "RTX 4060 8GB" alongside 32GB RAM is NOT falsely rejected for "8GB"
    const laptopWithGpuVramInTitle: ExtractedProductPage = {
      ...mercariLaptop,
      title: 'MSI Stealth 16 Laptop 32GB RAM 1TB SSD RTX 4060 8GB',
    };
    expect(matchExtractedPage(laptopWithGpuVramInTitle, spec).matches).toBe(true);

    // Still reject comparison spam ("compare with RTX 3080Ti") when the item is NOT actually RTX
    const comparisonSpam: ExtractedProductPage = {
      ...mercariLaptop,
      title: 'Dell XPS 15 32GB 1TB Laptop',
      specsText: 'Graphics: Intel Iris Xe Integrated',
      description: 'Sleek productivity laptop, compare with RTX gaming laptops',
    };
    expect(matchExtractedPage(comparisonSpam, spec).matches).toBe(false);
  });

  it('matches "M1 Max 64gb" listings on Facebook Marketplace with spaced/compact M1 Max and 64GB', () => {
    const spec = parseQueryToSpec('M1 Max 64gb');
    expect(spec.mustMatch).toEqual(['M1 Max', '64GB']);

    expect(
      triageSearchCard(
        { title: 'MacBook Pro 16" M1 Max 64GB RAM 2TB SSD', isAuction: false },
        spec
      ).status
    ).toBe('ok');

    const fbItem: ExtractedProductPage = {
      url: 'https://www.facebook.com/marketplace/item/38789484154032005/',
      finalUrl: 'https://www.facebook.com/marketplace/item/38789484154032005/',
      store: 'Facebook Marketplace',
      extractor: 'facebook',
      status: 'ok',
      title: 'Apple MacBook Pro 16 M1 Max 64GB 1TB',
      description: 'Excellent condition, battery health 94%.',
      basePrice: 1650,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    const res = matchExtractedPage(fbItem, spec);
    expect(res.matches).toBe(true);
    expect(res.verifiedItemPrice).toBe(1650);
  });

  it('parses 4+ digit unformatted and comma-formatted prices accurately without 10% truncation (e.g. BackMarket JSON-LD)', () => {
    expect(parsePriceNumber('1399.00')).toBe(1399);
    expect(parsePriceNumber('$1399.99')).toBe(1399.99);
    expect(parsePriceNumber('$1,399.00')).toBe(1399);
    expect(parsePriceNumber('2499.50')).toBe(2499.5);
    expect(parsePriceNumber('$12,499.00')).toBe(12499);
    expect(parsePriceNumber('719.49')).toBe(719.49);
  });

  it('rejects multi-variant eBay laptops where 32GB+1TB only exists WITHOUT RTX (prevents $424.99 / $945.99 false match)', () => {
    const spec = parseQueryToSpec('32gb 1tb rtx');

    // Reproduces eBay 237032671767: listing title mentions RTX, 32GB, 1TB,
    // starting config is 16GB/512GB Intel UHD ($424.99), RTX is only on 16GB/512GB ($699),
    // and 32GB/1TB only exists with Intel Iris Xe ($945.99 — no RTX GPU).
    const ebayBaitListing: ExtractedProductPage = {
      url: 'https://www.ebay.com/itm/237032671767',
      finalUrl: 'https://www.ebay.com/itm/237032671767',
      store: 'eBay',
      extractor: 'ebay',
      status: 'ok',
      title: 'Dell Precision Mobile Workstation 16GB 32GB 512GB 1TB SSD NVIDIA RTX Laptop',
      description: 'Configure your RAM, Storage, and GPU.',
      basePrice: 424.99,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'refurbished',
      isAuction: false,
      inStock: true,
      variants: [
        {
          id: 'v1',
          label: 'RAM: 16GB | Storage: 512GB | Graphics: Intel UHD',
          attributes: { RAM: '16GB', Storage: '512GB', Graphics: 'Intel UHD' },
          price: 424.99,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: 'v2',
          label: 'RAM: 16GB | Storage: 512GB | Graphics: NVIDIA RTX A2000',
          attributes: { RAM: '16GB', Storage: '512GB', Graphics: 'NVIDIA RTX A2000' },
          price: 699.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: 'v3',
          label: 'RAM: 32GB | Storage: 1TB | Graphics: Intel Iris Xe',
          attributes: { RAM: '32GB', Storage: '1TB', Graphics: 'Intel Iris Xe' },
          price: 945.99,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
      extractedAt: new Date().toISOString(),
    };

    const res = matchExtractedPage(ebayBaitListing, spec);
    expect(res.matches).toBe(false);

    // When a true 32GB + 1TB + RTX variant IS available, match ONLY that variant at its real price!
    const withRealRtxCombo: ExtractedProductPage = {
      ...ebayBaitListing,
      variants: [
        ...ebayBaitListing.variants,
        {
          id: 'v4',
          label: 'RAM: 32GB | Storage: 1TB | Graphics: NVIDIA RTX A2000',
          attributes: { RAM: '32GB', Storage: '1TB', Graphics: 'NVIDIA RTX A2000' },
          price: 1199.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
    };
    const goodRes = matchExtractedPage(withRealRtxCombo, spec);
    expect(goodRes.matches).toBe(true);
    expect(goodRes.selectedVariantId).toBe('v4');
    expect(goodRes.verifiedItemPrice).toBe(1199.0);

    // When ALL variants on a laptop have RTX (confirmed in title) and dropdowns only pick RAM/Storage, still match!
    const allRtxRamPicker: ExtractedProductPage = {
      ...ebayBaitListing,
      title: 'ASUS ROG Zephyrus RTX 4060 Gaming Laptop',
      variants: [
        {
          id: 'r1',
          label: 'Config: 16GB RAM / 512GB SSD',
          attributes: { Config: '16GB RAM / 512GB SSD' },
          price: 899.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
        {
          id: 'r2',
          label: 'Config: 32GB RAM / 1TB SSD',
          attributes: { Config: '32GB RAM / 1TB SSD' },
          price: 1099.0,
          currency: 'USD',
          shippingPrice: 0,
          inStock: true,
        },
      ],
    };
    const ramRes = matchExtractedPage(allRtxRamPicker, spec);
    expect(ramRes.matches).toBe(true);
    expect(ramRes.selectedVariantId).toBe('r2');
    expect(ramRes.verifiedItemPrice).toBe(1099.0);

    // Single-variant fallback with "Up to 32GB" multi-tier range in title and NO variants must NOT verify starting price
    const unparsedRangeTitle: ExtractedProductPage = {
      ...ebayBaitListing,
      title: 'Dell Precision Laptop Up to 32GB RAM 1TB SSD RTX',
      variants: [],
    };
    expect(matchExtractedPage(unparsedRangeTitle, spec).matches).toBe(false);

    // Defensive check: malformed/cached pages with missing or non-string title/description must never throw TypeError
    const malformedPage = {
      ...ebayBaitListing,
      extractor: 'facebook',
      title: undefined,
      description: null,
      variants: undefined,
    } as unknown as ExtractedProductPage;
    expect(() => matchExtractedPage(malformedPage, spec)).not.toThrow();
    expect(matchExtractedPage(malformedPage, spec).matches).toBe(false);
  });

  it('strips search quotes from phrases like "gen 2", merges unquoted "gen 2", and rejects Gen 1 listings with a stray 2', () => {
    const quotedSpec = parseQueryToSpec('lenovo thinkpad t15g "gen 2"');
    expect(quotedSpec.mustMatch).toEqual(['lenovo', 'thinkpad', 't15g', 'Gen 2']);

    const unquotedSpec = parseQueryToSpec('lenovo thinkpad t15g gen 2');
    expect(unquotedSpec.mustMatch).toEqual(['lenovo', 'thinkpad', 't15g', 'Gen 2']);

    const minusSpec = parseQueryToSpec('thinkpad t15g "gen 2" -"gen 1" -parts');
    expect(minusSpec.mustMatch).toEqual(['thinkpad', 't15g', 'Gen 2']);
    expect(minusSpec.excludeTerms).toContain('Gen 1');
    expect(minusSpec.excludeTerms).toContain('parts');

    // Valid Gen 2 listing (even with 11th Gen Intel CPU!) MUST pass triage & page verification
    const gen2Title = 'Lenovo ThinkPad T15g Gen 2 15.6" i7-11800H 11th Gen 32GB 1TB RTX 3070';
    expect(triageSearchCard({ title: gen2Title, isAuction: false }, quotedSpec).status).toBe('ok');

    const gen2Page: ExtractedProductPage = {
      url: 'https://www.ebay.com/itm/999000111222',
      finalUrl: 'https://www.ebay.com/itm/999000111222',
      store: 'eBay',
      extractor: 'ebay',
      status: 'ok',
      title: gen2Title,
      description: 'Clean workstation laptop.',
      basePrice: 899,
      currency: 'USD',
      shippingPrice: 0,
      condition: 'used',
      isAuction: false,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    expect(matchExtractedPage(gen2Page, quotedSpec).matches).toBe(true);
    expect(matchExtractedPage(gen2Page, unquotedSpec).matches).toBe(true);

    // "2nd Gen" phrasing also matches Gen 2
    expect(
      matchExtractedPage(
        { ...gen2Page, title: 'Lenovo ThinkPad T15g 2nd Gen i9 64GB 2TB RTX 3080' },
        quotedSpec
      ).matches
    ).toBe(true);

    // Gen 1 listing with stray "2" (2TB, RTX 2070, M.2) MUST be rejected!
    const gen1Title = 'Lenovo ThinkPad T15g Gen 1 i7 32GB 2TB M.2 SSD RTX 2070';
    expect(triageSearchCard({ title: gen1Title, isAuction: false }, quotedSpec).status).toBe(
      'likely_bait'
    );
    expect(matchExtractedPage({ ...gen2Page, title: gen1Title }, quotedSpec).matches).toBe(false);
    expect(matchExtractedPage({ ...gen2Page, title: gen1Title }, unquotedSpec).matches).toBe(false);

    // Listing missing Gen 2 altogether (only stray "2" in 2TB) MUST be rejected!
    const missingGenTitle = 'Lenovo ThinkPad T15g i7 32GB 2TB SSD RTX 2070';
    expect(triageSearchCard({ title: missingGenTitle, isAuction: false }, quotedSpec).status).toBe(
      'likely_bait'
    );
    expect(matchExtractedPage({ ...gen2Page, title: missingGenTitle }, quotedSpec).matches).toBe(
      false
    );

    // Unwraps Google Shopping googleadservices.com/pagead/aclk & nested google.com/url merchant redirects
    expect(
      unwrapRedirectUrl(
        'https://www.googleadservices.com/pagead/aclk?sa=L&ai=DChcSE&adurl=https%3A%2F%2Fwww.ebay.com%2Fitm%2F237032671767'
      )
    ).toBe('https://www.ebay.com/itm/237032671767');
  });

  it('toggles eBay auction results off (default) or on via spec.includeAuctions', () => {
    const baseSpec = parseQueryToSpec('thinkpad t15g gen 2');
    const auctionCard = {
      title: 'Lenovo ThinkPad T15g Gen 2 i7 32GB 1TB RTX 3070',
      isAuction: true,
    };

    // Off by default -> triaged as auction and rejected on page verification
    expect(triageSearchCard(auctionCard, baseSpec).status).toBe('auction');

    const auctionPage: ExtractedProductPage = {
      url: 'https://www.ebay.com/itm/555666777888',
      finalUrl: 'https://www.ebay.com/itm/555666777888',
      store: 'eBay',
      extractor: 'ebay',
      status: 'ok',
      title: auctionCard.title,
      description: 'Starting bid auction.',
      basePrice: 410,
      currency: 'USD',
      shippingPrice: 15,
      condition: 'used',
      isAuction: true,
      inStock: true,
      variants: [],
      extractedAt: new Date().toISOString(),
    };
    expect(matchExtractedPage(auctionPage, baseSpec).matches).toBe(false);

    // Toggled ON -> passes triage and verifies cleanly at current bid + shipping
    const withAuctions = { ...baseSpec, includeAuctions: true };
    expect(triageSearchCard(auctionCard, withAuctions).status).toBe('ok');
    const matchRes = matchExtractedPage(auctionPage, withAuctions);
    expect(matchRes.matches).toBe(true);
    expect(matchRes.verifiedItemPrice).toBe(410);
    expect(matchRes.shippingPrice).toBe(15);
  });
});
