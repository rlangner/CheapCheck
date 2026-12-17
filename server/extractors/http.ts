import * as cheerio from 'cheerio';
import type { ExtractedPage, ListingCondition, VariantOption } from '../../shared/types.js';
import { extractStoreName, parsePriceNumber } from '../utils.js';

export interface HttpFetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  html: string;
  blocked: boolean;
  blockReason?: string;
}

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

export function detectBlockOrCaptcha(
  html: string,
  finalUrl: string,
  statusCode = 200
): { blocked: boolean; reason?: string } {
  const lowerUrl = finalUrl.toLowerCase();
  const sample = html.slice(0, 60000).toLowerCase();

  if (statusCode === 403 || statusCode === 429) {
    return { blocked: true, reason: `Site blocked automated access (HTTP ${statusCode}).` };
  }

  if (
    lowerUrl.includes('/punish') ||
    lowerUrl.includes('login.aliexpress') ||
    lowerUrl.includes('passport.aliexpress') ||
    lowerUrl.includes('splashui/challenge') ||
    lowerUrl.includes('validatecaptcha') ||
    lowerUrl.includes('/captcha')
  ) {
    return { blocked: true, reason: 'Site redirected to a CAPTCHA or login verification page.' };
  }

  const markers: Array<[RegExp, string]> = [
    [/just a moment\.\.\.|cf-browser-verification|challenge-platform/i, 'Cloudflare verification challenge detected.'],
    [/g-recaptcha|h-captcha|cf-turnstile|turnstile/i, 'CAPTCHA verification gate detected.'],
    [/pardon our interruption/i, 'Bot verification check detected (eBay).'],
    [/baxia-dialog|nc_1_n1z|slide to verify|unusual traffic from your network/i, 'Anti-bot slider / verification wall detected.'],
    [/enter the characters you see below|type the characters you see in this image/i, 'CAPTCHA image challenge detected.'],
    [/access denied.*reference #/i, 'Access denied by storefront firewall.'],
    [/sign in to view|please sign in to continue/i, 'Login wall required to view this listing.'],
  ];

  // Only flag login/captcha markers when actual product metadata is missing or page is small
  const hasProductSchema = sample.includes('"@type":"product"') || sample.includes('"@type": "product"');
  for (const [rx, reason] of markers) {
    if (rx.test(sample)) {
      // Avoid false positives on pages that just include a recaptcha script in footer alongside full product content
      if (
        (reason.includes('CAPTCHA verification gate') || reason.includes('Login wall')) &&
        hasProductSchema &&
        html.length > 40000
      ) {
        continue;
      }
      return { blocked: true, reason };
    }
  }

  return { blocked: false };
}

export async function fetchHtml(url: string, timeoutMs = 15000): Promise<HttpFetchResult> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: DEFAULT_HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const finalUrl = res.url || url;
    const html = await res.text();
    const block = detectBlockOrCaptcha(html, finalUrl, res.status);

    return {
      ok: res.ok && !block.blocked,
      status: res.status,
      finalUrl,
      html,
      blocked: block.blocked,
      blockReason: block.reason,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      html: '',
      blocked: false,
      blockReason: `HTTP fetch failed: ${(err as Error).message}`,
    };
  }
}

export function detectConditionFromText(text: string): ListingCondition {
  const lower = text.toLowerCase();
  if (
    /\bfor\s+parts\b|\bnot\s+working\b|\bbroken\b|\bdefective\b|\bas[\s-]is\b|\bdead\b|\bdamagedcondition\b/.test(
      lower
    )
  ) {
    return 'for_parts';
  }
  if (/\brefurbished\b|\brecertified\b|\brenewed\b|\bseller\s+refurbished\b/.test(lower)) {
    return 'refurbished';
  }
  if (/\bused\b|\bpre-owned\b|\bpreowned\b|\bopen\s+box\b|\bpulled\b|\busedcondition\b/.test(lower)) {
    return 'used';
  }
  if (/\bbrand\s+new\b|\bnewcondition\b|\bnew\s+in\s+box\b|\bfactory\s+sealed\b/.test(lower)) {
    return 'new';
  }
  return 'unknown';
}

function normalizeSchemaAvailability(avail: unknown): boolean {
  if (typeof avail !== 'string') return true;
  const lower = avail.toLowerCase();
  if (lower.includes('outofstock') || lower.includes('soldout') || lower.includes('discontinued')) {
    return false;
  }
  return true;
}

