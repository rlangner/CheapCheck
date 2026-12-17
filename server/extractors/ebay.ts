import * as cheerio from 'cheerio';
import type { ExtractedPage, ListingCondition, VariantOption } from '../../shared/types.js';
import { parsePriceNumber } from '../utils.js';
import { withHeadlessPage } from './browser.js';
import {
  detectBlockOrCaptcha,
  detectConditionFromText,
  extractJsonLdFromHtml,
  fetchHtml,
} from './http.js';

function parseEbayMskuVariations(html: string): VariantOption[] {
  const variants: VariantOption[] = [];

  // eBay embeds MSKU variation maps in script JSON as "variationMap" / "variationsMap" or "menuItemMap"
  const varMapMatch = html.match(/"variationsMap"\s*:\s*(\{[\s\S]*?\})\s*,\s*"[a-zA-Z]/);
  if (varMapMatch) {
    try {
      const parsed = JSON.parse(varMapMatch[1]) as Record<string, Record<string, unknown>>;
      for (const [varId, info] of Object.entries(parsed)) {
        const traits = (info.traitValuesMap ?? {}) as Record<string, string | number>;
        const label = Object.entries(traits)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' | ');
        const price =
          parsePriceNumber((info.binModel as Record<string, unknown> | undefined)?.price) ??
          parsePriceNumber(info.price) ??
          parsePriceNumber(info.convertedPrice);
        const qty = Number(info.quantityAvailable ?? info.quantity ?? 1);
        const outOfStock = info.outOfStock === true || qty <= 0;

        variants.push({
          id: varId,
          label: label || `Variation ${varId}`,
          attributes: Object.fromEntries(Object.entries(traits).map(([k, v]) => [k, String(v)])),
          price,
          currency: 'USD',
          shippingPrice: null,
          inStock: !outOfStock,
        });
      }
    } catch {
      // Fall through to DOM/Playwright fallback
    }
  }

  return variants;
}

export function parseEbayHtml(html: string, url: string): ExtractedPage {
  const $ = cheerio.load(html);
  const jsonLd = extractJsonLdFromHtml(html, url);

  const title =
    $('h1.x-item-title__mainTitle span').first().text().trim() ||
    $('h1#itemTitle').text().replace(/^Details about\s+/i, '').trim() ||
    jsonLd?.title ||
    $('meta[property="og:title"]').attr('content')?.replace(/\s*\|\s*eBay$/i, '').trim() ||
    '';

  const bodySnippet = $('body').text().replace(/\s+/g, ' ').slice(0, 12000);

  // Condition detection
  const condText =
    $('.x-item-condition-text .ux-textspans').first().text().trim() ||
    $('[data-testid="x-item-condition-text"]').text().trim() ||
    $('#vi-itm-cond').text().trim() ||
    '';
  let condition: ListingCondition = detectConditionFromText(condText);
  if (condition === 'unknown' && jsonLd?.condition && jsonLd.condition !== 'unknown') {
    condition = jsonLd.condition;
  }
  if (condition === 'unknown') {
    condition = detectConditionFromText(title);
  }

  // Buy It Now vs Auction detection
  const hasPlaceBid =
    $('[data-testid="x-bid-action"], #bidBtn_btn').length > 0 ||
    /\bPlace\s+bid\b/i.test($('.x-bid-action, .vi-acc-del-range, [data-testid="x-bid-price"]').text());
  const hasBuyItNow =
    $('[data-testid="x-bin-action"], #binBtn_btn').length > 0 ||
    /\bBuy\s+It\s+Now\b/i.test($('.x-bin-action, [data-testid="x-bin-price"]').text());
  const isAuction = hasPlaceBid && !hasBuyItNow;

  // Price extraction (prefer Buy It Now price over bid price)
  const binPriceText =
    $('[data-testid="x-bin-price"] .ux-textspans').first().text().trim() ||
    $('.x-price-primary .ux-textspans').first().text().trim() ||
    $('#prcIsum').text().trim() ||
    '';
  const basePrice = parsePriceNumber(binPriceText) ?? jsonLd?.basePrice ?? null;

  // Shipping extraction
  const shipBlockText =
    $('.ux-labels-values--shipping .ux-labels-values__values').text().replace(/\s+/g, ' ').trim() ||
    $('[data-testid="x-shipping-cost"]').text().replace(/\s+/g, ' ').trim() ||
    $('#fshippingCost').text().trim() ||
    '';

  let shippingPrice: number | null = jsonLd?.shippingPrice ?? null;
  let shippingNote: string | undefined;
  if (/\bfree\b/i.test(shipBlockText)) {
    shippingPrice = 0;
    shippingNote = 'Free shipping';
  } else if (shipBlockText) {
    const parsedShip = parsePriceNumber(shipBlockText);
    if (parsedShip !== null) {
      shippingPrice = parsedShip;
      shippingNote = shipBlockText.slice(0, 80);
    }
  }

  // Stock status
  const endedOrOut =
    /\bthis listing has ended\b|\bout of stock\b|\bitem was sold\b/i.test(bodySnippet) ||
    jsonLd?.inStock === false;

  // Multi-variation detection
  const mskuVariants = parseEbayMskuVariations(html);
  const variants = mskuVariants.length > 0 ? mskuVariants : jsonLd?.variants ?? [];
  for (const v of variants) {
    if (v.shippingPrice === null && shippingPrice !== null) {
      v.shippingPrice = shippingPrice;
    }
  }

  const description =
    $('meta[name="description"]').attr('content')?.trim() || jsonLd?.description || title;

  return {
    url,
    finalUrl: url,
    store: 'eBay',
    extractor: 'ebay',
    status: 'ok',
    title,
    description,
    basePrice,
    currency: jsonLd?.currency || 'USD',
    shippingPrice,
    shippingNote,
    condition,
    isAuction,
    inStock: !endedOrOut,
    variants,
    extractedAt: new Date().toISOString(),
  };
}

