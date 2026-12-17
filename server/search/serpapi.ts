import type { AppSettings, CandidateListing } from '../../shared/types.js';
import { canonicalizeUrl, extractStoreName, parsePriceNumber } from '../utils.js';

interface SerpApiShoppingItem {
  title?: string;
  source?: string;
  link?: string;
  product_link?: string;
  extracted_price?: number;
  price?: string;
}

interface SerpApiOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
  rich_snippet?: {
    top?: { detected_extensions?: { price?: number } };
    bottom?: { detected_extensions?: { price?: number } };
  };
}

interface SerpApiEbayItem {
  title?: string;
  link?: string;
  price?: { raw?: string; extracted?: number } | string;
  shipping?: { raw?: string; extracted?: number } | string;
  condition?: string;
  buying_format?: string;
  bids?: { count?: number };
}

function isDirectMerchantUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'google.com' && u.pathname.startsWith('/search')) return false;
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function interleaveByStore(groups: CandidateListing[][]): CandidateListing[] {
  const out: CandidateListing[] = [];
  const maxLen = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      if (i < g.length) out.push(g[i]);
    }
  }
  return out;
}

export async function searchWithSerpApi(
  query: string,
  settings: AppSettings
): Promise<CandidateListing[]> {
  if (!settings.serpapiApiKey) {
    throw new Error('SerpAPI key is not configured.');
  }

  const gl = settings.country || 'us';
  const apiKey = settings.serpapiApiKey;
  const num = Math.min(20, Math.max(10, settings.maxCandidates));

  // 1. Native eBay Buy-It-Now & general listings via SerpAPI eBay engine
  const ebayParams = new URLSearchParams({
    engine: 'ebay',
    _nkw: query,
    LH_BIN: '1',
    api_key: apiKey,
  });

  // 2. Retail-targeted Google search (AliExpress, Newegg, Amazon, direct product pages)
  const retailParams = new URLSearchParams({
    engine: 'google',
    q: `${query} (site:aliexpress.us/item OR site:aliexpress.com/item OR site:newegg.com OR site:amazon.com/dp OR site:walmart.com/ip OR buy price)`,
    gl,
    hl: 'en',
    num: String(num),
    api_key: apiKey,
  });

  // 3. Standard Google Web search (catches independent stores, server surplus shops, etc.)
  const webParams = new URLSearchParams({
    engine: 'google',
    q: `${query} buy`,
    gl,
    hl: 'en',
    num: String(num),
    api_key: apiKey,
  });

  const [ebayRes, retailRes, webRes] = await Promise.allSettled([
    fetch(`https://serpapi.com/search.json?${ebayParams.toString()}`, {
      signal: AbortSignal.timeout(20000),
    }),
    fetch(`https://serpapi.com/search.json?${retailParams.toString()}`, {
      signal: AbortSignal.timeout(20000),
    }),
    fetch(`https://serpapi.com/search.json?${webParams.toString()}`, {
      signal: AbortSignal.timeout(20000),
    }),
  ]);

  const ebayCandidates: CandidateListing[] = [];
  const retailCandidates: CandidateListing[] = [];
  const webCandidates: CandidateListing[] = [];
  const errors: string[] = [];

  // Parse eBay results
  if (ebayRes.status === 'fulfilled') {
    const data = (await ebayRes.value.json().catch(() => ({}))) as {
      organic_results?: SerpApiEbayItem[];
      error?: string;
    };
    if (!ebayRes.value.ok || data.error) {
      errors.push(`SerpAPI eBay HTTP ${ebayRes.value.status}: ${data.error || 'request failed'}`);
    } else {
      for (const item of data.organic_results ?? []) {
        if (!isDirectMerchantUrl(item.link)) continue;
        // Skip pure auction items when bids exist and buying_format isn't Buy It Now
        if (item.bids && item.buying_format !== 'buy_it_now' && item.buying_format !== 'accepts_offers') {
          continue;
        }
        const priceVal =
          typeof item.price === 'object' && item.price !== null
            ? typeof item.price.extracted === 'number'
              ? item.price.extracted
              : parsePriceNumber(item.price.raw)
            : parsePriceNumber(item.price);

        ebayCandidates.push({
          url: item.link,
          canonicalUrl: canonicalizeUrl(item.link),
          title: item.title?.trim() || item.link,
          store: 'eBay',
          advertisedPrice: priceVal,
          advertisedCurrency: settings.currency || 'USD',
          source: 'serpapi-shopping',
          snippet: [item.condition, typeof item.shipping === 'string' ? item.shipping : item.shipping?.raw]
            .filter(Boolean)
            .join(' · '),
        });
      }
    }
  } else {
    errors.push(`SerpAPI eBay failed: ${ebayRes.reason}`);
  }

  const parseGoogleResponse = async (
    settled: PromiseSettledResult<Response>,
    target: CandidateListing[],
    label: string
  ) => {
    if (settled.status !== 'fulfilled') {
      errors.push(`SerpAPI ${label} failed: ${settled.reason}`);
      return;
    }
    const data = (await settled.value.json().catch(() => ({}))) as {
      organic_results?: SerpApiOrganicItem[];
      inline_shopping_results?: SerpApiShoppingItem[];
      shopping_results?: SerpApiShoppingItem[];
      error?: string;
    };
    if (!settled.value.ok || data.error) {
      errors.push(`SerpAPI ${label} HTTP ${settled.value.status}: ${data.error || 'request failed'}`);
      return;
    }

    for (const item of [...(data.inline_shopping_results ?? []), ...(data.shopping_results ?? [])]) {
      const link = isDirectMerchantUrl(item.link)
        ? item.link
        : isDirectMerchantUrl(item.product_link)
          ? item.product_link
          : undefined;
      if (!link) continue;
      target.push({
        url: link,
        canonicalUrl: canonicalizeUrl(link),
        title: item.title?.trim() || link,
        store: extractStoreName(link, item.source),
        advertisedPrice:
          typeof item.extracted_price === 'number'
            ? item.extracted_price
            : parsePriceNumber(item.price),
        advertisedCurrency: settings.currency || 'USD',
        source: 'serpapi-shopping',
      });
    }

    for (const item of data.organic_results ?? []) {
      if (!isDirectMerchantUrl(item.link)) continue;
      const extPrice =
        item.rich_snippet?.top?.detected_extensions?.price ??
        item.rich_snippet?.bottom?.detected_extensions?.price ??
        parsePriceNumber(item.snippet?.match(/\$\s?\d[\d,]*(?:\.\d{1,2})?/)?.[0]);
      target.push({
        url: item.link,
        canonicalUrl: canonicalizeUrl(item.link),
        title: item.title?.trim() || item.link,
        store: extractStoreName(item.link),
        advertisedPrice: typeof extPrice === 'number' ? extPrice : null,
        advertisedCurrency: settings.currency || 'USD',
        source: 'serpapi-web',
        snippet: item.snippet,
      });
    }
  };

  await Promise.all([
    parseGoogleResponse(retailRes, retailCandidates, 'retail'),
    parseGoogleResponse(webRes, webCandidates, 'web'),
  ]);

  const combined = interleaveByStore([retailCandidates, ebayCandidates, webCandidates]);

  if (combined.length === 0 && errors.length > 0) {
    const authFail = errors.some(
      (e) => e.includes('401') || e.includes('403') || /invalid api key/i.test(e)
    );
    if (authFail) {
      throw new Error(
        'SerpAPI rejected your API key. Verify SERPAPI_API_KEY in Settings or .env.'
      );
    }
    throw new Error(errors.join(' | '));
  }

  return combined;
}
