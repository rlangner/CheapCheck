import * as cheerio from 'cheerio';
import type { ExtractedPage, VariantOption } from '../../shared/types.js';
import { extractStoreName, parsePriceNumber } from '../utils.js';
import { withHeadlessPage } from './browser.js';
import {
  detectBlockOrCaptcha,
  detectConditionFromText,
  extractJsonLdFromHtml,
  fetchHtml,
  tryExtractShopifyJson,
} from './http.js';

export function parseGenericHtml(html: string, url: string): ExtractedPage {
  const jsonLd = extractJsonLdFromHtml(html, url);
  const $ = cheerio.load(html);

  const title =
    jsonLd?.title ||
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    $('title').text().trim() ||
    '';

  const description =
    jsonLd?.description ||
    $('meta[name="description"]').attr('content')?.trim() ||
    $('meta[property="og:description"]').attr('content')?.trim() ||
    '';

  const metaPrice =
    parsePriceNumber($('meta[property="product:price:amount"]').attr('content')) ??
    parsePriceNumber($('meta[property="og:price:amount"]').attr('content')) ??
    parsePriceNumber($('[itemprop="price"]').attr('content') || $('[itemprop="price"]').first().text());

  let basePrice = jsonLd?.basePrice ?? metaPrice;

  if (basePrice === null) {
    const priceCandidates = $(
      '[class*="product-price"], [class*="sale-price"], [id*="priceblock"], .price, [data-testid*="price"]'
    );
    priceCandidates.each((_, el) => {
      if (basePrice !== null) return;
      const p = parsePriceNumber($(el).text());
      if (p !== null && p > 0) basePrice = p;
    });
  }

  const bodySample = $('body').text().replace(/\s+/g, ' ').slice(0, 6000);
  const outOfStock =
    jsonLd?.inStock === false ||
    /\bout\s+of\s+stock\b|\bsold\s+out\b|\bcurrently\s+unavailable\b/i.test(
      $('[class*="availability"], [class*="stock"], #availability').text()
    );

  let shippingPrice = jsonLd?.shippingPrice ?? null;
  let shippingNote: string | undefined;
  const shipText = $('[class*="shipping"], [data-testid*="shipping"]').first().text().trim();
  if (shippingPrice === null && shipText) {
    if (/free\s+shipping/i.test(shipText)) {
      shippingPrice = 0;
      shippingNote = 'Free shipping';
    } else {
      const m = shipText.match(/\$\s?\d+(?:\.\d{1,2})?/);
      if (m) shippingPrice = parsePriceNumber(m[0]);
    }
  }

  const condition =
    jsonLd?.condition && jsonLd.condition !== 'unknown'
      ? jsonLd.condition
      : detectConditionFromText(`${title} ${description.slice(0, 300)} ${bodySample.slice(0, 500)}`);

  return {
    url,
    finalUrl: url,
    store: extractStoreName(url),
    extractor: jsonLd ? 'jsonld' : 'http-generic',
    status: 'ok',
    title,
    description: description.slice(0, 1500),
    basePrice,
    currency: jsonLd?.currency || 'USD',
    shippingPrice,
    shippingNote,
    condition,
    isAuction: false,
    inStock: !outOfStock,
    variants: jsonLd?.variants ?? [],
    extractedAt: new Date().toISOString(),
  };
}

export async function extractGenericPage(url: string): Promise<ExtractedPage> {
  // 1. Try fast Shopify product JSON
  const shopify = await tryExtractShopifyJson(url);
  if (shopify) return shopify;

  // 2. Fast HTTP + JSON-LD / Meta / DOM extraction
  const http = await fetchHtml(url);
  if (http.blocked) {
    return {
      url,
      finalUrl: http.finalUrl,
      store: extractStoreName(url),
      extractor: 'http-generic',
      status: 'blocked',
      blockReason: http.blockReason || 'Storefront blocked automated access.',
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
    };
  }

  if (http.ok && http.html) {
    const parsed = parseGenericHtml(http.html, http.finalUrl);
    if (parsed.title && (parsed.basePrice !== null || parsed.variants.length > 0)) {
      return parsed;
    }
  }

  // 3. Playwright headless fallback for JS-rendered storefronts
  try {
    return await withHeadlessPage(async (page) => {
      const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1500);
      const finalUrl = page.url();
      const html = await page.content();
      const block = detectBlockOrCaptcha(html, finalUrl, resp?.status() ?? 200);
      if (block.blocked) {
        return {
          url,
          finalUrl,
          store: extractStoreName(finalUrl),
          extractor: 'playwright-generic',
          status: 'blocked',
          blockReason: block.reason || 'Storefront presented a verification challenge.',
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
        };
      }

      const parsed = parseGenericHtml(html, finalUrl);
      parsed.extractor = 'playwright-generic';

      // If there's a visible variant <select> on the page and we didn't get variants yet, probe it
      if (parsed.variants.length === 0) {
        const variantSelect = page
          .locator('select[name*="variant" i], select[name*="option" i], select[id*="option" i]')
          .first();
        if ((await variantSelect.count().catch(() => 0)) > 0) {
          const opts = await variantSelect
            .locator('option')
            .evaluateAll((els) =>
              els.map((el) => ({
                value: (el as HTMLOptionElement).value,
                text: (el.textContent || '').trim(),
                disabled: (el as HTMLOptionElement).disabled,
              }))
            )
            .catch(() => []);

          const usable = opts.filter((o) => o.value && !/^select/i.test(o.text)).slice(0, 12);
          const variants: VariantOption[] = [];
          for (const opt of usable) {
            if (!opt.disabled) {
              await variantSelect.selectOption(opt.value).catch(() => {});
              await page.waitForTimeout(300);
            }
            const updatedHtml = await page.content();
            const updated = parseGenericHtml(updatedHtml, finalUrl);
            variants.push({
              id: `gen-opt-${opt.value}`,
              label: opt.text,
              attributes: {},
              price: updated.basePrice,
              currency: updated.currency,
              shippingPrice: updated.shippingPrice,
              inStock: !opt.disabled && updated.inStock,
            });
          }
          if (variants.length > 0) {
            parsed.variants = variants;
          }
        }
      }

      return parsed;
    });
  } catch (err) {
    return {
      url,
      finalUrl: url,
      store: extractStoreName(url),
      extractor: 'playwright-generic',
      status: 'error',
      blockReason: `Extraction error: ${(err as Error).message}`,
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
    };
  }
}