function collectJsonLdNodes(raw: unknown, out: Array<Record<string, unknown>>): void {
  if (!raw) return;
  if (Array.isArray(raw)) {
    for (const item of raw) collectJsonLdNodes(item, out);
    return;
  }
  if (typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec['@graph'])) {
      collectJsonLdNodes(rec['@graph'], out);
    }
    out.push(rec);
  }
}

function isProductType(node: Record<string, unknown>): boolean {
  const t = node['@type'];
  if (typeof t === 'string') return t === 'Product' || t === 'ProductGroup';
  if (Array.isArray(t)) return t.includes('Product') || t.includes('ProductGroup');
  return false;
}

export function extractJsonLdFromHtml(html: string, url: string): Partial<ExtractedPage> | null {
  const $ = cheerio.load(html);
  const nodes: Array<Record<string, unknown>> = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      collectJsonLdNodes(parsed, nodes);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  const productNode = nodes.find(isProductType);
  if (!productNode) return null;

  const title = typeof productNode.name === 'string' ? productNode.name.trim() : '';
  const description =
    typeof productNode.description === 'string' ? productNode.description.trim() : '';

  const variants: VariantOption[] = [];
  let basePrice: number | null = null;
  let currency = 'USD';
  let shippingPrice: number | null = null;
  let inStock = true;
  let condition: ListingCondition = detectConditionFromText(
    `${title} ${String(productNode.itemCondition ?? '')}`
  );

  // Handle ProductGroup.hasVariant
  const hasVariant = productNode.hasVariant;
  if (Array.isArray(hasVariant)) {
    hasVariant.forEach((vRaw, idx) => {
      if (!vRaw || typeof vRaw !== 'object') return;
      const v = vRaw as Record<string, unknown>;
      const offerRaw = Array.isArray(v.offers) ? v.offers[0] : v.offers;
      const offer =
        offerRaw && typeof offerRaw === 'object' ? (offerRaw as Record<string, unknown>) : null;
      const price = parsePriceNumber(offer?.price ?? offer?.lowPrice);
      const curr = typeof offer?.priceCurrency === 'string' ? offer.priceCurrency : currency;
      const vStock = normalizeSchemaAvailability(offer?.availability);
      const vLabel =
        (typeof v.name === 'string' && v.name.trim()) ||
        [v.color, v.size, v.model, v.sku].filter(Boolean).join(' / ') ||
        `Variant ${idx + 1}`;
      variants.push({
        id: String(v.sku || v.productID || `jsonld-v-${idx}`),
        label: vLabel,
        attributes: {
          ...(typeof v.color === 'string' ? { color: v.color } : {}),
          ...(typeof v.size === 'string' ? { size: v.size } : {}),
          ...(typeof v.model === 'string' ? { model: v.model } : {}),
        },
        price,
        currency: curr,
        shippingPrice: null,
        inStock: vStock,
        url: typeof offer?.url === 'string' ? offer.url : undefined,
      });
    });
  }

  // Handle offers array or single Offer / AggregateOffer
  const offersRaw = productNode.offers;
  const offerList: Array<Record<string, unknown>> = [];
  if (Array.isArray(offersRaw)) {
    for (const o of offersRaw) {
      if (o && typeof o === 'object') offerList.push(o as Record<string, unknown>);
    }
  } else if (offersRaw && typeof offersRaw === 'object') {
    const obj = offersRaw as Record<string, unknown>;
    if (Array.isArray(obj.offers)) {
      for (const o of obj.offers) {
        if (o && typeof o === 'object') offerList.push(o as Record<string, unknown>);
      }
    } else {
      offerList.push(obj);
    }
  }

  if (offerList.length > 1 && variants.length === 0) {
    offerList.forEach((offer, idx) => {
      const price = parsePriceNumber(offer.price ?? offer.lowPrice);
      const curr = typeof offer.priceCurrency === 'string' ? offer.priceCurrency : currency;
      const label =
        (typeof offer.name === 'string' && offer.name.trim()) ||
        (typeof offer.sku === 'string' && offer.sku.trim()) ||
        `Option ${idx + 1}`;
      variants.push({
        id: String(offer.sku || `offer-${idx}`),
        label,
        attributes: {},
        price,
        currency: curr,
        shippingPrice: extractOfferShipping(offer),
        inStock: normalizeSchemaAvailability(offer.availability),
        url: typeof offer.url === 'string' ? offer.url : undefined,
      });
    });
  } else if (offerList.length >= 1) {
    const primary = offerList[0];
    basePrice = parsePriceNumber(primary.price ?? primary.lowPrice);
    if (typeof primary.priceCurrency === 'string') currency = primary.priceCurrency;
    inStock = normalizeSchemaAvailability(primary.availability);
    shippingPrice = extractOfferShipping(primary);
    if (typeof primary.itemCondition === 'string') {
      const c = detectConditionFromText(primary.itemCondition);
      if (c !== 'unknown') condition = c;
    }
  }

  if (basePrice === null && variants.length > 0) {
    const priced = variants.filter((v) => v.price !== null && v.inStock);
    if (priced.length > 0) {
      basePrice = Math.min(...priced.map((v) => v.price as number));
    }
  }

  return {
    url,
    finalUrl: url,
    store: extractStoreName(url),
    extractor: 'jsonld',
    status: 'ok',
    title,
    description,
    basePrice,
    currency,
    shippingPrice,
    condition,
    isAuction: false,
    inStock,
    variants,
    extractedAt: new Date().toISOString(),
  };
}