export async function extractEbayPage(url: string): Promise<ExtractedPage> {
  const http = await fetchHtml(url);
  if (http.blocked) {
    return {
      url,
      finalUrl: http.finalUrl,
      store: 'eBay',
      extractor: 'ebay',
      status: 'blocked',
      blockReason: http.blockReason || 'eBay presented a verification check.',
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
    const parsed = parseEbayHtml(http.html, http.finalUrl);
    const hasVariationSelect =
      /x-msku__select-box|msku-sel-|Select:/i.test(http.html) && parsed.variants.length === 0;
    if (parsed.title && parsed.basePrice !== null && !hasVariationSelect) {
      return parsed;
    }
  }

  // Playwright fallback for multi-variation eBay dropdowns or JS-rendered prices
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
          store: 'eBay',
          extractor: 'ebay',
          status: 'blocked',
          blockReason: block.reason || 'eBay presented a verification check.',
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

      const parsed = parseEbayHtml(html, finalUrl);
      if (parsed.variants.length > 0) {
        return parsed;
      }

      // Inspect eBay variation select dropdowns if present
      const selectEl = page.locator('select.x-msku__select-box, select[id^="msku-sel-"]').first();
      if ((await selectEl.count().catch(() => 0)) > 0) {
        const optionMeta = await selectEl
          .locator('option')
          .evaluateAll((els) =>
            els.map((el) => ({
              value: (el as HTMLOptionElement).value,
              text: (el.textContent || '').trim(),
              disabled: (el as HTMLOptionElement).disabled,
            }))
          )
          .catch(() => []);

        const realOpts = optionMeta
          .filter((o) => o.value && o.value !== '-1' && !/^-\s*select/i.test(o.text))
          .slice(0, 15);

        const interactiveVariants: VariantOption[] = [];
        for (const opt of realOpts) {
          const isOosText = /out of stock|sold out/i.test(opt.text);
          if (!opt.disabled && !isOosText) {
            await selectEl.selectOption(opt.value).catch(() => {});
            await page.waitForTimeout(400);
          }
          const priceTxt =
            (await page
              .locator('[data-testid="x-bin-price"] .ux-textspans, .x-price-primary .ux-textspans')
              .first()
              .textContent()
              .catch(() => '')) || '';
          interactiveVariants.push({
            id: `ebay-opt-${opt.value}`,
            label: opt.text.replace(/\[out of stock\]/i, '').trim(),
            attributes: {},
            price: parsePriceNumber(priceTxt),
            currency: parsed.currency,
            shippingPrice: parsed.shippingPrice,
            inStock: !opt.disabled && !isOosText,
          });
        }

        if (interactiveVariants.length > 0) {
          parsed.variants = interactiveVariants;
        }
      }

      return parsed;
    });
  } catch (err) {
    return {
      url,
      finalUrl: url,
      store: 'eBay',
      extractor: 'ebay',
      status: 'error',
      blockReason: `eBay extraction error: ${(err as Error).message}`,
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
