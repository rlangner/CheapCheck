import type {
  ExtractedProductPage,
  ListingCondition,
  QuerySpec,
  SearchCardCandidate,
  VariantOption,
} from './types.js';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'srsltid',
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
  '_skw',
  'hash',
  'itmmeta',
  'itmprp',
  'epid',
]);

const DEFAULT_BAIT_EXCLUSIONS = [
  'for parts',
  'not working',
  'broken',
  'box only',
  'empty box',
  'fan shroud',
  'fan shell',
  'heatsink only',
  'cooler only',
  'bracket only',
  'shroud',
];

const CAPACITY_TIERS_GB = [4, 6, 8, 12, 16, 24, 32, 48, 64, 80, 96, 128, 256, 512];

export const ACCESSORY_PATTERNS: RegExp[] = [
  /\bfan\s+shroud\b/i,
  /\bfan\s+shell\b/i,
  /\bshroud\s+(?:for|only)\b/i,
  /\b3d\s*printed\b/i,
  /\bheatsink\s+(?:only|for)\b/i,
  /\bcooler\s+(?:only|for)\b/i,
  /\bradiator\s+(?:only|for)\b/i,
  /\bbracket\s+(?:only|for)\b/i,
  /\bbackplate\s+(?:only|for)\b/i,
  /\bempty\s+box\b/i,
  /\bbox\s+only\b/i,
  /\bfor\s+parts\b/i,
  /\bnot\s+working\b/i,
  /\bdead\s+(?:card|gpu|board)\b/i,
  /\bno\s+gpu\b/i,
  /\bno\s+core\b/i,
  /\bcooling\s+duct\b/i,
  /\bwater\s*block\b/i,
  /\badapter\s+kit\s+for\b/i,
  /\bthermal\s+pad\s+for\b/i,
  /\breplacement\s+fan\s+for\b/i,
  /\bcable\s+(?:only|for)\b/i,
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function unwrapRedirectUrl(rawUrl: string): string {
  let current = rawUrl;
  for (let hop = 0; hop < 3; hop++) {
    try {
      const u = new URL(current);
      const host = u.hostname.toLowerCase();
      const isGoogleRedirect =
        ((host === 'www.google.com' || host === 'google.com' || host.endsWith('.google.com')) &&
          (u.pathname === '/url' || u.pathname === '/aclk' || u.pathname.startsWith('/pagead/aclk'))) ||
        ((host === 'www.googleadservices.com' || host === 'googleadservices.com') &&
          u.pathname.includes('aclk'));

      if (isGoogleRedirect) {
        const target =
          u.searchParams.get('adurl') ||
          u.searchParams.get('q') ||
          u.searchParams.get('url') ||
          u.searchParams.get('ds_dest_url');
        if (target && (target.startsWith('http://') || target.startsWith('https://'))) {
          current = target;
          continue;
        }
      }
      return current;
    } catch {
      return current;
    }
  }
  return current;
}

export function canonicalizeUrl(rawUrl: string): string {
  const unwrapped = unwrapRedirectUrl(rawUrl.trim());
  try {
    const u = new URL(unwrapped);
    u.hash = '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');

    if (host.includes('aliexpress.')) {
      const m = u.pathname.match(/\/item\/(\d+)\.html/i);
      if (m) return `https://www.aliexpress.us/item/${m[1]}.html`;
    }
    if (host === 'ebay.com' || host.endsWith('.ebay.com')) {
      const m = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/i);
      if (m) return `https://www.ebay.com/itm/${m[1]}`;
    }
    if (host === 'amazon.com' || host.endsWith('.amazon.com')) {
      const m = u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
      if (m) return `https://www.amazon.com/dp/${m[1].toUpperCase()}`;
    }
    if (host === 'facebook.com' || host.endsWith('.facebook.com')) {
      const m = u.pathname.match(/\/marketplace\/item\/(\d+)/i);
      if (m) return `https://www.facebook.com/marketplace/item/${m[1]}/`;
    }
    if (host === 'mercari.com' || host.endsWith('.mercari.com')) {
      const m = u.pathname.match(/\/(?:us\/)?item\/([a-z0-9]+)/i);
      if (m) return `https://www.mercari.com/us/item/${m[1]}/`;
    }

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
    return unwrapped;
  }
}

export function extractStoreName(rawUrl: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  try {
    const host = new URL(unwrapRedirectUrl(rawUrl)).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('aliexpress.')) return 'AliExpress';
    if (host.includes('ebay.')) return 'eBay';
    if (host.includes('facebook.')) return 'Facebook Marketplace';
    if (host.includes('mercari.')) return 'Mercari';
    if (host.includes('amazon.')) return 'Amazon';
    if (host.includes('newegg.')) return 'Newegg';
    if (host.includes('walmart.')) return 'Walmart';
    if (host.includes('bestbuy.')) return 'Best Buy';
    if (host.includes('microcenter.')) return 'Micro Center';
    const parts = host.split('.');
    const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Store';
  }
}

export function parsePriceNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
  }
  if (typeof input !== 'string') return null;
  const cleaned = input.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/^free(\s+(?:shipping|delivery))?$/i.test(cleaned)) return 0;

  const match = cleaned.match(
    /(?:US\s*\$|\$|USD\s*|€|£)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
  );
  if (!match) return null;
  const val = Number.parseFloat(match[1].replace(/,/g, ''));
  return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
}

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : val == null ? '' : String(val);
}

export function detectConditionFromText(text: string): ListingCondition {
  const lower = asStr(text).toLowerCase();
  if (
    /\bfor\s+parts\b|\bnot\s+working\b|\bbroken\b|\bdefective\b|\bas[\s-]is\b|\bdead\b/.test(lower)
  ) {
    return 'for_parts';
  }
  if (/\brefurbished\b|\brecertified\b|\brenewed\b/.test(lower)) return 'refurbished';
  if (/\bused\b|\bpre-owned\b|\bpreowned\b|\bopen\s+box\b|\bpulled\b/.test(lower)) return 'used';
  if (/\bbrand\s+new\b|\bnew\s+in\s+box\b|\bfactory\s+sealed\b|\bnewcondition\b/.test(lower)) {
    return 'new';
  }
  return 'unknown';
}