function extractOfferShipping(offer: Record<string, unknown>): number | null {
  const sd = offer.shippingDetails;
  if (!sd) return null;
  const detail = Array.isArray(sd) ? sd[0] : sd;
  if (!detail || typeof detail !== 'object') return null;
  const rate = (detail as Record<string, unknown>).shippingRate;
  if (!rate || typeof rate !== 'object') return null;
  return parsePriceNumber((rate as Record<string, unknown>).value);
}

export async function tryExtractShopifyJson(url: string): Promise<ExtractedPage | null> {
  try {
    const u = new URL(url);
    if (!/\/products\/[^/?#]+/i.test(u.pathname)) return null;
    const jsonUrl = `${u.origin}${u.pathname.replace(/\/$/, '')}.json`;
    const res = await fetch(jsonUrl, {
      headers: { Accept: 'application/json', 'User-Agent': DEFAULT_HEADERS['User-Agent'] },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('json')) return null;

    const data = (await res.json()) as {
      product?: {
        title?: string;
        body_html?: string;
        options?: Array<{ name?: string }>;
        variants?: Array<{
          id?: number | string;
          title?: string;
          price?: string;
          available?: boolean;
          option1?: string | null;
          option2?: string | null;
          option3?: string | null;
        }>;
      };
    };

    const product = data.product;
    if (!product || !product.title) return null;

    const optNames = (product.options ?? []).map((o) => o.name || 'Option');
    const variants: VariantOption[] = (product.variants ?? []).map((v, idx) => {
      const attrs: Record<string, string> = {};
      if (v.option1) attrs[optNames[0] || 'Option 1'] = v.option1;
      if (v.option2) attrs[optNames[1] || 'Option 2'] = v.option2;
      if (v.option3) attrs[optNames[2] || 'Option 3'] = v.option3;
      return {
        id: String(v.id ?? `shopify-${idx}`),
        label: v.title && v.title !== 'Default Title' ? v.title : product.title || `Option ${idx + 1}`,
        attributes: attrs,
        price: parsePriceNumber(v.price),
        currency: 'USD',
        shippingPrice: null,
        inStock: v.available !== false,
      };
    });

    const inStockVariants = variants.filter((v) => v.inStock && v.price !== null);
    const basePrice =
      inStockVariants.length > 0
        ? Math.min(...inStockVariants.map((v) => v.price as number))
        : variants[0]?.price ?? null;

    const descText = product.body_html
      ? cheerio.load(product.body_html).text().replace(/\s+/g, ' ').trim()
      : '';

    return {
      url,
      finalUrl: url,
      store: extractStoreName(url),
      extractor: 'shopify',
      status: 'ok',
      title: product.title.trim(),
      description: descText.slice(0, 1500),
      basePrice,
      currency: 'USD',
      shippingPrice: null,
      condition: detectConditionFromText(`${product.title} ${descText}`),
      isAuction: false,
      inStock: inStockVariants.length > 0 || variants.length === 0,
      variants: variants.length > 1 ? variants : [],
      extractedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
