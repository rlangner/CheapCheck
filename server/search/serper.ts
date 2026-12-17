import type { AppSettings, CandidateListing } from '../../shared/types.js';
import { canonicalizeUrl, extractStoreName, parsePriceNumber } from '../utils.js';

interface SerperShoppingItem {
  title?: string;
  source?: string;
  link?: string;
  price?: string;
}

interface SerperOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
  priceRange?: string;
  attributes?: Record<string, string>;
}

export async function searchWithSerper(
  query: string,
  settings: AppSettings
): Promise<CandidateListing[]> {
  if (!settings.serperApiKey) {
    throw new Error('Serper API key is not configured.');
  }

  const headers = {
    'X-API-KEY': settings.serperApiKey,
    'Content-Type': 'application/json',
  };

  const payload = JSON.stringify({
    q: query,
    gl: settings.country || 'us',
    hl: 'en',
    num: Math.min(20, Math.max(10, settings.maxCandidates)),
  });

  const [shoppingRes, webRes] = await Promise.allSettled([
    fetch('https://google.serper.dev/shopping', {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(15000),
    }),
    fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(15000),
    }),
  ]);

  const candidates: CandidateListing[] = [];
  const errors: string[] = [];

  if (shoppingRes.status === 'fulfilled') {
    if (shoppingRes.value.ok) {
      const data = (await shoppingRes.value.json()) as { shopping?: SerperShoppingItem[] };
      for (const item of data.shopping ?? []) {
        if (!item.link) continue;
        candidates.push({
          url: item.link,
          canonicalUrl: canonicalizeUrl(item.link),
          title: item.title?.trim() || item.link,
          store: extractStoreName(item.link, item.source),
          advertisedPrice: parsePriceNumber(item.price),
          advertisedCurrency: settings.currency || 'USD',
          source: 'serper-shopping',
        });
      }
    } else {
      const body = await shoppingRes.value.text().catch(() => '');
      errors.push(`Serper shopping HTTP ${shoppingRes.value.status}: ${body.slice(0, 120)}`);
    }
  } else {
    errors.push(`Serper shopping request failed: ${shoppingRes.reason}`);
  }

  if (webRes.status === 'fulfilled') {
    if (webRes.value.ok) {
      const data = (await webRes.value.json()) as { organic?: SerperOrganicItem[] };
      for (const item of data.organic ?? []) {
        if (!item.link) continue;
        const snippetPrice =
          parsePriceNumber(item.priceRange) ??
          parsePriceNumber(item.snippet?.match(/\$\s?\d[\d,]*(?:\.\d{1,2})?/)?.[0]);
        candidates.push({
          url: item.link,
          canonicalUrl: canonicalizeUrl(item.link),
          title: item.title?.trim() || item.link,
          store: extractStoreName(item.link),
          advertisedPrice: snippetPrice,
          advertisedCurrency: settings.currency || 'USD',
          source: 'serper-web',
          snippet: item.snippet,
        });
      }
    } else {
      const body = await webRes.value.text().catch(() => '');
      errors.push(`Serper web HTTP ${webRes.value.status}: ${body.slice(0, 120)}`);
    }
  } else {
    errors.push(`Serper web request failed: ${webRes.reason}`);
  }

  if (candidates.length === 0 && errors.length > 0) {
    const authFail = errors.some((e) => e.includes('401') || e.includes('403'));
    if (authFail) {
      throw new Error(
        `Serper API rejected your key (Unauthorized). If you are using a SerpAPI key instead of Serper.dev, switch Search Provider to "SerpAPI" in Settings or .env.`
      );
    }
    throw new Error(errors.join(' | '));
  }

  return candidates;
}