const MODEL_SUFFIX_WORDS = new Set(['ti', 'super', 'xt', 'xtx', 'gre', 'pro', 'ultra', 'max', 'fe']);
const VERSION_PREFIX_WORDS = new Set(['gen', 'mark', 'mk', 'rev', 'series', 'ver', 'version']);

function normalizeCompoundToken(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  const genMatch = s.match(/^gen(?:eration)?\s*-?\s*([1-9])$/i);
  if (genMatch) return `Gen ${genMatch[1]}`;
  const ordGenMatch = s.match(/^([1-9])(?:st|nd|rd|th)\s+gen(?:eration)?$/i);
  if (ordGenMatch) return `Gen ${ordGenMatch[1]}`;
  const appleJoined = s.match(/^(m[1-9])\s*-?\s*(pro|max|ultra)$/i);
  if (appleJoined) {
    const suf = appleJoined[2].charAt(0).toUpperCase() + appleJoined[2].slice(1).toLowerCase();
    return `${appleJoined[1].toUpperCase()} ${suf}`;
  }
  const capMatch = s.match(/^(\d+)\s*(gb|tb|mb)$/i);
  if (capMatch) return `${capMatch[1]}${capMatch[2].toUpperCase()}`;
  const tiMatch = s.match(/^(\d{3,4})\s*-?\s*(ti|super|xt|xtx|gre)$/i);
  if (tiMatch) {
    const suf = tiMatch[2].toLowerCase() === 'ti' ? 'Ti' : tiMatch[2].toUpperCase();
    return `${tiMatch[1]}${suf}`;
  }
  return s;
}

