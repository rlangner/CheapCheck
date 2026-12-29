import {
  detectConditionFromText,
  extractStoreName,
  parsePriceNumber,
} from '../matcher.js';
import type { ExtractedProductPage, ListingCondition, VariantOption } from '../types.js';
import { fetchPageText } from './gm.js';

export function detectHtmlBlockOrCaptcha(
  html: string,
  finalUrl: string,
  statusCode = 200
): { blocked: boolean; reason?: string } {
  const lowerUrl = finalUrl.toLowerCase();
  const sample = html.slice(0, 60000).toLowerCase();

  if (statusCode === 403 || statusCode === 429) {
    return { blocked: true, reason: `Site limited automated fetch (HTTP ${statusCode}) — tap to check.` };
  }

  if (
    lowerUrl.includes('/punish') ||
    lowerUrl.includes('login.aliexpress') ||
    lowerUrl.includes('passport.aliexpress') ||
    lowerUrl.includes('splashui/challenge') ||
    lowerUrl.includes('validatecaptcha') ||
    lowerUrl.includes('/captcha')
  ) {
    return { blocked: true, reason: 'Site requires verification or login — tap to check.' };
  }

  const hasProductSchema =
    sample.includes('"@type":"product"') ||
    sample.includes('"@type": "product"') ||
    (html.includes('x-item-title__mainTitle') && html.includes('x-price-primary'));

  const markers: Array<[RegExp, string]> = [
    [/just a moment\.\.\.|cf-browser-verification|challenge-platform/i, 'Cloudflare check shown — tap to check.'],
    [/pardon our interruption/i, 'eBay verification check — tap to check.'],
    [/baxia-dialog|nc_1_n1z|slide to verify|unusual traffic from your network/i, 'Anti-bot check shown — tap to check.'],
    [/enter the characters you see below|type the characters you see/i, 'CAPTCHA shown — tap to check.'],
    [/g-recaptcha|h-captcha|cf-turnstile/i, 'CAPTCHA gate shown — tap to check.'],
  ];

  for (const [rx, reason] of markers) {
    if (rx.test(sample)) {
      if (reason.includes('CAPTCHA gate') && hasProductSchema && html.length > 35000) {
        continue;
      }
      return { blocked: true, reason };
    }
  }

  return { blocked: false };
}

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
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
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

