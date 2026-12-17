import * as cheerio from 'cheerio';
import type { ExtractedPage, VariantOption } from '../../shared/types.js';
import { parsePriceNumber } from '../utils.js';
import { withHeadlessPage } from './browser.js';
import { detectBlockOrCaptcha, detectConditionFromText, fetchHtml } from './http.js';

interface AliSkuPropertyValue {
  propertyValueId?: number | string;
  propertyValueIdLong?: number | string;
  propertyValueDisplayName?: string;
  propertyValueName?: string;
  skuPropertyTips?: string;
}

interface AliSkuProperty {
  skuPropertyId?: number | string;
  skuPropertyName?: string;
  skuPropertyValues?: AliSkuPropertyValue[];
}

interface AliSkuPriceEntry {
  skuId?: number | string;
  skuIdStr?: string;
  skuAttr?: string;
  skuPropIds?: string;
  salable?: boolean;
  skuVal?: {
    availQuantity?: number;
    inventory?: number;
    skuAmount?: { value?: number; formatedAmount?: string; currency?: string };
    skuActivityAmount?: { value?: number; formatedAmount?: string; currency?: string };
    actSkuCalPrice?: string;
    skuCalPrice?: string;
  };
}

/**
 * Extracts balanced JSON object following a marker like `data:` or `window.runParams =`
 */