export function parseQueryToSpec(rawQuery: string): QuerySpec {
  const cleaned = rawQuery.replace(/[“”]/g, '"').trim();
  const lower = cleaned.toLowerCase();

  let preferredCondition: QuerySpec['preferredCondition'] = 'any';
  if (/\bbrand\s+new\b|\bnew\s+only\b|\bsealed\b/i.test(cleaned)) {
    preferredCondition = 'new';
  } else if (/\bused\b|\brefurbished\b|\bpre-owned\b/i.test(cleaned)) {
    preferredCondition = 'used';
  }

  const stopWords = new Set([
    'new',
    'used',
    'buy',
    'cheap',
    'cheapest',
    'price',
    'for',
    'the',
    'and',
    'with',
    'only',
    'sale',
    'gpu',
    'card',
    'graphics',
    'video',
  ]);

  const userExclusions: string[] = [];
  const quotedPhrases: string[] = [];

  // 1. Extract explicit search exclusions like -"gen 1" or -parts (used on Google & eBay)
  let remainder = cleaned.replace(/(?:^|\s)-"([^"]+)"/g, (_m, phrase: string) => {
    const norm = normalizeCompoundToken(phrase);
    if (norm.length >= 2) userExclusions.push(norm);
    return ' ';
  });
  remainder = remainder.replace(/(?:^|\s)-([a-z0-9][a-z0-9-]*)/gi, (_m, word: string) => {
    const norm = normalizeCompoundToken(word);
    if (norm.length >= 2) userExclusions.push(norm);
    return ' ';
  });

  // 2. Extract quoted exact phrases (e.g. "gen 2", "m1 max") WITHOUT the literal quote characters
  remainder = remainder.replace(/"([^"]+)"/g, (_m, phrase: string) => {
    const norm = normalizeCompoundToken(phrase);
    if (norm.length >= 2 && !stopWords.has(norm.toLowerCase())) {
      quotedPhrases.push(norm);
    }
    return ' ';
  });

  // 3. Tokenize remaining unquoted text BEFORE dropping 1-char tokens so "gen" + "2" / "mark" + "2" merge intact
  const rawTokens = remainder
    .replace(/["]/g, ' ')
    .split(/[\s,/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1 && !stopWords.has(t.toLowerCase()));

  // Merge adjacent model + suffix tokens (e.g. "3080" + "ti" -> "3080Ti", "m1" + "max" -> "M1 Max")
  // and generation/version pairs (e.g. "gen" + "2" -> "Gen 2", "2nd" + "gen" -> "Gen 2", "mark" + "2" -> "Mark 2")
  const merged: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const cur = rawTokens[i];
    const next = rawTokens[i + 1];

    if (next && VERSION_PREFIX_WORDS.has(cur.toLowerCase()) && /^[1-9]$/.test(next)) {
      if (cur.toLowerCase() === 'gen') {
        merged.push(`Gen ${next}`);
      } else {
        const prefix = cur.charAt(0).toUpperCase() + cur.slice(1).toLowerCase();
        merged.push(`${prefix} ${next}`);
      }
      i++;
      continue;
    }

    if (next && /^([1-9])(?:st|nd|rd|th)$/i.test(cur) && /^gen(?:eration)?$/i.test(next)) {
      merged.push(`Gen ${cur[0]}`);
      i++;
      continue;
    }

    if (next && /^(?:\d{3,4}|m[1-9])$/i.test(cur) && MODEL_SUFFIX_WORDS.has(next.toLowerCase())) {
      const base = /^m[1-9]$/i.test(cur) ? cur.toUpperCase() : cur;
      const sufLower = next.toLowerCase();
      const suf =
        sufLower === 'ti'
          ? 'Ti'
          : sufLower === 'pro' || sufLower === 'max' || sufLower === 'ultra' || sufLower === 'super'
            ? sufLower.charAt(0).toUpperCase() + sufLower.slice(1)
            : next.toUpperCase();
      merged.push(/^m[1-9]$/i.test(cur) ? `${base} ${suf}` : `${base}${suf}`);
      i++;
      continue;
    }

    // Drop remaining standalone 1-character tokens after compound merges
    if (cur.length < 2) continue;

    merged.push(normalizeCompoundToken(cur));
  }

  // Combine unquoted tokens + quoted phrases (preserving quoted phrases even when query is long)
  const combinedMust = [...merged, ...quotedPhrases];
  const mustMatch = Array.from(new Set(combinedMust)).slice(0, 8);

  const excludeTerms = [...userExclusions, ...DEFAULT_BAIT_EXCLUSIONS];
  const gbMatch = lower.match(/\b(\d+)\s*gb\b/);
  if (gbMatch) {
    const wantedGb = Number.parseInt(gbMatch[1], 10);
    for (const tier of CAPACITY_TIERS_GB) {
      if (tier < wantedGb && tier >= Math.max(4, wantedGb / 4)) {
        excludeTerms.unshift(`${tier}GB`);
      }
    }
  }

  const tbMatch = lower.match(/\b(\d+)\s*tb\b/);
  if (tbMatch) {
    const wantedTb = Number.parseInt(tbMatch[1], 10);
    if (wantedTb >= 2) excludeTerms.unshift('1TB', '512GB');
    else if (wantedTb === 1) excludeTerms.unshift('512GB', '256GB');
  }

  return {
    rawQuery: cleaned,
    mustMatch: mustMatch.length > 0 ? mustMatch : cleaned ? [cleaned.replace(/"/g, '').trim()] : [],
    excludeTerms: Array.from(new Set(excludeTerms)),
    preferredCondition,
  };
}

/**
 * Checks if `haystack` contains `term` using strict alphanumeric boundaries and
 * smart whitespace/hyphen tolerance for model numbers & capacities
 * (e.g., "3080Ti" matches "3080 Ti", "3080-Ti", "3080ti", but NOT "3080" or "3060Ti").
 */
export function textContainsTerm(haystack: string, term: string): boolean {
  const safeHaystack = asStr(haystack);
  const cleanTerm = asStr(term).replace(/^["“”]+|["“”]+$/g, '').trim();
  if (!safeHaystack || !cleanTerm) return false;

  // Product generation tokens (e.g., "Gen 2" matches "Gen 2", "Gen-2", "Gen2", "2nd Gen", "G2",
  // but NEVER matches "Gen 1" with an unrelated "2" elsewhere in the title!)
  const genMatch = cleanTerm.match(/^gen(?:eration)?\s*-?\s*([1-9])$/i);
  if (genMatch) {
    const n = genMatch[1];
    const ord = n === '1' ? '1st' : n === '2' ? '2nd' : n === '3' ? '3rd' : `${n}th`;
    const re = new RegExp(
      `(?:^|[^a-z0-9])(?:gen(?:eration)?\\s*-?\\s*${n}|${ord}\\s+gen(?:eration)?|g${n})(?![a-z0-9])`,
      'i'
    );
    return re.test(safeHaystack);
  }

  // Capacity tokens: e.g., 32GB -> matches "32GB", "32 GB", "32G", or "32+1T"/"32/1TB" shorthand;
  // 1TB -> matches "1TB", "1 TB", "1T", "1000GB", "1024GB" (very common on AliExpress PC SKUs like "32G 1T" or "32GB+1T")
  const capMatch = cleanTerm.match(/^(\d+)\s*(gb|tb|mb|w|v|mm|hz)$/i);
  if (capMatch) {
    const num = escapeRegex(capMatch[1]);
    const unit = capMatch[2].toLowerCase();
    if (unit === 'gb') {
      const re = new RegExp(`(?:^|[^a-z0-9])${num}\\s*(?:gb|g)(?![a-z])`, 'i');
      if (re.test(safeHaystack)) return true;
      // Also match AliExpress RAM+Storage shorthand like "32+1T", "32+1TB", "32/1TB", "32+512G"
      const comboRe = new RegExp(
        `(?:^|[^a-z0-9])${num}\\s*[+/]\\s*(?:\\d+\\s*(?:tb|t|gb|g))(?![a-z])`,
        'i'
      );
      return comboRe.test(safeHaystack);
    }
    if (unit === 'tb') {
      const re = new RegExp(`(?:^|[^a-z0-9])${num}\\s*(?:tb|t)(?![a-z])`, 'i');
      if (re.test(safeHaystack)) return true;
      if (capMatch[1] === '1') {
        return /(?:^|[^a-z0-9])(?:1000|1024)\s*(?:gb|g)(?![a-z])/i.test(safeHaystack);
      }
      if (capMatch[1] === '2') {
        return /(?:^|[^a-z0-9])(?:2000|2048)\s*(?:gb|g)(?![a-z])/i.test(safeHaystack);
      }
      return false;
    }
    const re = new RegExp(`(?:^|[^a-z0-9])${num}\\s*${escapeRegex(unit)}(?![a-z])`, 'i');
    return re.test(safeHaystack);
  }

  // Brand synonyms (e.g., sellers often write "MacBook Pro M1 Max" without repeating "Apple")
  const lowerTerm = cleanTerm.toLowerCase();
  if (
    lowerTerm === 'apple' &&
    /\b(?:apple|macbook|mac\s*studio|mac\s*mini|mac\s*pro|imac|ipad|iphone|airpods)\b/i.test(
      safeHaystack
    )
  ) {
    return true;
  }
  if (lowerTerm === 'nvidia' && /\b(?:nvidia|geforce|rtx|gtx|quadro|tesla)\b/i.test(safeHaystack)) {
    return true;
  }
  if (lowerTerm === 'amd' && /\b(?:amd|radeon|ryzen|instinct|epyc)\b/i.test(safeHaystack)) {
    return true;
  }

  // Standalone Apple Silicon chip (e.g. "M1" should match "M1", "M1 Max", and "M1Max" without matching "M2" or "M10")
  if (/^m[1-9]$/i.test(cleanTerm)) {
    const base = escapeRegex(cleanTerm);
    const re = new RegExp(
      `(?:^|[^a-z0-9])${base}(?:(?=\\s*-?(?:pro|max|ultra)\\b)|(?![a-z0-9]))`,
      'i'
    );
    return re.test(safeHaystack);
  }

  // Model + suffix tokens: e.g., "3080Ti", "M1 Max", "7900XTX", "4070Super" -> allow optional space/hyphen before suffix
  const modelSuffixMatch = cleanTerm.match(
    /^([a-z]{0,4}\d{1,4})\s*-?\s*(ti|super|xt|xtx|gre|pro|ultra|max|fe)$/i
  );
  if (modelSuffixMatch) {
    const base = escapeRegex(modelSuffixMatch[1]);
    const suf = escapeRegex(modelSuffixMatch[2]);
    const re = new RegExp(`(?:^|[^a-z0-9])${base}\\s*-?\\s*${suf}(?![a-z0-9])`, 'i');
    return re.test(safeHaystack);
  }

  // Prefix + model number: e.g. "RX580" matches "RX 580", "RX-580", "RX580"; "MI50" matches "MI 50" / "MI50"
  const prefixNumMatch = cleanTerm.match(/^([a-z]{2,4})\s*-?\s*(\d{2,4})$/i);
  if (prefixNumMatch) {
    const prefix = escapeRegex(prefixNumMatch[1]);
    const num = escapeRegex(prefixNumMatch[2]);
    const re = new RegExp(`(?:^|[^a-z0-9])${prefix}\\s*-?\\s*${num}(?![a-z0-9])`, 'i');
    return re.test(safeHaystack);
  }

  // Multi-word or plain token with alphanumeric boundaries
  const parts = cleanTerm.split(/\s+/).map(escapeRegex);
  const re = new RegExp(`(?:^|[^a-z0-9])${parts.join('[\\s-]+')}(?![a-z0-9])`, 'i');
  return re.test(safeHaystack);
}

/**
 * Extracts normalized hardware/GPU model signatures from a piece of text
 * so we can detect competing models (e.g., RX580, RTX 3060Ti, RTX 3070, RTX 3080 non-Ti, MI25, MI60).
 */
export function extractModelSignatures(text: string): string[] {
  const safeText = asStr(text);
  if (!safeText) return [];
  const found = new Set<string>();
  const patterns: RegExp[] = [
    // Branded GPU models: RTX 3080 Ti, GTX 1660 Super, RX 580, RX 6800 XT, RX580, MI50, MI100, Arc A770
    /(?:^|[^a-z0-9])(rtx|gtx|gt|rx|mi|arc)\s*-?\s*([a-z]?\d{2,4})(?:\s*-?\s*(ti\s*super|ti|super|xtx|xt|gre|m|s|d))?(?![a-z0-9])/gi,
    // Standalone 4-digit NVIDIA/AMD GPU model numbers with optional suffix (e.g., "3060Ti", "3080 Ti", "4070 Super", "6700XT")
    /(?:^|[^a-z0-9])((?:10|16|20|30|40|50|60|70|80|90)\d0)(?:\s*-?\s*(ti\s*super|ti|super|xtx|xt|gre|m))?(?![a-z0-9])/gi,
    // Apple Silicon chips: M1, M1 Pro, M1 Max, M1 Ultra, M2 Max, M3 Pro, M4 Max (spaced or joined like M1Max)
    /(?:^|[^a-z0-9])(m[1-9])(?:\s*-?\s*(pro|max|ultra))?(?![a-z0-9])/gi,
  ];

  // Pattern 1: branded models
  for (const m of safeText.matchAll(patterns[0])) {
    const series = m[1].toLowerCase();
    const num = m[2].toLowerCase();
    const suf = (m[3] || '').toLowerCase().replace(/\s+/g, '');
    found.add(`${series}${num}${suf}`);
  }

  // Pattern 2: standalone 4-digit GPU numbers (only if not already captured with a brand prefix)
  for (const m of safeText.matchAll(patterns[1])) {
    const num = m[1].toLowerCase();
    const suf = (m[2] || '').toLowerCase().replace(/\s+/g, '');
    const sig = `${num}${suf}`;
    const alreadyPrefixed = Array.from(found).some((f) => f.endsWith(sig));
    if (!alreadyPrefixed) {
      found.add(sig);
    }
  }

  // Pattern 3: Apple Silicon chips
  for (const m of safeText.matchAll(patterns[2])) {
    const chip = m[1].toLowerCase();
    const suf = (m[2] || '').toLowerCase();
    found.add(`${chip}${suf}`);
  }

  return Array.from(found);
}

function modelSignatureMatchesQuery(sig: string, spec: QuerySpec): boolean {
  const querySigs = extractModelSignatures(
    `${spec.rawQuery} ${spec.mustMatch.join(' ')}`
  );
  if (querySigs.length === 0) return true;

  for (const qs of querySigs) {
    if (sig === qs) return true;
    // Allow "3080ti" to match "rtx3080ti" and vice versa, as long as the exact number+suffix matches!
    const stripBrand = (s: string) => s.replace(/^(rtx|gtx|gt|rx|mi|arc)/, '');
    const sigBrand = sig.match(/^(rtx|gtx|gt|rx|mi|arc)/)?.[1] || '';
    const qsBrand = qs.match(/^(rtx|gtx|gt|rx|mi|arc)/)?.[1] || '';
    if (sigBrand && qsBrand && sigBrand !== qsBrand) continue;
    if (stripBrand(sig) === stripBrand(qs)) return true;
  }
  return false;
}

/**
 * Returns a conflicting model signature (e.g., "rx580", "rtx3060ti", "3080") if `text`
 * mentions a different hardware model than the one requested in `spec` (and does NOT mention the requested one).
 */
export function findConflictingModel(text: string, spec: QuerySpec): string | null {
  const querySigs = extractModelSignatures(`${spec.rawQuery} ${spec.mustMatch.join(' ')}`);
  if (querySigs.length === 0) return null;

  const textSigs = extractModelSignatures(text);
  if (textSigs.length === 0) return null;

  const hasRequested = textSigs.some((s) => modelSignatureMatchesQuery(s, spec));
  const conflicting = textSigs.find((s) => !modelSignatureMatchesQuery(s, spec));

  if (!hasRequested && conflicting) {
    return conflicting.toUpperCase();
  }
  return null;
}

/**
 * Extracts single-digit product generations (Gen 1..Gen 9, 1st..9th Gen) while ignoring
 * Intel 10th-15th Gen CPU labels so e.g. a ThinkPad T15g Gen 2 with an 11th Gen Intel CPU matches cleanly.
 */
function extractProductGenerations(text: string): string[] {
  const safeText = asStr(text);
  if (!safeText) return [];
  const found = new Set<string>();
  for (const m of safeText.matchAll(/(?:^|[^a-z0-9])gen(?:eration)?\s*-?\s*([1-9])(?![a-z0-9])/gi)) {
    found.add(`gen ${m[1]}`);
  }
  for (const m of safeText.matchAll(
    /(?:^|[^a-z0-9])([1-9])(?:st|nd|rd|th)\s+gen(?:eration)?(?![a-z0-9])/gi
  )) {
    found.add(`gen ${m[1]}`);
  }
  return Array.from(found);
}

export function findConflictingGeneration(text: string, spec: QuerySpec): string | null {
  const wantedGens = extractProductGenerations(spec.mustMatch.join(' '));
  if (wantedGens.length === 0) return null;
  const textGens = extractProductGenerations(text);
  if (textGens.length === 0) return null;
  const hasWanted = textGens.some((g) => wantedGens.includes(g));
  const conflicting = textGens.find((g) => !wantedGens.includes(g));
  if (!hasWanted && conflicting) {
    return conflicting.toUpperCase();
  }
  return null;
}

/**
 * Identifies "key distinguishing tokens" in spec.mustMatch that MUST appear on the variant
 * itself when a listing is a multi-model or multi-tier listing (e.g., model numbers like "3080Ti", "MI50",
 * and capacities like "32GB").
 */
function getDistinguishingSpecTokens(spec: QuerySpec): string[] {
  return spec.mustMatch.filter((t) => /\d/.test(t));
}

export function findAccessoryBaitHit(text: string): string | null {
  const safeText = asStr(text);
  if (!safeText) return null;
  for (const rx of ACCESSORY_PATTERNS) {
    const m = safeText.match(rx);
    if (m) return m[0];
  }
  return null;
}

/**
 * Strips comparison/spam clauses from seller descriptions so phrases like
 * "compare with RTX 3080Ti" or "faster than RTX 4090" don't falsely match specs.
 */
function stripComparisonSpam(text: string): string {
  const safeText = asStr(text);
  if (!safeText) return '';
  return safeText.replace(
    /\b(?:compare(?:d)?\s+(?:to|with)|better\s+than|faster\s+than|similar\s+to|upgrade\s+from|alternative\s+to|not\s+(?:a|an)|instead\s+of)\b[^.;!\n]{0,90}/gi,
    ' '
  );
}

/**
 * Checks whether a capacity mention (like "8GB") appears solely as GPU VRAM right after a GPU model
 * (e.g., "RTX 4060 8GB" on a 32GB RAM laptop), so we don't falsely treat GPU VRAM as wrong system RAM.
 */
function isGpuVramCapacityMention(text: string, capTerm: string): boolean {
  const safeText = asStr(text);
  const m = asStr(capTerm).trim().match(/^(\d+)\s*(gb|g)$/i);
  if (!safeText || !m) return false;
  const num = escapeRegex(m[1]);
  const gpuCapRe = new RegExp(
    `(?:rtx|gtx|rx|geforce|radeon|quadro)\\s*[a-z]?\\d{3,4}(?:\\s*-?\\s*(?:ti|super|xt|xtx|m))?\\s*${num}\\s*(?:gb|g)(?![a-z0-9])`,
    'i'
  );
  if (!gpuCapRe.test(safeText)) return false;
  const stripped = safeText.replace(new RegExp(gpuCapRe.source, 'gi'), ' ');
  return !textContainsTerm(stripped, capTerm);
}

/**
 * Zero-network instant triage on search result cards (Google / AliExpress / eBay)
 */
export function triageSearchCard(
  card: Pick<SearchCardCandidate, 'title' | 'isAuction' | 'conditionText'>,
  spec: QuerySpec
): { status: 'ok' | 'likely_bait' | 'auction'; reason?: string } {
  if (card.isAuction && !spec.includeAuctions) {
    return { status: 'auction', reason: 'Active auction (not Buy It Now)' };
  }

  if (card.conditionText && detectConditionFromText(card.conditionText) === 'for_parts') {
    return { status: 'likely_bait', reason: 'For parts / not working' };
  }

  const baitHit = findAccessoryBaitHit(card.title);
  if (baitHit) {
    return { status: 'likely_bait', reason: `Accessory / part ("${baitHit}")` };
  }

  // Reject wrong-model or wrong-generation cards immediately (e.g., RX580 for RTX 3080Ti, or Gen 1 for Gen 2)
  const conflict = findConflictingModel(card.title, spec);
  if (conflict) {
    return { status: 'likely_bait', reason: `Wrong model (${conflict})` };
  }
  const genConflict = findConflictingGeneration(card.title, spec);
  if (genConflict) {
    return { status: 'likely_bait', reason: `Wrong generation (${genConflict})` };
  }

  // Require key distinguishing tokens (e.g., "3080Ti", "MI50") to appear in the search card title
  const keyTokens = getDistinguishingSpecTokens(spec);
  for (const token of keyTokens) {
    const isCapacity = /^\d+(gb|tb|mb)$/i.test(token.replace(/\s+/g, ''));
    if (!isCapacity && !textContainsTerm(card.title, token)) {
      return { status: 'likely_bait', reason: `Missing ${token}` };
    }
  }

  // Check if title explicitly has an excluded capacity tier WITHOUT mentioning the required capacity tier
  for (const ex of spec.excludeTerms) {
    if (!textContainsTerm(card.title, ex)) continue;
    const isCapacity = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ''));
    if (isCapacity) {
      if (isGpuVramCapacityMention(card.title, ex)) continue;
      const requestedCaps = spec.mustMatch.filter((m) =>
        /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ''))
      );
      const titleAlsoHasRequestedCap = requestedCaps.some((cap) =>
        textContainsTerm(card.title, cap)
      );
      if (!titleAlsoHasRequestedCap) {
        return { status: 'likely_bait', reason: `Wrong tier (${ex})` };
      }
    } else {
      return { status: 'likely_bait', reason: `Excluded term ("${ex}")` };
    }
  }

  return { status: 'ok' };
}