function extractBalancedJsonArray(source: string, markerRegex: RegExp): unknown[] | null {
  const match = markerRegex.exec(source);
  if (!match) return null;
  const startIdx = source.indexOf('[', match.index + match[0].length - 1);
  if (startIdx < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = startIdx; i < Math.min(source.length, startIdx + 400000); i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx < 0) return null;
  try {
    const parsed = JSON.parse(source.slice(startIdx, endIdx + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stripTags(htmlFragment: string): string {
  return htmlFragment
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, attrName: string, attrVal: string): string {
  const re1 = new RegExp(
    `<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrVal}["']`,
    'i'
  );
  return (html.match(re1)?.[1] || html.match(re2)?.[1] || '').trim();
}

function extractTitleTag(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripTags(m[1]) : '';
}

function extractScriptBlocksByType(html: string, mimeType: string): string[] {
  const out: string[] = [];
  const re = new RegExp(
    `<script[^>]+type=["']${mimeType}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    'gi'
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[1]?.trim()) out.push(m[1].trim());
  }
  return out;
}

function parseDocIfBrowser(html: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  try {
    return new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return null;
  }
}

function extractBalancedArrayByKey(source: string, keyName: string): unknown[] | null {
  const re = new RegExp(`"${keyName}"\\s*:\\s*\\[`);
  const match = re.exec(source);
  if (!match) return null;
  const startIdx = source.indexOf('[', match.index + match[0].length - 1);
  if (startIdx < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < Math.min(source.length, startIdx + 600000); i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(startIdx, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseAliExpressFetchedHtml(html: string, url: string): ExtractedProductPage | null {
  const now = new Date().toISOString();
  const doc = parseDocIfBrowser(html);
  const metaTitle =
    extractMetaContent(html, 'property', 'og:title') ||
    doc?.querySelector('h1')?.textContent?.trim() ||
    extractTitleTag(html).replace(/\s*-\s*AliExpress.*$/i, '').trim();

  const rawRunParams =
    extractBalancedJson(html, /window\.runParams\s*=\s*\{/) ??
    extractBalancedJson(html, /DCData\s*=\s*\{/) ??
    extractBalancedJson(html, /__INIT_DATA__\s*=\s*\{/) ??
    extractBalancedJson(
      html,
      /data\s*:\s*\{\s*"(?:productInfoComponent|skuComponent|priceComponent|actionModule)"/
    );

  // Extract property & price arrays either from wrapper object OR directly anywhere in HTML scripts
  const dataObj =
    rawRunParams && rawRunParams.data && typeof rawRunParams.data === 'object'
      ? (rawRunParams.data as Record<string, unknown>)
      : rawRunParams;
  const productInfo = ((dataObj?.productInfoComponent ?? dataObj?.titleModule ?? {}) as Record<
    string,
    unknown
  >);
  const skuComp = ((dataObj?.skuComponent ?? dataObj?.skuModule ?? {}) as Record<string, unknown>);
  const priceComp = ((dataObj?.priceComponent ?? dataObj?.priceModule ?? {}) as Record<
    string,
    unknown
  >);
  const shipComp = ((dataObj?.shippingComponent ?? dataObj?.shippingModule ?? {}) as Record<
    string,
    unknown
  >);

  const propList = ((skuComp.productSKUPropertyList as unknown[] | undefined) ??
    extractBalancedArrayByKey(html, 'productSKUPropertyList') ??
    []) as Array<{
    skuPropertyId?: number | string;
    skuPropertyName?: string;
    skuPropertyValues?: Array<{
      propertyValueId?: number | string;
      propertyValueIdLong?: number | string;
      propertyValueDisplayName?: string;
      propertyValueName?: string;
      skuPropertyTips?: string;
    }>;
  }>;

  const priceList = ((priceComp.skuPriceList as unknown[] | undefined) ??
    (skuComp.skuPriceList as unknown[] | undefined) ??
    extractBalancedArrayByKey(html, 'skuPriceList') ??
    []) as Array<{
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
  }>;

  if (priceList.length > 0) {
    const title =
      (typeof productInfo.subject === 'string' && productInfo.subject.trim()) ||
      (typeof dataObj?.subject === 'string' && dataObj.subject.trim()) ||
      metaTitle;

    const propMap = new Map<string, { propName: string; valueName: string }>();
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
          propMap.set(String(val.propertyValueId), { propName, valueName });
        }
        if (val.propertyValueIdLong !== undefined) {
          propMap.set(String(val.propertyValueIdLong), { propName, valueName });
        }
        if (prop.skuPropertyId !== undefined && val.propertyValueId !== undefined) {
          propMap.set(`${prop.skuPropertyId}:${val.propertyValueId}`, { propName, valueName });
        }
      }
    }

    let shippingPrice: number | null = null;
    let shippingNote: string | undefined;
    const shipJson = JSON.stringify(shipComp);
    if (/free\s+shipping/i.test(shipJson)) {
      shippingPrice = 0;
      shippingNote = 'Free shipping';
    } else {
      const feeMatch = shipJson.match(
        /"(?:freightAmount|shippingFee|amount)"\s*:\s*\{[^}]*"value"\s*:\s*([0-9.]+)/i
      );
      if (feeMatch) shippingPrice = parsePriceNumber(feeMatch[1]);
    }

    const variants: VariantOption[] = [];
    for (let i = 0; i < priceList.length; i++) {
      const entry = priceList[i];
      const skuVal = entry.skuVal;
      if (!skuVal) continue;
      const price =
        parsePriceNumber(skuVal.skuActivityAmount?.value) ??
        parsePriceNumber(skuVal.actSkuCalPrice) ??
        parsePriceNumber(skuVal.skuActivityAmount?.formatedAmount) ??
        parsePriceNumber(skuVal.skuAmount?.value) ??
        parsePriceNumber(skuVal.skuCalPrice) ??
        parsePriceNumber(skuVal.skuAmount?.formatedAmount);
      const currency = skuVal.skuActivityAmount?.currency || skuVal.skuAmount?.currency || 'USD';
      const qty = skuVal.availQuantity ?? skuVal.inventory;
      const inStock = entry.salable !== false && (typeof qty === 'number' ? qty > 0 : true);

      const attrs: Record<string, string> = {};
      const labelParts: string[] = [];
      if (entry.skuAttr) {
        for (const seg of entry.skuAttr.split(';')) {
          const [pair, hashLabel] = seg.split('#');
          const mapped = propMap.get(pair) ?? propMap.get(pair.split(':')[1] || '');
          const cleanHash = hashLabel?.trim();
          if (mapped) {
            attrs[mapped.propName] = cleanHash || mapped.valueName;
            labelParts.push(`${mapped.propName}: ${cleanHash || mapped.valueName}`);
          } else if (cleanHash) {
            labelParts.push(cleanHash);
          }
        }
      } else if (entry.skuPropIds) {
        for (const idPart of entry.skuPropIds.split(',')) {
          const mapped = propMap.get(idPart.trim());
          if (mapped) {
            attrs[mapped.propName] = mapped.valueName;
            labelParts.push(`${mapped.propName}: ${mapped.valueName}`);
          }
        }
      }

      variants.push({
        id: String(entry.skuIdStr || entry.skuId || `ali-${i}`),
        label: labelParts.length > 0 ? labelParts.join(' | ') : `SKU ${i + 1}`,
        attributes: attrs,
        price,
        currency,
        shippingPrice,
        inStock,
      });
    }

    if (variants.length > 0) {
      const inStockPrices = variants
        .filter((v) => v.inStock && v.price !== null)
        .map((v) => v.price as number);
      return {
        url,
        finalUrl: url,
        store: 'AliExpress',
        extractor: 'aliexpress',
        status: 'ok',
        title,
        description: title,
        basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : null,
        currency: variants[0]?.currency || 'USD',
        shippingPrice,
        shippingNote,
        condition: detectConditionFromText(title),
        isAuction: false,
        inStock: variants.some((v) => v.inStock),
        variants,
        extractedAt: now,
      };
    }
  }

  return null;
}

export function parseFacebookFetchedHtml(html: string, url: string): ExtractedProductPage | null {
  const now = new Date().toISOString();
  const itemId = url.match(/\/marketplace\/item\/(\d+)/i)?.[1] || '';

  const scripts = extractScriptBlocksByType(html, 'application/json');
  let relayHit: {
    title?: string;
    price?: number | null;
    description?: string;
    isSold?: boolean;
    isPending?: boolean;
    condition?: string;
  } | null = null;

  const walk = (node: unknown, depth: number): typeof relayHit => {
    if (!node || typeof node !== 'object' || depth > 22) return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = walk(item, depth + 1);
        if (found) return found;
      }
      return null;
    }
    const rec = node as Record<string, unknown>;
    if (typeof rec.marketplace_listing_title === 'string' && rec.marketplace_listing_title.trim()) {
      const recId = String(rec.id ?? rec.listing_id ?? '');
      const lp = rec.listing_price as Record<string, unknown> | undefined;
      const fp = rec.formatted_price as Record<string, unknown> | undefined;
      const rd = rec.redacted_description as Record<string, unknown> | undefined;
      const cand = {
        title: rec.marketplace_listing_title.trim(),
        price:
          parsePriceNumber(lp?.amount) ??
          parsePriceNumber(lp?.formatted_amount) ??
          parsePriceNumber(fp?.text) ??
          null,
        description: typeof rd?.text === 'string' ? rd.text.trim() : undefined,
        isSold: rec.is_sold === true,
        isPending: rec.is_pending === true,
        condition: typeof rec.condition === 'string' ? rec.condition : undefined,
      };
      if (itemId && recId === itemId) return cand;
      if (!relayHit) relayHit = cand;
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') {
        const found = walk(val, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };

  for (const raw of scripts) {
    if (!raw.includes('marketplace_listing_title')) continue;
    try {
      const exact = walk(JSON.parse(raw), 0);
      if (exact) {
        relayHit = exact;
        break;
      }
    } catch {
      // ignore
    }
  }

  if (!relayHit?.title) return null;

  return {
    url,
    finalUrl: url,
    store: 'Facebook Marketplace',
    extractor: 'facebook',
    status: 'ok',
    title: relayHit.title,
    description: relayHit.description || relayHit.title,
    specsText: relayHit.condition ? `Condition: ${relayHit.condition}` : undefined,
    basePrice: relayHit.price ?? null,
    currency: 'USD',
    shippingPrice: null,
    condition: detectConditionFromText(`${relayHit.condition || ''} ${relayHit.title}`),
    isAuction: false,
    inStock: !(relayHit.isSold || relayHit.isPending),
    variants: [],
    extractedAt: now,
  };
}

export function parseJsonLdFromHtml(html: string): {
  title: string;
  description: string;
  price: number | null;
  currency: string;
  inStock: boolean;
  condition: ListingCondition;
  variants: VariantOption[];
} {
  const variants: VariantOption[] = [];
  let title = '';
  let description = '';
  let price: number | null = null;
  let currency = 'USD';
  let inStock = true;
  let condition: ListingCondition = 'unknown';

  const scripts = extractScriptBlocksByType(html, 'application/ld\\+json');
  for (const raw of scripts) {
    try {
      const parsed = JSON.parse(raw);
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
        const t = node['@type'];
        const isProd =
          t === 'Product' ||
          t === 'ProductGroup' ||
          (Array.isArray(t) && (t.includes('Product') || t.includes('ProductGroup')));
        if (!isProd) continue;

        if (typeof node.name === 'string' && !title) title = node.name.trim();
        if (typeof node.description === 'string' && !description) {
          description = node.description.trim();
        }
        if (typeof node.itemCondition === 'string') {
          const c = detectConditionFromText(node.itemCondition);
          if (c !== 'unknown') condition = c;
        }
        if (Array.isArray(node.hasVariant)) {
          node.hasVariant.forEach((v: Record<string, unknown>, idx: number) => {
            const offer = Array.isArray(v.offers) ? v.offers[0] : v.offers;
            const p = parsePriceNumber(offer?.price ?? offer?.lowPrice);
            const avail = String(offer?.availability ?? '');
            variants.push({
              id: String(v.sku || `ld-${idx}`),
              label: String(v.name || v.model || `Variant ${idx + 1}`),
              attributes: {},
              price: p,
              currency: String(offer?.priceCurrency || 'USD'),
              shippingPrice: null,
              inStock: !/outofstock|soldout/i.test(avail),
            });
          });
        }
        const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        if (offer && typeof offer === 'object') {
          const p = parsePriceNumber(offer.price ?? offer.lowPrice);
          if (p !== null && price === null) price = p;
          if (typeof offer.priceCurrency === 'string') currency = offer.priceCurrency;
          if (/outofstock|soldout/i.test(String(offer.availability ?? ''))) inStock = false;
          if (typeof offer.itemCondition === 'string' && condition === 'unknown') {
            condition = detectConditionFromText(offer.itemCondition);
          }
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }

  return { title, description, price, currency, inStock, condition, variants };
}

function extractEbayPriceFromNode(node: unknown): number | null {
  if (node === null || node === undefined) return null;
  if (typeof node === 'number' || typeof node === 'string') return parsePriceNumber(node);
  if (typeof node !== 'object') return null;
  const rec = node as Record<string, unknown>;
  if (rec.value !== undefined) {
    const p = extractEbayPriceFromNode(rec.value);
    if (p !== null) return p;
  }
  if (Array.isArray(rec.textSpans)) {
    const joined = rec.textSpans
      .map((s) => (s && typeof s === 'object' ? String((s as Record<string, unknown>).text ?? '') : ''))
      .join(' ')
      .trim();
    const p = parsePriceNumber(joined);
    if (p !== null) return p;
  }
  for (const key of ['displayPrice', 'convertedFromValue', 'amount', 'price', 'rawValue']) {
    if (rec[key] !== undefined) {
      const p = extractEbayPriceFromNode(rec[key]);
      if (p !== null) return p;
    }
  }
  return null;
}

function extractEbayCurrencyFromNode(node: unknown): string {
  if (!node || typeof node !== 'object') return 'USD';
  const rec = node as Record<string, unknown>;
  if (typeof rec.currency === 'string' && rec.currency.trim()) return rec.currency.trim();
  if (rec.value && typeof rec.value === 'object') {
    const inner = (rec.value as Record<string, unknown>).currency;
    if (typeof inner === 'string' && inner.trim()) return inner.trim();
  }
  return 'USD';
}

export function parseEbayMskuFromHtml(html: string, shippingPrice: number | null): VariantOption[] {
  const mskuObj =
    extractBalancedJson(html, /"(?:MSKU|msku|itmVarModel|itmVarModelV2)"\s*:\s*\{/) ?? null;

  const variationsMap =
    (mskuObj?.variationsMap as Record<string, Record<string, unknown>> | undefined) ??
    (mskuObj?.itemVariationsMap as Record<string, Record<string, unknown>> | undefined) ??
    (extractBalancedJson(html, /"(?:variationsMap|itemVariationsMap)"\s*:\s*\{/) as
      | Record<string, Record<string, unknown>>
      | null);

  if (!variationsMap || Object.keys(variationsMap).length === 0) return [];

  const menuItemMap =
    (mskuObj?.menuItemMap as Record<string, Record<string, unknown>> | undefined) ??
    (extractBalancedJson(html, /"menuItemMap"\s*:\s*\{/) as
      | Record<string, Record<string, unknown>>
      | null) ??
    {};

  const variationCombinations =
    (mskuObj?.variationCombinations as Record<string, string | number> | undefined) ??
    (extractBalancedJson(html, /"variationCombinations"\s*:\s*\{/) as
      | Record<string, string | number>
      | null) ??
    {};

  const selectMenus =
    (Array.isArray(mskuObj?.selectMenus) ? mskuObj.selectMenus : null) ??
    (Array.isArray(mskuObj?.menuModels) ? mskuObj.menuModels : null) ??
    extractBalancedJsonArray(html, /"(?:selectMenus|menuModels)"\s*:\s*\[/) ??
    [];

  // Map menu index / menuId / menuItemId -> menu display label (e.g., "RAM", "Storage", "Graphics")
  const menuNameByIdx: string[] = [];
  const menuNameByMenuId = new Map<string, string>();
  const menuNameByItemId = new Map<string, string>();
  selectMenus.forEach((rawMenu, idx) => {
    if (!rawMenu || typeof rawMenu !== 'object') return;
    const m = rawMenu as Record<string, unknown>;
    const name =
      (typeof m.displayLabel === 'string' && m.displayLabel.trim()) ||
      (typeof m.displayName === 'string' && m.displayName.trim()) ||
      (typeof m.name === 'string' && m.name.trim()) ||
      (typeof m.label === 'string' && m.label.trim()) ||
      `Option ${idx + 1}`;
    menuNameByIdx[idx] = name;
    if (m.menuId !== undefined) menuNameByMenuId.set(String(m.menuId), name);
    if (Array.isArray(m.menuItemIds)) {
      for (const id of m.menuItemIds) {
        menuNameByItemId.set(String(id), name);
      }
    }
  });

  // Extract human-readable label for each menuItemId
  const itemLabelById = new Map<string, string>();
  const attrsByVarId = new Map<string, Record<string, string>>();

  const addVarAttr = (varId: string, key: string, val: string) => {
    if (!val.trim()) return;
    const cur = attrsByVarId.get(varId) ?? {};
    cur[key] = val.trim();
    attrsByVarId.set(varId, cur);
  };

  for (const [itemId, rawItem] of Object.entries(menuItemMap)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const textSpans = (rawItem.label as Record<string, unknown> | undefined)?.textSpans;
    const spanText = Array.isArray(textSpans)
      ? textSpans
          .map((s) => (s && typeof s === 'object' ? String((s as Record<string, unknown>).text ?? '') : ''))
          .join(' ')
          .trim()
      : '';
    const displayName =
      (typeof rawItem.displayName === 'string' && rawItem.displayName.trim()) ||
      (typeof rawItem.valueName === 'string' && rawItem.valueName.trim()) ||
      (typeof rawItem.name === 'string' && rawItem.name.trim()) ||
      spanText ||
      '';
    if (!displayName) continue;
    itemLabelById.set(itemId, displayName);

    const menuKey =
      menuNameByItemId.get(itemId) ||
      (rawItem.menuId !== undefined ? menuNameByMenuId.get(String(rawItem.menuId)) : undefined) ||
      (itemId.includes('_') ? menuNameByMenuId.get(itemId.split('_')[0]) : undefined) ||
      `Option`;

    if (Array.isArray(rawItem.matchingVariationIds)) {
      for (const rawVid of rawItem.matchingVariationIds) {
        addVarAttr(String(rawVid), menuKey, displayName);
      }
    }
  }

  // Source A: variationCombinations ("0_0:1_2" -> "varId" OR "0_3_7" -> "varId")
  for (const [comboKey, rawVarId] of Object.entries(variationCombinations)) {
    const varId = String(rawVarId);
    let parts = comboKey.split(/[:;,]/).filter(Boolean);
    if (parts.length === 1 && comboKey.includes('_') && !itemLabelById.has(comboKey)) {
      parts = comboKey.split('_').filter(Boolean);
    }
    parts.forEach((partId, idx) => {
      const val = itemLabelById.get(partId);
      if (!val) return;
      const key =
        menuNameByItemId.get(partId) ||
        (partId.includes('_') ? menuNameByMenuId.get(partId.split('_')[0]) : undefined) ||
        menuNameByIdx[idx] ||
        `Option ${idx + 1}`;
      addVarAttr(varId, key, val);
    });
  }

  const variants: VariantOption[] = [];
  for (const [varId, info] of Object.entries(variationsMap)) {
    if (!info || typeof info !== 'object') continue;
    const attrs: Record<string, string> = { ...(attrsByVarId.get(varId) ?? {}) };

    // Source C: traitValuesMap on the variation itself
    const traits = (info.traitValuesMap ?? {}) as Record<string, string | number>;
    for (const [k, rawVal] of Object.entries(traits)) {
      const strVal = String(rawVal);
      attrs[k] = itemLabelById.get(strVal) ?? strVal;
    }

    const binModel = info.binModel as Record<string, unknown> | undefined;
    const price =
      extractEbayPriceFromNode(binModel?.price) ??
      extractEbayPriceFromNode(info.displayPrice) ??
      extractEbayPriceFromNode(info.price) ??
      extractEbayPriceFromNode((info.priceModel as Record<string, unknown> | undefined)?.price) ??
      extractEbayPriceFromNode(info.convertedFromValue) ??
      extractEbayPriceFromNode(info.buyItNowPrice);

    const currency =
      extractEbayCurrencyFromNode(binModel?.price) ||
      extractEbayCurrencyFromNode(info.price) ||
      'USD';

    const qtyNode = info.quantity as Record<string, unknown> | number | undefined;
    let inStock = true;
    if (info.outOfStock === true || info.inStock === false) inStock = false;
    if (/out_of_stock|sold_out/i.test(String(info.stockState ?? info.availabilityStatus ?? ''))) {
      inStock = false;
    }
    if (info.quantityAvailable !== undefined && Number(info.quantityAvailable) <= 0) {
      inStock = false;
    }
    if (typeof qtyNode === 'number' && qtyNode <= 0) {
      inStock = false;
    } else if (qtyNode && typeof qtyNode === 'object') {
      if (qtyNode.outOfStock === true) inStock = false;
      if (qtyNode.available !== undefined && Number(qtyNode.available) <= 0) inStock = false;
      if (
        Array.isArray(qtyNode.textSpans) &&
        /out of stock|0 available|sold out/i.test(JSON.stringify(qtyNode.textSpans))
      ) {
        inStock = false;
      }
    }

    const label = Object.entries(attrs)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' | ');

    variants.push({
      id: varId,
      label: label || `Option ${varId}`,
      attributes: attrs,
      price,
      currency,
      shippingPrice,
      inStock,
    });
  }

  return variants;
}

export function parseEbayFetchedHtml(html: string, url: string): ExtractedProductPage {
  const now = new Date().toISOString();
  const doc = parseDocIfBrowser(html);
  const ld = parseJsonLdFromHtml(html);

  const title =
    doc?.querySelector('h1.x-item-title__mainTitle span, h1.x-item-title__mainTitle')?.textContent?.trim() ||
    ld.title ||
    extractMetaContent(html, 'property', 'og:title').replace(/\s*\|\s*eBay$/i, '').trim() ||
    extractTitleTag(html).replace(/\s*\|\s*eBay$/i, '').trim();

  const bodyText = doc ? (doc.body?.textContent || '').replace(/\s+/g, ' ').slice(0, 12000) : stripTags(html.slice(0, 80000)).slice(0, 12000);

  const condText =
    doc?.querySelector('.x-item-condition-text .ux-textspans, [data-testid="x-item-condition-text"]')?.textContent?.trim() ||
    '';
  const condition =
    detectConditionFromText(condText) !== 'unknown'
      ? detectConditionFromText(condText)
      : ld.condition !== 'unknown'
        ? ld.condition
        : detectConditionFromText(title);

  const hasBid =
    Boolean(doc?.querySelector('[data-testid="x-bid-action"], #bidBtn_btn')) ||
    /data-testid="x-bid-action"|id="bidBtn_btn"/i.test(html);
  const hasBin =
    Boolean(doc?.querySelector('[data-testid="x-bin-action"], #binBtn_btn')) ||
    /data-testid="x-bin-action"|id="binBtn_btn"|Buy It Now/i.test(html);
  const isAuction = hasBid && !hasBin;

  const binPriceText =
    doc
      ?.querySelector(
        '[data-testid="x-bin-price"] .ux-textspans, [data-testid="x-bid-price"] .ux-textspans, .x-bid-price .ux-textspans, .x-price-primary .ux-textspans, #prcIsum, #prcIsum_bidPrice'
      )
      ?.textContent?.trim() || '';
  const basePrice = parsePriceNumber(binPriceText) ?? ld.price;

  const shipText =
    doc
      ?.querySelector('.ux-labels-values--shipping .ux-labels-values__values, [data-testid="x-shipping-cost"]')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim() || '';
  let shippingPrice: number | null = null;
  let shippingNote: string | undefined;
  if (/\bfree\b/i.test(shipText)) {
    shippingPrice = 0;
    shippingNote = 'Free shipping';
  } else if (shipText) {
    shippingPrice = parsePriceNumber(shipText);
    shippingNote = shipText.slice(0, 70);
  }

  const specsText = doc
    ? Array.from(
        doc.querySelectorAll<HTMLElement>(
          '.ux-layout-section-evo__item--table-view .ux-labels-values, #viTabs_0_is tr'
        )
      )
        .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 2000)
    : '';

  const mskuVariants = parseEbayMskuFromHtml(html, shippingPrice);
  const finalVariants = mskuVariants.length > 0 ? mskuVariants : ld.variants;

  // Safety guard: if this eBay listing clearly has multi-variation pickers (x-msku-evo / variationsMap)
  // but we couldn't extract per-option pricing, NEVER pretend the starting basePrice is verified!
  const hasMultiVariationMarkers =
    Boolean(
      doc?.querySelector(
        '[data-testid="x-msku-evo"], .x-msku-evo, .x-msku__box-cont, select.x-msku__select-box, select[id^="msku-sel-"]'
      )
    ) ||
    /x-msku-evo|x-msku__box-cont|x-msku__select-box|msku-sel-|"variationsMap"|"variationCombinations"|"itemVariationsMap"/i.test(
      html
    );

  if (hasMultiVariationMarkers && finalVariants.length === 0) {
    return {
      url,
      finalUrl: url,
      store: 'eBay',
      extractor: 'ebay',
      status: 'error',
      blockReason:
        'eBay multi-variation listing detected, but option pricing could not be parsed (tap to check live).',
      title,
      description: extractMetaContent(html, 'name', 'description') || ld.description || title,
      specsText: specsText || undefined,
      basePrice: null,
      currency: ld.currency || 'USD',
      shippingPrice,
      shippingNote,
      condition,
      isAuction,
      inStock: true,
      variants: [],
      extractedAt: now,
    };
  }

  const ended =
    /\bthis listing has ended\b|\bout of stock\b|\bitem was sold\b/i.test(bodyText) || !ld.inStock;

  return {
    url,
    finalUrl: url,
    store: 'eBay',
    extractor: 'ebay',
    status: 'ok',
    title,
    description: extractMetaContent(html, 'name', 'description') || ld.description || title,
    specsText: specsText || undefined,
    basePrice,
    currency: ld.currency || 'USD',
    shippingPrice,
    shippingNote,
    condition,
    isAuction,
    inStock: finalVariants.length > 0 ? finalVariants.some((v) => v.inStock) && !ended : !ended,
    variants: finalVariants,
    extractedAt: now,
  };
}

export function parseFetchedProductHtml(
  html: string,
  url: string,
  statusCode = 200
): ExtractedProductPage {
  const now = new Date().toISOString();
  const store = extractStoreName(url);

  const block = detectHtmlBlockOrCaptcha(html, url, statusCode);
  if (block.blocked) {
    return {
      url,
      finalUrl: url,
      store,
      extractor: 'generic',
      status: 'blocked',
      blockReason: block.reason,
      title: '',
      description: '',
      basePrice: null,
      currency: 'USD',
      shippingPrice: null,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      variants: [],
      extractedAt: now,
    };
  }

  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = '';
  }

  if (host.includes('aliexpress.')) {
    const ali = parseAliExpressFetchedHtml(html, url);
    if (ali) return ali;
    return {
      url,
      finalUrl: url,
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: 'blocked',
      blockReason: 'SKU pricing loads dynamically — tap to scan variants live on the page.',
      title: extractMetaContent(html, 'property', 'og:title') || extractTitleTag(html),
      description: '',
      basePrice: null,
      currency: 'USD',
      shippingPrice: null,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      variants: [],
      extractedAt: now,
    };
  }

  if (host.includes('ebay.')) {
    return parseEbayFetchedHtml(html, url);
  }

  if (host.includes('facebook.')) {
    const fb = parseFacebookFetchedHtml(html, url);
    if (fb) return fb;
    return {
      url,
      finalUrl: url,
      store: 'Facebook Marketplace',
      extractor: 'facebook',
      status: 'blocked',
      blockReason: 'Listing loads dynamically — tap to verify live on Facebook Marketplace.',
      title: extractMetaContent(html, 'property', 'og:title') || extractTitleTag(html),
      description: '',
      basePrice: null,
      currency: 'USD',
      shippingPrice: null,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      variants: [],
      extractedAt: now,
    };
  }

  const doc = parseDocIfBrowser(html);
  const ld = parseJsonLdFromHtml(html);

  const title =
    (host.includes('mercari.')
      ? doc?.querySelector('h1[data-testid="ItemName"], [data-testid="ItemName"]')?.textContent?.trim()
      : '') ||
    (host.includes('amazon.') ? doc?.querySelector('#productTitle')?.textContent?.trim() : '') ||
    ld.title ||
    extractMetaContent(html, 'property', 'og:title')
      .replace(/\s*\|\s*Mercari$/i, '')
      .trim() ||
    doc?.querySelector('h1')?.textContent?.trim() ||
    extractTitleTag(html);

  const description =
    (host.includes('mercari.')
      ? doc?.querySelector('[data-testid="ItemDescription"]')?.textContent?.replace(/\s+/g, ' ').trim()
      : '') ||
    ld.description ||
    extractMetaContent(html, 'name', 'description') ||
    title;

  let specsText = '';
  if (doc) {
    const specSel = host.includes('mercari.')
      ? '[data-testid="ItemDetails"], [data-testid="ItemDetailsAttributes"], [data-testid="ItemAttributes"], [data-testid="ItemSpecs"]'
      : '#productOverview_feature_div, #feature-bullets, #productDetails_techSpec_section_1, [class*="spec" i] table';
    specsText = Array.from(doc.querySelectorAll<HTMLElement>(specSel))
      .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' | ')
      .slice(0, 2000);
  }

  let domPrice: number | null = ld.price;
  if (domPrice === null) {
    domPrice = parsePriceNumber(extractMetaContent(html, 'property', 'product:price:amount'));
  }
  if (domPrice === null && doc) {
    const priceEls = Array.from(
      doc.querySelectorAll<HTMLElement>(
        '[data-testid="ItemPrice"], [data-qa="productpage-product-price"], [data-test="product-price"], .a-price .a-offscreen, [itemprop="price"], [class*="product-price"], [class*="sale-price"], .price'
      )
    );
    for (const el of priceEls) {
      const txt = (el.getAttribute('content') || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || /\/mo\b|per\s+month|monthly|payments?\s+of|affirm|klarna|afterpay/i.test(txt)) {
        continue;
      }
      const p = parsePriceNumber(txt);
      if (p !== null && p > 0) {
        domPrice = p;
        break;
      }
    }
  }

  const bodySample = doc
    ? (doc.body?.textContent || '').replace(/\s+/g, ' ').slice(0, 3000)
    : stripTags(html.slice(0, 20000)).slice(0, 3000);

  const isSold =
    !ld.inStock ||
    Boolean(doc?.querySelector('[data-testid="SoldOutBadge"]')) ||
    /\bthis\s+item\s+has\s+sold\b|\bitem\s+is\s+sold\b/i.test(bodySample);

  return {
    url,
    finalUrl: url,
    store,
    extractor: host.includes('mercari.')
      ? 'mercari'
      : host.includes('amazon.')
        ? 'amazon'
        : ld.price !== null || ld.variants.length > 0
          ? 'jsonld'
          : 'generic',
    status: domPrice !== null || ld.variants.length > 0 || isSold ? 'ok' : 'blocked',
    blockReason:
      domPrice === null && ld.variants.length === 0 && !isSold
        ? 'Price loads via JS — tap link to scan live on page.'
        : undefined,
    title,
    description: description.slice(0, 2000),
    specsText: specsText || undefined,
    basePrice: domPrice,
    currency: ld.currency || 'USD',
    shippingPrice: /free\s+shipping/i.test(bodySample) ? 0 : null,
    condition: ld.condition !== 'unknown' ? ld.condition : detectConditionFromText(title),
    isAuction: false,
    inStock: !isSold,
    variants: ld.variants,
    extractedAt: now,
  };
}

/**
 * Fetches & parses a candidate product URL silently (no background tabs needed on iOS!).
 * Tries Shopify .json first when path looks like /products/<handle>.
 */
export async function fetchAndExtractProduct(url: string): Promise<ExtractedProductPage> {
  // Fast Shopify JSON probe
  try {
    const u = new URL(url);
    if (/\/products\/[^/?#]+/i.test(u.pathname)) {
      const jsonRes = await fetchPageText(
        `${u.origin}${u.pathname.replace(/\/$/, '')}.json`,
        8000,
        'application/json'
      );
      if (jsonRes.ok && jsonRes.text.trim().startsWith('{')) {
        const parsed = JSON.parse(jsonRes.text) as {
          product?: {
            title?: string;
            variants?: Array<{
              id?: number | string;
              title?: string;
              price?: string;
              available?: boolean;
            }>;
          };
        };
        if (parsed.product?.title) {
          const variants: VariantOption[] = (parsed.product.variants ?? []).map((v, idx) => ({
            id: String(v.id ?? `shop-${idx}`),
            label:
              v.title && v.title !== 'Default Title'
                ? v.title
                : parsed.product?.title || `Option ${idx + 1}`,
            attributes: {},
            price: parsePriceNumber(v.price),
            currency: 'USD',
            shippingPrice: null,
            inStock: v.available !== false,
          }));
          const inStockPrices = variants
            .filter((v) => v.inStock && v.price !== null)
            .map((v) => v.price as number);
          return {
            url,
            finalUrl: url,
            store: extractStoreName(url),
            extractor: 'shopify',
            status: 'ok',
            title: parsed.product.title.trim(),
            description: parsed.product.title.trim(),
            basePrice:
              inStockPrices.length > 0
                ? Math.min(...inStockPrices)
                : variants[0]?.price ?? null,
            currency: 'USD',
            shippingPrice: null,
            condition: detectConditionFromText(parsed.product.title),
            isAuction: false,
            inStock: inStockPrices.length > 0 || variants.length === 0,
            variants: variants.length > 1 ? variants : [],
            extractedAt: new Date().toISOString(),
          };
        }
      }
    }
  } catch {
    // Fall through to HTML fetch
  }

  const resp = await fetchPageText(url, 13000);
  if (!resp.text) {
    return {
      url,
      finalUrl: resp.finalUrl || url,
      store: extractStoreName(url),
      extractor: 'generic',
      status: 'blocked',
      blockReason: resp.error || 'Could not fetch page — tap to check directly.',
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

  return parseFetchedProductHtml(resp.text, resp.finalUrl || url, resp.status);
}