function extractBalancedJson(source: string, markerRegex: RegExp): Record<string, unknown> | null {
  const match = markerRegex.exec(source);
  if (!match) return null;
  const startIdx = source.indexOf('{', match.index + match[0].length - 1);
  if (startIdx < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = startIdx; i < Math.min(source.length, startIdx + 800000); i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx < 0) return null;
  try {
    return JSON.parse(source.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function parseAliExpressRunParams(
  rawObj: Record<string, unknown> | null,
  url: string,
  fallbackTitle = ''
): Partial<ExtractedPage> | null {
  if (!rawObj) return null;
  const data =
    rawObj.data && typeof rawObj.data === 'object'
      ? (rawObj.data as Record<string, unknown>)
      : rawObj;

  const productInfo = (data.productInfoComponent ?? data.titleModule ?? {}) as Record<string, unknown>;
  const skuComp = (data.skuComponent ?? data.skuModule ?? {}) as Record<string, unknown>;
  const priceComp = (data.priceComponent ?? data.priceModule ?? {}) as Record<string, unknown>;
  const shippingComp = (data.shippingComponent ?? data.shippingModule ?? {}) as Record<string, unknown>;

  const title =
    (typeof productInfo.subject === 'string' && productInfo.subject.trim()) ||
    (typeof data.subject === 'string' && data.subject.trim()) ||
    fallbackTitle;

  const propList = (skuComp.productSKUPropertyList ?? []) as AliSkuProperty[];
  const priceList = (priceComp.skuPriceList ?? skuComp.skuPriceList ?? []) as AliSkuPriceEntry[];

  // Build map: propertyValueId -> { propName, valueName }
  const propValueMap = new Map<string, { propName: string; valueName: string }>();
  for (const prop of propList) {
    const propName = prop.skuPropertyName?.trim() || 'Option';
    for (const val of prop.skuPropertyValues ?? []) {
      const valueName =
        val.propertyValueDisplayName?.trim() ||
        val.propertyValueName?.trim() ||
        val.skuPropertyTips?.trim() ||
        '';
      if (!valueName) continue;
      if (val.propertyValueId !== undefined) {
        propValueMap.set(String(val.propertyValueId), { propName, valueName });
      }
      if (val.propertyValueIdLong !== undefined) {
        propValueMap.set(String(val.propertyValueIdLong), { propName, valueName });
      }
      if (prop.skuPropertyId !== undefined && val.propertyValueId !== undefined) {
        propValueMap.set(`${prop.skuPropertyId}:${val.propertyValueId}`, { propName, valueName });
      }
    }
  }

  // Extract shipping if available
  let shippingPrice: number | null = null;
  let shippingNote: string | undefined;
  const shipStr = JSON.stringify(shippingComp);
  if (/free\s+shipping/i.test(shipStr)) {
    shippingPrice = 0;
    shippingNote = 'Free shipping';
  } else {
    const feeMatch = shipStr.match(/"(?:freightAmount|shippingFee|amount)"\s*:\s*\{[^}]*"value"\s*:\s*([0-9.]+)/i);
    if (feeMatch) {
      shippingPrice = parsePriceNumber(feeMatch[1]);
    }
  }

  const variants: VariantOption[] = [];
  for (let i = 0; i < priceList.length; i++) {
    const entry = priceList[i];
    const skuVal = entry.skuVal;
    if (!skuVal) continue;

    const activityPrice =
      parsePriceNumber(skuVal.skuActivityAmount?.value) ??
      parsePriceNumber(skuVal.actSkuCalPrice) ??
      parsePriceNumber(skuVal.skuActivityAmount?.formatedAmount);
    const regularPrice =
      parsePriceNumber(skuVal.skuAmount?.value) ??
      parsePriceNumber(skuVal.skuCalPrice) ??
      parsePriceNumber(skuVal.skuAmount?.formatedAmount);
    const price = activityPrice ?? regularPrice;
    const currency =
      skuVal.skuActivityAmount?.currency || skuVal.skuAmount?.currency || 'USD';

    const qty = skuVal.availQuantity ?? skuVal.inventory;
    const inStock = entry.salable !== false && (typeof qty === 'number' ? qty > 0 : true);

    // Resolve human-readable label from skuPropIds or skuAttr
    const attrs: Record<string, string> = {};
    const labelParts: string[] = [];

    if (entry.skuAttr) {
      for (const segment of entry.skuAttr.split(';')) {
        const [pair, hashLabel] = segment.split('#');
        const cleanedHash = hashLabel?.trim();
        const mapped = propValueMap.get(pair) ?? propValueMap.get(pair.split(':')[1] || '');
        if (mapped) {
          attrs[mapped.propName] = cleanedHash || mapped.valueName;
          labelParts.push(`${mapped.propName}: ${cleanedHash || mapped.valueName}`);
        } else if (cleanedHash) {
          labelParts.push(cleanedHash);
        }
      }
    } else if (entry.skuPropIds) {
      for (const idPart of entry.skuPropIds.split(',')) {
        const mapped = propValueMap.get(idPart.trim());
        if (mapped) {
          attrs[mapped.propName] = mapped.valueName;
          labelParts.push(`${mapped.propName}: ${mapped.valueName}`);
        }
      }
    }

    const label = labelParts.length > 0 ? labelParts.join(' | ') : `SKU ${entry.skuIdStr || entry.skuId || i + 1}`;
    variants.push({
      id: String(entry.skuIdStr || entry.skuId || `ali-sku-${i}`),
      label,
      attributes: attrs,
      price,
      currency,
      shippingPrice,
      inStock,
    });
  }

  if (!title && variants.length === 0) return null;

  const inStockPrices = variants.filter((v) => v.inStock && v.price !== null).map((v) => v.price as number);
  const basePrice =
    inStockPrices.length > 0
      ? Math.min(...inStockPrices)
      : parsePriceNumber(
          (priceComp.origPrice as Record<string, unknown> | undefined)?.minAmount
        );

  return {
    url,
    finalUrl: url,
    store: 'AliExpress',
    extractor: 'aliexpress',
    status: 'ok',
    title,
    description: title,
    basePrice,
    currency: variants[0]?.currency || 'USD',
    shippingPrice,
    shippingNote,
    condition: detectConditionFromText(title),
    isAuction: false,
    inStock: variants.length === 0 ? true : variants.some((v) => v.inStock),
    variants,
    extractedAt: new Date().toISOString(),
  };
}

export function parseAliExpressHtml(html: string, url: string, runParamsObj?: unknown): ExtractedPage | null {
  const $ = cheerio.load(html);
  const metaTitle =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('h1').first().text().trim() ||
    $('title').text().replace(/\s*-\s*AliExpress.*$/i, '').trim();

  // 1. Prefer evaluated window.runParams if passed from browser
  if (runParamsObj && typeof runParamsObj === 'object') {
    const parsed = parseAliExpressRunParams(runParamsObj as Record<string, unknown>, url, metaTitle);
    if (parsed && (parsed.variants?.length || parsed.basePrice !== null)) {
      return parsed as ExtractedPage;
    }
  }

  // 2. Try parsing inline runParams / data JSON from HTML scripts
  const embedded =
    extractBalancedJson(html, /window\.runParams\s*=\s*\{/) ??
    extractBalancedJson(html, /"skuPriceList"\s*:\s*\[[\s\S]{0,10}/) ??
    extractBalancedJson(html, /data\s*:\s*\{\s*"(?:productInfoComponent|skuComponent|priceComponent)"/);

  if (embedded) {
    const parsed = parseAliExpressRunParams(embedded, url, metaTitle);
    if (parsed && (parsed.variants?.length || parsed.basePrice !== null)) {
      return parsed as ExtractedPage;
    }
  }

  // 3. Fallback: read currently visible DOM price/title (useful for visible-browser capture after user clicked a variant)
  const priceText =
    $('[class*="price--currentPriceText"], [class*="product-price-value"], .es--wrap--erdmPRe, [data-pl="product-price"]')
      .first()
      .text()
      .trim() ||
    $('meta[property="product:price:amount"]').attr('content') ||
    '';

  const visiblePrice = parsePriceNumber(priceText);
  const selectedVariantLabels: string[] = [];
  $('[class*="sku-item--selected"], [class*="sku-item--title"] span').each((_, el) => {
    const t = $(el).text().trim();
    if (t && t.length < 120) selectedVariantLabels.push(t);
  });

  if (metaTitle && visiblePrice !== null) {
    const shipText = $('[class*="dynamic-shipping"], [class*="shipping"]').first().text().trim();
    let shippingPrice: number | null = null;
    if (/free\s+shipping/i.test(shipText)) {
      shippingPrice = 0;
    } else {
      const m = shipText.match(/\$\s?\d+(?:\.\d{1,2})?/);
      if (m) shippingPrice = parsePriceNumber(m[0]);
    }

    const variants: VariantOption[] =
      selectedVariantLabels.length > 0
        ? [
            {
              id: 'ali-selected-dom',
              label: selectedVariantLabels.join(' | '),
              attributes: {},
              price: visiblePrice,
              currency: 'USD',
              shippingPrice,
              inStock: !/sold\s+out|out\s+of\s+stock|unavailable/i.test($('body').text().slice(0, 5000)),
            },
          ]
        : [];

    return {
      url,
      finalUrl: url,
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'ok',
      title: metaTitle,
      description: metaTitle,
      basePrice: visiblePrice,
      currency: 'USD',
      shippingPrice,
      shippingNote: shippingPrice === 0 ? 'Free shipping' : undefined,
      condition: detectConditionFromText(metaTitle),
      isAuction: false,
      inStock: true,
      variants,
      extractedAt: new Date().toISOString(),
    };
  }

  return null;
}

export async function extractAliExpressPage(url: string): Promise<ExtractedPage> {
  // Stage 1: Fast HTTP fetch
  const http = await fetchHtml(url);
  if (http.blocked) {
    return {
      url,
      finalUrl: http.finalUrl,
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'blocked',
      blockReason: http.blockReason || 'AliExpress presented a verification or login gate.',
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
    const parsed = parseAliExpressHtml(http.html, http.finalUrl);
    if (parsed && parsed.variants.length > 0) {
      return parsed;
    }
  }

  // Stage 2: Playwright headless fallback (reads window.runParams or clicks SKU options)
  try {
    return await withHeadlessPage(async (page) => {
      const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(2000);
      const finalUrl = page.url();
      const html = await page.content();
      const block = detectBlockOrCaptcha(html, finalUrl, resp?.status() ?? 200);
      if (block.blocked) {
        return {
          url,
          finalUrl,
          store: 'AliExpress',
          extractor: 'aliexpress',
          status: 'blocked',
          blockReason: block.reason || 'AliExpress presented a verification or login gate.',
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

      const runParams = await page
        .evaluate(() => (window as unknown as Record<string, unknown>).runParams ?? null)
        .catch(() => null);

      const parsedFromRunParams = parseAliExpressHtml(html, finalUrl, runParams);
      if (parsedFromRunParams && parsedFromRunParams.variants.length > 0) {
        return parsedFromRunParams;
      }

      // Interactive fallback: click each SKU option element on the page and record live price
      const title =
        (await page.locator('h1').first().textContent().catch(() => ''))?.trim() ||
        (await page.title().catch(() => '')).replace(/\s*-\s*AliExpress.*$/i, '').trim();

      const skuButtons = page.locator(
        '[class*="sku-item--text"], [class*="sku-item--image"], [data-sku-col]'
      );
      const count = Math.min(await skuButtons.count().catch(() => 0), 15);
      const clickedVariants: VariantOption[] = [];

      for (let i = 0; i < count; i++) {
        const btn = skuButtons.nth(i);
        const label =
          (await btn.getAttribute('title').catch(() => null)) ||
          (await btn.locator('img').first().getAttribute('alt').catch(() => null)) ||
          (await btn.textContent().catch(() => ''))?.trim() ||
          `Option ${i + 1}`;

        const cls = (await btn.getAttribute('class').catch(() => '')) || '';
        const isDisabled = /disabled|soldout/i.test(cls);

        if (!isDisabled) {
          await btn.click({ timeout: 2500 }).catch(() => {});
          await page.waitForTimeout(350);
        }

        const priceText =
          (await page
            .locator('[class*="price--currentPriceText"], [class*="product-price-value"]')
            .first()
            .textContent()
            .catch(() => '')) || '';
        const price = parsePriceNumber(priceText);

        clickedVariants.push({
          id: `ali-dom-${i}`,
          label: label.trim(),
          attributes: {},
          price,
          currency: 'USD',
          shippingPrice: null,
          inStock: !isDisabled,
        });
      }

      if (clickedVariants.length > 0) {
        const inStockPrices = clickedVariants
          .filter((v) => v.inStock && v.price !== null)
          .map((v) => v.price as number);
        return {
          url,
          finalUrl,
          store: 'AliExpress',
          extractor: 'aliexpress',
          status: 'ok',
          title,
          description: title,
          basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : null,
          currency: 'USD',
          shippingPrice: null,
          condition: detectConditionFromText(title),
          isAuction: false,
          inStock: inStockPrices.length > 0,
          variants: clickedVariants,
          extractedAt: new Date().toISOString(),
        };
      }

      if (parsedFromRunParams) {
        return parsedFromRunParams;
      }

      return {
        url,
        finalUrl,
        store: 'AliExpress',
        extractor: 'aliexpress',
        status: 'blocked',
        blockReason: 'Could not extract AliExpress SKU pricing automatically (page may require login or manual verification).',
        title,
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
    });
  } catch (err) {
    return {
      url,
      finalUrl: url,
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'error',
      blockReason: `AliExpress extraction error: ${(err as Error).message}`,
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