export interface MatchDecision {
  matches: boolean;
  confidence: 'high' | 'ambiguous';
  selectedVariantId: string | null;
  selectedVariantLabel: string | null;
  verifiedItemPrice: number | null;
  shippingPrice: number | null;
  condition: ListingCondition;
  reason: string;
}

const GENERIC_PLACEHOLDER_VARIANT = /^(?:option|sku|variant|color)\s*#?\d+$/i;

export function matchExtractedPage(rawPage: ExtractedProductPage, spec: QuerySpec): MatchDecision {
  const page: ExtractedProductPage = {
    ...rawPage,
    title: asStr(rawPage?.title),
    description: asStr(rawPage?.description),
    specsText: rawPage?.specsText ? asStr(rawPage.specsText) : undefined,
    variants: Array.isArray(rawPage?.variants)
      ? rawPage.variants.map((v) => ({
          ...v,
          label: asStr(v?.label),
          attributes: v?.attributes && typeof v.attributes === 'object' ? v.attributes : {},
        }))
      : [],
  };
  const baseCond = page.condition;

  if (page.isAuction && !spec.includeAuctions) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: active auction listing (Buy It Now required).',
    };
  }

  if (baseCond === 'for_parts') {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: 'for_parts',
      reason: 'Rejected: For Parts / Not Working condition.',
    };
  }

  if (spec.preferredCondition === 'new' && (baseCond === 'used' || baseCond === 'refurbished')) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: condition is ${baseCond}, but New was requested.`,
    };
  }

  const titleBait = findAccessoryBaitHit(page.title);
  if (titleBait) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: accessory or broken item ("${titleBait}").`,
    };
  }

  // Reject right away if page title is strictly for a different model (e.g., RX580 or RTX 3060Ti)
  const titleModelConflict = findConflictingModel(page.title, spec);
  if (titleModelConflict) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: listing is for ${titleModelConflict}, not ${spec.rawQuery}.`,
    };
  }
  const titleGenConflict = findConflictingGeneration(page.title, spec);
  if (titleGenConflict) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: listing is ${titleGenConflict}, not ${spec.rawQuery}.`,
    };
  }

  // Multi-variant listing evaluation
  if (page.variants.length > 0) {
    const queryModelSigs = extractModelSignatures(`${spec.rawQuery} ${spec.mustMatch.join(' ')}`);
    const titleSigs = extractModelSignatures(page.title);
    const titleMentionsMultipleModels =
      titleSigs.length > 1 && titleSigs.some((s) => !modelSignatureMatchesQuery(s, spec));

    // Check if ANY variant on this page mentions a model signature or capacity (meaning variants choose the model/tier!)
    const variantsSpecifyModels = page.variants.some((v) => {
      const vt = `${v.label} ${Object.values(v.attributes).join(' ')}`;
      return extractModelSignatures(vt).length > 0;
    });

    const capacityMusts = spec.mustMatch.filter((m) =>
      /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ''))
    );
    const titleMentionsMultipleCaps =
      capacityMusts.length > 0 &&
      spec.excludeTerms.some(
        (ex) => /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, '')) && textContainsTerm(page.title, ex)
      );
    const variantsSpecifyCaps =
      capacityMusts.length > 0 &&
      page.variants.some((v) => /\b\d+\s*(?:gb|g|tb)\b/i.test(`${v.label} ${Object.values(v.attributes).join(' ')}`));

    const requireModelOnVariant =
      queryModelSigs.length > 0 && (titleMentionsMultipleModels || variantsSpecifyModels);
    const requireCapOnVariant =
      capacityMusts.length > 0 && (titleMentionsMultipleCaps || variantsSpecifyCaps);

    const modelTokens = getDistinguishingSpecTokens(spec).filter(
      (t) => !/^\d+(gb|tb|mb)$/i.test(t.replace(/\s+/g, ''))
    );

    const allVariantTexts = page.variants.map((v) =>
      `${v.label} ${Object.entries(v.attributes)
        .map(([k, val]) => `${k} ${val}`)
        .join(' ')}`.trim()
    );

    // If a requested feature token (like "rtx", "32GB", "1TB", "OLED") is present on SOME variants
    // and absent on others, the variation picker itself chooses that feature — so it MUST appear
    // on the matched variant itself (never inherited from a keyword-stuffed listing title!).
    const variantRequiredTokens = spec.mustMatch.filter((tok) => {
      const someHas = allVariantTexts.some((vt) => textContainsTerm(vt, tok));
      const someLacks = allVariantTexts.some((vt) => !textContainsTerm(vt, tok));
      return someHas && someLacks;
    });

    // If the user explicitly asked for RTX and ANY variant has a GPU/Graphics dimension or names a GPU,
    // require the matched variant itself to confirm RTX (e.g., reject 32GB+1TB Intel Iris Xe configs
    // on listings where RTX is only offered on lower tiers).
    const wantsRtx = spec.mustMatch.some((m) => /^rtx$/i.test(m.trim())) || /\brtx\b/i.test(spec.rawQuery);
    const gpuAttrKeyRe = /\b(?:gpu|graphics|video\s*card|vga|display\s*adapter)\b/i;
    const nonRtxGpuRe =
      /\b(?:intel\s+(?:uhd|hd|iris|arc|integrated)|integrated\s+graphics|amd\s+radeon|radeon\s+(?:graphics|rx|pro|vega)|gtx\s*\d{3,4}|quadro\b|geforce\s+mx\d{3}|mx\d{3}\b|no\s+(?:dedicated\s+)?gpu|without\s+gpu|no\s+rtx)\b/i;
    const variantsHaveGpuDimension = page.variants.some((v, idx) => {
      const hasGpuAttr = Object.keys(v.attributes).some((k) => gpuAttrKeyRe.test(k));
      return hasGpuAttr || /\brtx\b/i.test(allVariantTexts[idx]) || nonRtxGpuRe.test(allVariantTexts[idx]);
    });

    const evaluated = page.variants.map((v: VariantOption, idx: number) => {
      const variantText = allVariantTexts[idx];
      const combined = `${page.title} ${variantText}`;

      let excludedBy: string | null = findAccessoryBaitHit(variantText);

      // Reject any variant that explicitly names a different model or generation (e.g., RX580, Gen 1 when Gen 2 wanted)
      if (!excludedBy) {
        const varConflict = findConflictingModel(variantText, spec);
        if (varConflict) {
          excludedBy = `wrong model ${varConflict}`;
        }
      }
      if (!excludedBy) {
        const varGenConflict = findConflictingGeneration(variantText, spec);
        if (varGenConflict) {
          excludedBy = `wrong generation ${varGenConflict}`;
        }
      }

      // When RTX is requested and the listing's variants choose the GPU, reject any non-RTX variant
      if (!excludedBy && wantsRtx && !/\brtx\b/i.test(variantText)) {
        if (nonRtxGpuRe.test(variantText) || variantsHaveGpuDimension) {
          excludedBy = 'variant does not include RTX GPU';
        }
      }

      const variantHasAllCaps =
        capacityMusts.length > 0 && capacityMusts.every((cap) => textContainsTerm(variantText, cap));

      if (!excludedBy) {
        for (const ex of spec.excludeTerms) {
          if (textContainsTerm(variantText, ex)) {
            const isCapEx = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ''));
            // If this variant already explicitly confirms all requested capacities (e.g., "32GB 1TB (16GBx2)" or "32GB 1TB RTX 4060 8GB"),
            // don't reject it because of a lower auto-excluded capacity mention on a sub-component.
            if (isCapEx && variantHasAllCaps) continue;
            excludedBy = ex;
            break;
          }
        }
      }

      // Never trust generic unnamed placeholders ("Option 1", "SKU 2") on multi-model / multi-tier listings
      const isUnnamedPlaceholder =
        GENERIC_PLACEHOLDER_VARIANT.test(v.label.trim()) &&
        Object.keys(v.attributes).length === 0;
      if (!excludedBy && isUnnamedPlaceholder && (requireModelOnVariant || requireCapOnVariant)) {
        excludedBy = 'unverified generic SKU label';
      }

      const missingMust = spec.mustMatch.filter((m) => !textContainsTerm(combined, m));

      // Crucial: when variants select between models (or title stuffs multiple models),
      // the VARIANT ITSELF must explicitly confirm the requested model (e.g., "3080Ti")!
      const missingModelOnVariant =
        requireModelOnVariant &&
        modelTokens.some((tok) => !textContainsTerm(variantText, tok));

      const missingCapOnVariant =
        requireCapOnVariant &&
        capacityMusts.some((cap) => !textContainsTerm(variantText, cap));

      const missingVariantRequiredToken = variantRequiredTokens.some(
        (tok) => !textContainsTerm(variantText, tok)
      );

      const matchedAll =
        missingMust.length === 0 &&
        !missingModelOnVariant &&
        !missingCapOnVariant &&
        !missingVariantRequiredToken &&
        !excludedBy;
      const itemPrice = v.price ?? page.basePrice ?? Number.POSITIVE_INFINITY;
      const ship = v.shippingPrice ?? page.shippingPrice ?? 0;

      return {
        v,
        totalPrice: itemPrice + ship,
        matchedAll,
        excludedBy,
      };
    });

    const inStockMatches = evaluated
      .filter((x) => x.matchedAll && x.v.inStock && x.v.price !== null)
      .sort((a, b) => a.totalPrice - b.totalPrice);

    if (inStockMatches.length > 0) {
      const best = inStockMatches[0];
      const cheaperSkipped = evaluated
        .filter((x) => !x.matchedAll && x.v.price !== null && x.v.price < (best.v.price ?? Infinity))
        .sort((a, b) => (a.v.price ?? Infinity) - (b.v.price ?? Infinity))[0];

      const skipNote = cheaperSkipped
        ? `; skipped cheaper option "${cheaperSkipped.v.label}" ($${cheaperSkipped.v.price?.toFixed(2)})`
        : '';

      return {
        matches: true,
        confidence: 'high',
        selectedVariantId: best.v.id,
        selectedVariantLabel: best.v.label,
        verifiedItemPrice: best.v.price,
        shippingPrice: best.v.shippingPrice ?? page.shippingPrice,
        condition: baseCond,
        reason: `Matched "${best.v.label}" ($${best.v.price?.toFixed(2)})${skipNote}.`,
      };
    }

    const oosMatch = evaluated.find((x) => x.matchedAll && !x.v.inStock);
    if (oosMatch) {
      return {
        matches: false,
        confidence: 'high',
        selectedVariantId: oosMatch.v.id,
        selectedVariantLabel: oosMatch.v.label,
        verifiedItemPrice: oosMatch.v.price,
        shippingPrice: oosMatch.v.shippingPrice ?? page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: matching variant "${oosMatch.v.label}" is out of stock.`,
      };
    }

    const sample = page.variants
      .slice(0, 3)
      .map((v) => v.label)
      .join(', ');
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: no variant matched (${spec.mustMatch.join(', ')}). Options found: ${sample}.`,
    };
  }

  // Single-variant page
  if (!page.inStock) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: out of stock.',
    };
  }

  // Reject keyword-stuffed multi-model title when we couldn't extract variant pricing
  const singleTitleSigs = extractModelSignatures(page.title);
  if (
    singleTitleSigs.length > 1 &&
    singleTitleSigs.some((s) => !modelSignatureMatchesQuery(s, spec))
  ) {
    return {
      matches: false,
      confidence: 'ambiguous',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: title lists multiple models (${singleTitleSigs.join(', ').toUpperCase()}) without verified per-variant pricing.`,
    };
  }

  const sanitizedDetails = [page.specsText || '', stripComparisonSpam(page.description || '')]
    .filter(Boolean)
    .join(' ');
  const fullListingText = `${page.title} ${sanitizedDetails}`.trim();

  // Check excluded terms on title, while allowing valid multi-component devices (e.g., 32GB RAM laptop with RTX 4060 8GB VRAM)
  const requestedCaps = spec.mustMatch.filter((m) =>
    /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ''))
  );
  const allRequestedCapsConfirmed =
    requestedCaps.length > 0 && requestedCaps.every((cap) => textContainsTerm(fullListingText, cap));

  // Reject single-variant pages whose title clearly advertises configurable multi-tier ranges
  // (e.g., "Up to 32GB RAM", "Up to 1TB SSD", "16GB/32GB", "512GB/1TB") when no variants were extracted.
  if (
    requestedCaps.length > 0 &&
    /\b(?:up\s+to\s+\d+\s*(?:gb|tb)|\d+\s*(?:gb|tb)\s*[/|]\s*\d+\s*(?:gb|tb)|\d+\s*(?:gb|tb)\s*-\s*\d+\s*(?:gb|tb))\b/i.test(
      page.title
    )
  ) {
    return {
      matches: false,
      confidence: 'ambiguous',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: title advertises configurable capacity tiers without verified per-variant pricing.',
    };
  }

  for (const ex of spec.excludeTerms) {
    if (textContainsTerm(page.title, ex)) {
      const isCap = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ''));
      if (isCap) {
        const isSlashedMultiTierTitle = /\b\d+\s*(?:gb|tb)\s*[/|-]\s*\d+\s*(?:gb|tb)\b/i.test(
          page.title
        );
        if (
          !isSlashedMultiTierTitle &&
          (isGpuVramCapacityMention(page.title, ex) || allRequestedCapsConfirmed)
        ) {
          continue;
        }
        return {
          matches: false,
          confidence: 'ambiguous',
          selectedVariantId: null,
          selectedVariantLabel: null,
          verifiedItemPrice: page.basePrice,
          shippingPrice: page.shippingPrice,
          condition: baseCond,
          reason: `Rejected: title mentions excluded tier "${ex}" without verified variant breakdown.`,
        };
      }
      return {
        matches: false,
        confidence: 'high',
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: title contains excluded term "${ex}".`,
      };
    }
  }

  // Reject placeholder $0/$1 bait prices common on Facebook Marketplace
  if (
    page.extractor === 'facebook' &&
    page.basePrice !== null &&
    page.basePrice <= 1 &&
    page.variants.length === 0
  ) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: placeholder price ($0 / $1) on Facebook Marketplace.',
    };
  }

  // Check description for obvious broken/for-parts/no-display/box-only disclosures on peer-to-peer marketplaces
  if (page.extractor === 'facebook' || page.extractor === 'mercari') {
    const descBait = findAccessoryBaitHit(page.description);
    if (descBait) {
      return {
        matches: false,
        confidence: 'high',
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: description discloses accessory or defect ("${descBait}").`,
      };
    }
    if (/\bno\s+display\b|\bartifacting\b|\bdoes\s+not\s+work\b|\bdoesn'?t\s+work\b|\bneeds\s+repair\b|\bbroken\s+fan\b|\bno\s+video\s+output\b/i.test(page.description)) {
      return {
        matches: false,
        confidence: 'high',
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: 'for_parts',
        reason: 'Rejected: description indicates card is defective / not working.',
      };
    }
  }

  // If title had no explicit model signature, check if specs/description reveals a conflicting model
  if (singleTitleSigs.length === 0) {
    const detailsConflict = findConflictingModel(sanitizedDetails, spec);
    if (detailsConflict) {
      return {
        matches: false,
        confidence: 'high',
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: page specs indicate ${detailsConflict}, not ${spec.rawQuery}.`,
      };
    }
  }

  // Allow page specs & sanitized description to confirm specs omitted from the title (e.g., "RTX" in Mercari specs)
  const missingFromTitle = spec.mustMatch.filter((m) => !textContainsTerm(page.title, m));
  const missingEverywhere = missingFromTitle.filter((m) => !textContainsTerm(fullListingText, m));

  if (missingEverywhere.length > 0) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: listing title and page specs missing required spec(s): ${missingEverywhere.join(', ')}.`,
    };
  }

  if (page.basePrice === null) {
    return {
      matches: false,
      confidence: 'high',
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: null,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: no valid price detected on page.',
    };
  }

  const confirmedInSpecs = missingFromTitle.filter((m) => textContainsTerm(sanitizedDetails, m));
  const specsNote =
    confirmedInSpecs.length > 0
      ? ` (confirmed via page specs/details: ${confirmedInSpecs.join(', ')})`
      : '';

  return {
    matches: true,
    confidence: 'high',
    selectedVariantId: null,
    selectedVariantLabel: 'Standard listing',
    verifiedItemPrice: page.basePrice,
    shippingPrice: page.shippingPrice,
    condition: baseCond,
    reason: `Verified match for ${spec.mustMatch.join(', ')}${specsNote}.`,
  };
}
