const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'msclkid',
  'srsltid',
  'aff_fcid',
  'aff_fsk',
  'aff_platform',
  'sk',
  'aff_trace_key',
  'terminal_id',
  'afSmartRedirect',
  'spm',
  'pdp_npi',
  'pdp_ext_f',
  'algo_pvid',
  'algo_exp_id',
  'curPageLogUid',
  'utparam-url',
  'sourceType',
  'gatewayAdapt',
  'mkevt',
  'mkcid',
  'mkrid',
  'campid',
  'toolid',
  'customid',
  '_trkparms',
  'hash',
  'itmmeta',
  'epid',
]);

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');

    // AliExpress item canonicalization: /item/<id>.html
    if (host.includes('aliexpress.')) {
      const match = u.pathname.match(/\/item\/(\d+)\.html/i);
      if (match) {
        return `https://www.aliexpress.us/item/${match[1]}.html`;
      }
    }

    // eBay item canonicalization: /itm/<id>
    if (host === 'ebay.com' || host.endsWith('.ebay.com')) {
      const match = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/i);
      if (match) {
        return `https://www.ebay.com/itm/${match[1]}`;
      }
    }

    // Amazon ASIN canonicalization
    if (host === 'amazon.com' || host.endsWith('.amazon.com')) {
      const match = u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
      if (match) {
        return `https://www.amazon.com/dp/${match[1].toUpperCase()}`;
      }
    }

    // Strip common tracking params for general URLs
    const kept = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (!TRACKING_PARAMS.has(k) && !k.startsWith('utm_')) {
        kept.append(k, v);
      }
    }
    kept.sort();
    const qs = kept.toString();
    const cleanPath = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.hostname.toLowerCase()}${cleanPath}${qs ? `?${qs}` : ''}`;
  } catch {
    return rawUrl.trim();
  }
}

export function extractStoreName(rawUrl: string, fallback?: string): string {
  if (fallback && fallback.trim()) {
    return fallback.trim();
  }
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('aliexpress.')) return 'AliExpress';
    if (host.includes('ebay.')) return 'eBay';
    if (host.includes('amazon.')) return 'Amazon';
    if (host.includes('newegg.')) return 'Newegg';
    if (host.includes('walmart.')) return 'Walmart';
    if (host.includes('bestbuy.')) return 'Best Buy';
    if (host.includes('microcenter.')) return 'Micro Center';
    const parts = host.split('.');
    const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Unknown Store';
  }
}

export function parsePriceNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
  }
  if (typeof input !== 'string') return null;
  const cleaned = input.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/^free(\s+shipping)?$/i.test(cleaned)) return 0;

  // Match US/EU formatted currency numbers
  const match = cleaned.match(/(?:US\s*\$|\$|USD\s*|€|£)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const val = Number.parseFloat(match[1].replace(/,/g, ''));
  return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
}

export function maskSecret(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function normalizeUrlsInput(urls: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const canon = canonicalizeUrl(trimmed);
      if (!seen.has(canon)) {
        seen.add(canon);
        valid.push(trimmed);
      }
    } catch {
      // Ignore invalid URL lines
    }
  }
  return valid;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}
