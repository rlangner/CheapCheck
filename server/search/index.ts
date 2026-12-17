import type { AppSettings, CandidateListing } from '../../shared/types.js';
import { canonicalizeUrl, extractStoreName, normalizeUrlsInput } from '../utils.js';
import { searchWithSerpApi } from './serpapi.js';
import { searchWithSerper } from './serper.js';

const NON_SHOPPING_DOMAINS = new Set([
  'reddit.com',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'techpowerup.com',
  'tomshardware.com',
  'videocardz.com',
  'anandtech.com',
  'github.com',
  'medium.com',
  'quora.com',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'pinterest.com',
  'amd.com',
  'nvidia.com',
  'intel.com',
  'blogspot.com',
  'wordpress.com',
  'substack.com',
]);

function isLikelyNonRetailUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const blocked of NON_SHOPPING_DOMAINS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) {
        return true;
      }
    }
    if (host === 'google.com' && u.pathname.startsWith('/search')) {
      return true;
    }
    if (
      (host === 'ebay.com' || host.endsWith('.ebay.com')) &&
      (/^\/(?:shop|sch|b)\//i.test(u.pathname) || u.pathname === '/')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export async function discoverCandidates(
  query: string,
  manualUrls: string[],
  settings: AppSettings
): Promise<{ candidates: CandidateListing[]; searchWarning?: string }> {
  const byCanon = new Map<string, CandidateListing>();

  // Always include manual URLs first
  const cleanManual = normalizeUrlsInput(manualUrls);
  for (const url of cleanManual) {
    const canon = canonicalizeUrl(url);
    byCanon.set(canon, {
      url,
      canonicalUrl: canon,
      title: url,
      store: extractStoreName(url),
      advertisedPrice: null,
      advertisedCurrency: settings.currency || 'USD',
      source: 'manual',
    });
  }

  let searchWarning: string | undefined;
  const hasSearchKey =
    (settings.searchProvider === 'serper' && Boolean(settings.serperApiKey)) ||
    (settings.searchProvider === 'serpapi' && Boolean(settings.serpapiApiKey));

  if (query.trim() && hasSearchKey) {
    try {
      const discovered =
        settings.searchProvider === 'serpapi'
          ? await searchWithSerpApi(query, settings)
          : await searchWithSerper(query, settings);

      for (const item of discovered) {
        if (isLikelyNonRetailUrl(item.url)) continue;
        const existing = byCanon.get(item.canonicalUrl);
        if (!existing) {
          byCanon.set(item.canonicalUrl, item);
        } else {
          // Prefer keeping an advertised price & richer title if existing didn't have one
          if (existing.advertisedPrice === null && item.advertisedPrice !== null) {
            existing.advertisedPrice = item.advertisedPrice;
          }
          if (existing.title === existing.url && item.title) {
            existing.title = item.title;
          }
        }
      }
    } catch (err) {
      searchWarning = (err as Error).message;
      if (cleanManual.length === 0) {
        throw err;
      }
    }
  } else if (query.trim() && !hasSearchKey && cleanManual.length === 0) {
    throw new Error(
      `No ${settings.searchProvider === 'serpapi' ? 'SerpAPI' : 'Serper.dev'} API key configured. Add one in Settings (or .env), or paste product URLs directly to verify them without a search key.`
    );
  }

  const all = Array.from(byCanon.values());
  // Keep all manual URLs plus up to maxCandidates total
  const manualList = all.filter((c) => c.source === 'manual');
  const discoveredList = all.filter((c) => c.source !== 'manual');
  const limit = Math.max(manualList.length, settings.maxCandidates);
  const candidates = [...manualList, ...discoveredList].slice(0, limit);

  return { candidates, searchWarning };
}
