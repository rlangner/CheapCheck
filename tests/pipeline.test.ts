import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CandidateListing, ExtractedPage } from '../shared/types.js';
import { createApp } from '../server/app.js';
import { AppDatabase } from '../server/db.js';
import type { PipelineDeps } from '../server/pipeline/verify.js';
import { canonicalizeUrl } from '../server/utils.js';

describe('End-to-end verification API, ranking, caching, and re-filtering', () => {
  let db: AppDatabase;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('verifies candidates, ranks by total landed price, buckets bait & blocked pages, caches results, and supports instant re-filtering', async () => {
    const candidates: CandidateListing[] = [
      {
        url: 'https://www.aliexpress.us/item/3256812101577738.html',
        canonicalUrl: canonicalizeUrl('https://www.aliexpress.us/item/3256812101577738.html'),
        title: 'AMD MI50 16GB 32GB GPU',
        store: 'AliExpress',
        advertisedPrice: 251.29,
        advertisedCurrency: 'USD',
        source: 'serper-shopping',
      },
      {
        url: 'https://www.ebay.com/itm/111111111111',
        canonicalUrl: 'https://www.ebay.com/itm/111111111111',
        title: 'AMD Radeon Instinct MI50 32GB Used Working',
        store: 'eBay',
        advertisedPrice: 540,
        advertisedCurrency: 'USD',
        source: 'serper-shopping',
      },
      {
        url: 'https://www.ebay.com/itm/222222222222',
        canonicalUrl: 'https://www.ebay.com/itm/222222222222',
        title: '3D Printed Fan Shroud for MI50 32GB',
        store: 'eBay',
        advertisedPrice: 18.99,
        advertisedCurrency: 'USD',
        source: 'serper-shopping',
      },
      {
        url: 'https://blockedstore.example/item/mi50',
        canonicalUrl: 'https://blockedstore.example/item/mi50',
        title: 'MI50 32GB Server Card',
        store: 'Blockedstore',
        advertisedPrice: 499,
        advertisedCurrency: 'USD',
        source: 'serper-web',
      },
    ];

    let extractCalls = 0;
    const mockPages: Record<string, ExtractedPage> = {
      'https://www.aliexpress.us/item/3256812101577738.html': {
        url: 'https://www.aliexpress.us/item/3256812101577738.html',
        finalUrl: 'https://www.aliexpress.us/item/3256812101577738.html',
        store: 'AliExpress',
        extractor: 'aliexpress',
        status: 'ok',
        title: 'AMD Radeon Instinct MI50 16GB 32GB HBM2',
        description: 'GPU',
        basePrice: 251.29,
        currency: 'USD',
        shippingPrice: 0,
        condition: 'new',
        isAuction: false,
        inStock: true,
        variants: [
          {
            id: 'v16',
            label: 'Color: MI50 16GB',
            attributes: { Color: 'MI50 16GB' },
            price: 251.29,
            currency: 'USD',
            shippingPrice: 0,
            inStock: true,
          },
          {
            id: 'v32',
            label: 'Color: MI50 32GB',
            attributes: { Color: 'MI50 32GB' },
            price: 719.49,
            currency: 'USD',
            shippingPrice: 0,
            inStock: true,
          },
        ],
        extractedAt: new Date().toISOString(),
      },
      'https://www.ebay.com/itm/111111111111': {
        url: 'https://www.ebay.com/itm/111111111111',
        finalUrl: 'https://www.ebay.com/itm/111111111111',
        store: 'eBay',
        extractor: 'ebay',
        status: 'ok',
        title: 'AMD Radeon Instinct MI50 32GB Used Working',
        description: 'Pulled from working server',
        basePrice: 540,
        currency: 'USD',
        shippingPrice: 20,
        condition: 'used',
        isAuction: false,
        inStock: true,
        variants: [],
        extractedAt: new Date().toISOString(),
      },
      'https://www.ebay.com/itm/222222222222': {
        url: 'https://www.ebay.com/itm/222222222222',
        finalUrl: 'https://www.ebay.com/itm/222222222222',
        store: 'eBay',
        extractor: 'ebay',
        status: 'ok',
        title: '3D Printed Fan Shroud for MI50 32GB',
        description: 'Cooling duct only, GPU not included',
        basePrice: 18.99,
        currency: 'USD',
        shippingPrice: 5,
        condition: 'new',
        isAuction: false,
        inStock: true,
        variants: [],
        extractedAt: new Date().toISOString(),
      },
      'https://blockedstore.example/item/mi50': {
        url: 'https://blockedstore.example/item/mi50',
        finalUrl: 'https://blockedstore.example/item/mi50',
        store: 'Blockedstore',
        extractor: 'http-generic',
        status: 'blocked',
        blockReason: 'Cloudflare verification challenge detected.',
        title: '',
        description: '',
        basePrice: null,
        currency: 'USD',
        shippingPrice: null,
        condition: 'unknown',
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: new Date().toISOString(),
      },
    };

    const deps: PipelineDeps = {
      discover: async () => ({ candidates }),
      extract: async (url) => {
        extractCalls++;
        return mockPages[canonicalizeUrl(url)];
      },
    };

    const app = createApp(db, deps);

    // 1. Start search run
    const createRes = await request(app).post('/api/searches').send({ query: 'MI50 32gb' });
    expect(createRes.status).toBe(201);
    const runId = createRes.body.run.id as string;

    // Wait briefly for async pipeline to finish
    let completedRun = createRes.body.run;
    for (let i = 0; i < 40; i++) {
      const poll = await request(app).get(`/api/searches/${runId}`);
      completedRun = poll.body.run;
      if (completedRun.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 25));
    }

    expect(completedRun.status).toBe('completed');
    expect(extractCalls).toBe(4);

    const verified = completedRun.results.filter((r: { bucket: string }) => r.bucket === 'verified');
    const rejected = completedRun.results.filter((r: { bucket: string }) => r.bucket === 'rejected');
    const unverified = completedRun.results.filter((r: { bucket: string }) => r.bucket === 'unverified');

    expect(verified).toHaveLength(2);
    expect(rejected).toHaveLength(1);
    expect(unverified).toHaveLength(1);

    // Cheapest verified must be eBay $540 + $20 = $560, ahead of AliExpress $719.49!
    expect(verified[0].store).toBe('eBay');
    expect(verified[0].verifiedTotalPrice).toBe(560);
    expect(verified[1].store).toBe('AliExpress');
    expect(verified[1].verifiedTotalPrice).toBe(719.49);
    expect(verified[1].priceDelta).toBeCloseTo(468.2, 2);

    // Fan shroud must be rejected
    expect(rejected[0].title).toContain('Fan Shroud');

    // Blocked store must be in unverified bucket
    expect(unverified[0].store).toBe('Blockedstore');

    // 2. Re-filter cached results to New only — should NOT call extract() again!
    const callsBeforeRefilter = extractCalls;
    const refilterRes = await request(app)
      .post(`/api/searches/${runId}/refilter`)
      .send({
        spec: {
          ...completedRun.spec,
          preferredCondition: 'new',
        },
      });

    expect(refilterRes.status).toBe(200);
    expect(extractCalls).toBe(callsBeforeRefilter);
    const verifiedAfter = refilterRes.body.run.results.filter(
      (r: { bucket: string }) => r.bucket === 'verified'
    );
    expect(verifiedAfter).toHaveLength(1);
    expect(verifiedAfter[0].store).toBe('AliExpress');

    // 3. Settings GET/PUT roundtrip with masked secret preview
    const putSettings = await request(app)
      .put('/api/settings')
      .send({ maxCandidates: 20, geminiApiKey: 'AIzaSyTestSecretKey1234' });
    expect(putSettings.status).toBe(200);
    expect(putSettings.body.maxCandidates).toBe(20);
    expect(putSettings.body.hasGeminiApiKey).toBe(true);
    expect(putSettings.body.geminiApiKeyPreview).toBe('AIza••••1234');
  });
});
