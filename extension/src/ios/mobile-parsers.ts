import { extractSearchQueryFromUrl, scanSearchPage, type ScannedCard } from '../search-parsers.js';
import type { QuerySpec } from '../types.js';

export type PageMode = 'search' | 'product' | 'other';

const GENERIC_FB_SEARCH_LABELS =
  /^(?:search|search\s+marketplace|search\s+facebook|filters?|sort(?:\s+by)?|local|shipping|clear|back|close|marketplace|today'?s\s+picks|categories|sell|inbox|profile|your\s+listings|saved|notifications?|menu|home|cancel|done)$/i;

export const FB_TYPED_QUERY_STORAGE_KEY = 'cheapcheck_ios_fb_typed_query';

/**
 * Strips Unicode Private Use Area icon-font glyphs (which mobile Facebook Bloks puts inside
 * buttons and which render as tofu/block squares in system fonts), control chars, and UI noise.
 */
export function sanitizeExtractedQuery(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    // Strip BMP Private Use Area (\uE000-\uF8FF), Supplementary PUA surrogate pairs (\uDB80-\uDBFF + \uDC00-\uDFFF), replacement & control chars
    .replace(/[\uE000-\uF8FF\uFFFD\u0000-\u001F\u007F-\u009F\u200B-\u200F\uFEFF]/g, '')
    .replace(/[\uDB80-\uDBFF][\uDC00-\uDFFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 2 || cleaned.length > 90) return '';
  // Must contain at least one real letter or digit (rejects pure symbols / icon glyphs)
  if (!/[a-z0-9]/i.test(cleaned)) return '';
  if (GENERIC_FB_SEARCH_LABELS.test(cleaned)) return '';
  // Reject prices or city/state labels mistakenly picked up from adjacent UI
  if (/^(?:US\s*)?\$[\d,]+(?:\.\d{2})?$/i.test(cleaned)) return '';
  if (/^[A-Za-z .'-]+,\s*[A-Z]{2}(?:\s*·.*)?$/.test(cleaned)) return '';
  return cleaned;
}

export function saveTypedFacebookQuery(query: string): void {
  const clean = sanitizeExtractedQuery(query);
  if (!clean) return;
  try {
    window.sessionStorage.setItem(
      FB_TYPED_QUERY_STORAGE_KEY,
      JSON.stringify({ query: clean, savedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

export function loadTypedFacebookQuery(maxAgeMinutes = 45): string {
  try {
    const raw = window.sessionStorage.getItem(FB_TYPED_QUERY_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { query?: string; savedAt?: number };
    if (!parsed.query || !parsed.savedAt) return '';
    if (Date.now() - parsed.savedAt > maxAgeMinutes * 60 * 1000) return '';
    return sanitizeExtractedQuery(parsed.query);
  } catch {
    return '';
  }
}

/**
 * Detects whether Facebook's mobile/responsive SPA is currently rendering Marketplace
 * even when Safari's address bar stays at `https://www.facebook.com/` or `https://m.facebook.com/`.
 */
export function isFacebookMarketplaceActiveInDom(doc?: Document): boolean {
  if (!doc) return false;
  if (/\bmarketplace\b/i.test(doc.title || '')) return true;

  if (
    doc.querySelector(
      'input[placeholder*="Search Marketplace" i], input[aria-label*="Search Marketplace" i], [role="button"][aria-label*="Search Marketplace" i]'
    )
  ) {
    return true;
  }

  if (
    doc.querySelector(
      '[aria-label*="Marketplace" i][aria-current="page"], [aria-label*="Marketplace" i][aria-selected="true"]'
    )
  ) {
    return true;
  }

  const itemLinks = doc.querySelectorAll(
    'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
  );
  if (itemLinks.length >= 2) return true;

  const headings = Array.from(doc.querySelectorAll('h1, h2, [role="heading"]'));
  const hasMarketplaceHeading = headings.some((el) =>
    /^(?:marketplace|today'?s\s+picks|marketplace\s+search)$/i.test((el.textContent || '').trim())
  );
  if (hasMarketplaceHeading) return true;

  return false;
}

export function detectPageMode(urlStr: string, doc?: Document): PageMode {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();

    // Product detail pages across desktop & mobile subdomains (www / m.)
    if (host.includes('aliexpress.') && /\/item\/\d+\.html/i.test(path)) return 'product';
    if (host.includes('ebay.') && /\/itm\//i.test(path)) return 'product';
    if (host.includes('facebook.') && /\/marketplace\/item\/\d+/i.test(path)) return 'product';
    if (host.includes('mercari.') && /\/(?:us\/)?item\/[a-z0-9]+/i.test(path)) return 'product';
    if (host.includes('amazon.') && /\/(?:dp|gp\/product)\/[a-z0-9]{10}/i.test(path)) return 'product';
    if (host.includes('backmarket.') && /\/p\//i.test(path)) return 'product';
    if (/\/products\/[^/?#]+/i.test(path)) return 'product';

    // Search pages
    const query = extractMobileSearchQuery(urlStr, doc);
    if (query) return 'search';

    // Mobile Facebook SPA often keeps URL at https://www.facebook.com/ or /marketplace/
    // while rendering Marketplace search results or Bloks tiles in-place.
    if (
      host.includes('facebook.') &&
      (/\/marketplace/i.test(path) || isFacebookMarketplaceActiveInDom(doc))
    ) {
      return 'search';
    }

    return 'other';
  } catch {
    return 'other';
  }
}

export function extractMobileSearchQuery(urlStr: string, doc?: Document): string {
  const base = extractSearchQueryFromUrl(urlStr, doc);
  if (base) return base;

  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();

    // Mobile AliExpress search URLs: m.aliexpress.us/wholesale?SearchText=... or /w/wholesale-...
    if (host.includes('aliexpress.')) {
      const kw = u.searchParams.get('keywords') || u.searchParams.get('keyword');
      if (kw) return kw.trim();
    }

    // Mobile Facebook Marketplace SPA search fallback (works even when URL stays https://www.facebook.com/)
    if (
      host.includes('facebook.') &&
      doc &&
      (/\/marketplace/i.test(u.pathname) || isFacebookMarketplaceActiveInDom(doc))
    ) {
      // 1. Explicit Marketplace / search inputs
      const explicitInputs = Array.from(
        doc.querySelectorAll<HTMLInputElement>(
          'input[placeholder*="Search Marketplace" i], input[aria-label*="Search Marketplace" i], input[type="search"], input[role="searchbox"]'
        )
      );
      for (const inp of explicitInputs) {
        if (inp.closest('#cheapcheck-ios-root, #cheapcheck-ext-root')) continue;
        const val = sanitizeExtractedQuery(inp.value || '');
        if (val) return val;
      }

      // 2. Any visible top-of-page text input inside Facebook's header/search bar (Bloks often uses plain <input type="text">)
      const allInputs = Array.from(
        doc.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')
      );
      for (const inp of allInputs) {
        if (inp.closest('#cheapcheck-ios-root, #cheapcheck-ext-root')) continue;
        const rect = typeof inp.getBoundingClientRect === 'function' ? inp.getBoundingClientRect() : null;
        if (rect && (rect.width < 40 || rect.top < -10 || rect.top > 220)) continue;
        const val = sanitizeExtractedQuery(inp.value || '');
        if (val) return val;
      }

      // 3. Document title (e.g., "M1 Max - Marketplace | Facebook")
      const titleMatch =
        (doc.title || '').match(/^(?:\(\d+\)\s*)?(.+?)\s*[-–|]\s*Marketplace\b/i) ||
        (doc.title || '').match(/Search(?: results)? for\s+["“']?([^"”'|]+)["”']?/i);
      if (titleMatch?.[1]) {
        const cleaned = sanitizeExtractedQuery(titleMatch[1]);
        if (cleaned) return cleaned;
      }

      // 4. Clickable Bloks search pill (strictly sanitized to strip private-use icon-font glyphs!)
      const searchButtons = Array.from(
        doc.querySelectorAll<HTMLElement>(
          '[role="search"] [role="button"], [aria-label*="Search Marketplace" i]'
        )
      );
      for (const btn of searchButtons) {
        if (btn.closest('#cheapcheck-ios-root, #cheapcheck-ext-root')) continue;
        const txt = sanitizeExtractedQuery(btn.textContent || '');
        if (txt) return txt;
      }

      // 5. Fallback to the query the user just typed into Facebook's search box in this tab
      const remembered = loadTypedFacebookQuery(45);
      if (remembered) return remembered;
    }

    return '';
  } catch {
    return '';
  }
}

export function scanMobileSearchPage(
  doc: Document,
  pageUrl: string,
  spec: QuerySpec
): ScannedCard[] {
  return scanSearchPage(doc, pageUrl, spec);
}
