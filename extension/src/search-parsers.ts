import {
  canonicalizeUrl,
  extractStoreName,
  parsePriceNumber,
  triageSearchCard,
  unwrapRedirectUrl,
} from './matcher.js';
import type { QuerySpec, SearchCardCandidate } from './types.js';

export interface ScannedCard {
  candidate: SearchCardCandidate;
  element: HTMLElement;
}

const NON_RETAIL_HOSTS = new Set([
  'google.com',
  'reddit.com',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'techpowerup.com',
  'tomshardware.com',
  'videocardz.com',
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

const KNOWN_SHOPPING_HOST_PATTERNS = [
  /aliexpress\./i,
  /ebay\./i,
  /amazon\./i,
  /newegg\./i,
  /walmart\./i,
  /bestbuy\./i,
  /microcenter\./i,
  /bhphotovideo\./i,
  /serversupply\./i,
  /alibaba\./i,
  /dhgate\./i,
  /rakuten\./i,
  /mercari\./i,
  /target\./i,
  /cdw\./i,
  /provantage\./i,
];

export function extractSearchQueryFromUrl(urlStr: string, doc?: Document): string {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    if (host.includes('google.')) {
      return (u.searchParams.get('q') || '').trim();
    }
    if (host.includes('ebay.')) {
      const param = (u.searchParams.get('_nkw') || u.searchParams.get('q') || '').trim();
      if (param) return param;
      const shopMatch = u.pathname.match(/\/shop\/([^/?#]+)/i);
      if (shopMatch) {
        return decodeURIComponent(shopMatch[1]).replace(/[-+]+/g, ' ').trim();
      }
      if (doc) {
        const inputVal = doc
          .querySelector<HTMLInputElement>('#gh-ac, input[name="_nkw"]')
          ?.value?.trim();
        if (inputVal) return inputVal;
        const headingBold = doc
          .querySelector('.srp-controls__count-heading .BOLD:last-child, h1.b-pageheader')
          ?.textContent?.trim();
        if (headingBold) return headingBold;
      }
      return '';
    }
    if (host.includes('aliexpress.')) {
      const st = u.searchParams.get('SearchText') || u.searchParams.get('q');
      if (st) return st.trim();
      const m = u.pathname.match(/\/w\/wholesale-([^/.]+)\.html/i);
      if (m) return decodeURIComponent(m[1]).replace(/[-+]+/g, ' ').trim();
    }
    if (host.includes('facebook.')) {
      if (!/\/marketplace(?:\/[^/]+)?\/search/i.test(u.pathname)) return '';
      return (u.searchParams.get('query') || u.searchParams.get('q') || '').trim();
    }
    if (host.includes('mercari.')) {
      if (!/\/(?:us\/)?search/i.test(u.pathname)) return '';
      return (u.searchParams.get('keyword') || u.searchParams.get('q') || '').trim();
    }
    return '';
  } catch {
    return '';
  }
}

function isNonRetailUrl(rawUrl: string): boolean {
  try {
    const u = new URL(unwrapRedirectUrl(rawUrl));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    // Allow Facebook Marketplace item listings even though regular facebook.com is ignored
    if (
      (host === 'facebook.com' || host.endsWith('.facebook.com')) &&
      /\/marketplace\/item\/\d+/i.test(u.pathname)
    ) {
      return false;
    }
    for (const bad of NON_RETAIL_HOSTS) {
      if (host === bad || host.endsWith(`.${bad}`)) return true;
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

function isKnownProductUrl(rawUrl: string): boolean {
  try {
    const u = new URL(unwrapRedirectUrl(rawUrl));
    const host = u.hostname.toLowerCase();
    if (host.includes('aliexpress.') && /\/item\/\d+\.html/i.test(u.pathname)) return true;
    if (host.includes('ebay.') && /\/itm\//i.test(u.pathname)) return true;
    if (host.includes('facebook.') && /\/marketplace\/item\/\d+/i.test(u.pathname)) return true;
    if (host.includes('mercari.') && /\/(?:us\/)?item\/[a-z0-9]+/i.test(u.pathname)) return true;
    if (host.includes('amazon.') && /\/(?:dp|gp\/product)\//i.test(u.pathname)) return true;
    if (/\/products?\/[^/?#]+/i.test(u.pathname)) return true;
    return KNOWN_SHOPPING_HOST_PATTERNS.some((rx) => rx.test(host));
  } catch {
    return false;
  }
}

function extractFirstDollarPrice(text: string): { price: number | null; isRange: boolean } {
  const rangeMatch = text.match(/\$\s?[\d,]+(?:\.\d{2})?\s*(?:to|-|–)\s*\$\s?[\d,]+(?:\.\d{2})?/i);
  const priceMatch = text.match(/(?:US\s*\$|\$)\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/);
  return {
    price: priceMatch ? parsePriceNumber(priceMatch[1]) : null,
    isRange: Boolean(rangeMatch),
  };
}

export function scanSearchPage(doc: Document, pageUrl: string, spec: QuerySpec): ScannedCard[] {
  let host = '';
  try {
    host = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    return [];
  }

  if (host.includes('aliexpress.')) {
    return scanAliExpressSearch(doc, spec);
  }
  if (host.includes('ebay.')) {
    return scanEbaySearch(doc, spec);
  }
  if (host.includes('facebook.')) {
    return scanFacebookMarketplaceSearch(doc, spec);
  }
  if (host.includes('mercari.')) {
    return scanMercariSearch(doc, spec);
  }
  if (host.includes('google.')) {
    return scanGoogleSearch(doc, spec);
  }
  return [];
}

/**
 * Attempts to locate a real `/marketplace/item/<id>/` URL associated with a mobile Facebook
 * Bloks listing tile by inspecting descendant/ancestor anchors, data attributes, and live
 * React fiber/props (when running in page MAIN world).
 */
export function extractFacebookListingUrlFromTile(tile: HTMLElement): string | null {
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://www.facebook.com';

  const normalizeItemUrl = (raw: string): string | null => {
    const m = raw.match(/\/(?:marketplace\/item|commerce\/listing)\/(\d{8,20})/i);
    if (m) return `${origin}/marketplace/item/${m[1]}/`;
    return null;
  };

  // 1. Direct or nearby anchor href
  const link =
    tile.querySelector<HTMLAnchorElement>(
      'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
    ) ||
    (tile.closest('a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]') as
      | HTMLAnchorElement
      | null);
  if (link?.href) {
    const norm = normalizeItemUrl(link.href);
    if (norm) return norm;
  }

  // 2. Scan data-* attributes on tile & immediate children
  const attrNodes: Element[] = [tile, ...Array.from(tile.querySelectorAll('[href], [data-href], [data-url], [data-lynx-uri]')).slice(0, 6)];
  for (const el of attrNodes) {
    for (const attr of Array.from(el.attributes || [])) {
      if (attr.value && attr.value.includes('marketplace/item/')) {
        const norm = normalizeItemUrl(attr.value);
        if (norm) return norm;
      }
    }
  }

  // 3. Inspect React props / fiber on tile and a few descendants/ancestors for listing_id or href
  const seenObjs = new Set<unknown>();
  const findIdInObject = (obj: unknown, depth: number): string | null => {
    if (!obj || typeof obj !== 'object' || depth > 5 || seenObjs.has(obj)) return null;
    seenObjs.add(obj);
    if (Array.isArray(obj)) {
      for (const item of obj.slice(0, 12)) {
        const hit = findIdInObject(item, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const rec = obj as Record<string, unknown>;
    for (const k of ['href', 'url', 'uri', 'link', 'targetUrl']) {
      if (typeof rec[k] === 'string') {
        const norm = normalizeItemUrl(rec[k] as string);
        if (norm) return norm;
      }
    }
    for (const k of ['listing_id', 'listingId', 'marketplace_listing_id', 'item_id', 'target_id']) {
      const v = rec[k];
      if ((typeof v === 'string' || typeof v === 'number') && /^\d{10,20}$/.test(String(v))) {
        return `${origin}/marketplace/item/${String(v)}/`;
      }
    }
    const keys = Object.keys(rec).slice(0, 24);
    for (const k of keys) {
      if (k === 'children' || k === 'return' || k === 'sibling' || k === 'child' || k === 'stateNode') {
        continue;
      }
      const val = rec[k];
      if (val && typeof val === 'object') {
        const hit = findIdInObject(val, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };

  const candidates: Element[] = [
    tile,
    ...(tile.parentElement ? [tile.parentElement] : []),
    ...Array.from(tile.querySelectorAll('a, img, [role="button"]')).slice(0, 5),
  ];
  for (const el of candidates) {
    const reactKeys = Object.keys(el).filter((k) =>
      k.startsWith('__reactProps$') || k.startsWith('__reactFiber$')
    );
    for (const rk of reactKeys) {
      const val = (el as unknown as Record<string, unknown>)[rk];
      const propsToCheck =
        rk.startsWith('__reactFiber$') && val && typeof val === 'object'
          ? (val as Record<string, unknown>).memoizedProps
          : val;
      const hit = findIdInObject(propsToCheck, 0);
      if (hit) return hit;
    }
  }

  return null;
}

function makeDeterministicFbTileKey(
  title: string,
  price: number | null,
  seen: Set<string>
): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'item';
  const base = `fb-tile://${slug}-${price !== null ? Math.round(price * 100) : 'na'}`;
  if (!seen.has(base)) return base;
  let n = 2;
  while (seen.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function scanFacebookMarketplaceSearch(doc: Document, spec: QuerySpec): ScannedCard[] {
  const seen = new Set<string>();
  const out: ScannedCard[] = [];

  const isMetaOrPriceLine = (line: string): boolean => {
    if (/^free$/i.test(line)) return true;
    if (
      /^(?:(?:US|CA|AU)\s*)?\$[\d,]+(?:\.\d{2})?(?:\s+(?:(?:US|CA|AU)\s*)?\$[\d,]+(?:\.\d{2})?)*$/i.test(
        line
      )
    ) {
      return true;
    }
    if (
      /^(?:sold|pending|just listed|sponsored|ships to you|local pickup|free shipping|price drop(?:ped)?|save \$[\d,]+|\d+%\s*off|new|used|deal|top pick|saved|save)$/i.test(
        line
      )
    ) {
      return true;
    }
    if (
      /^(?:\+?\s*\$[\d,.]+\s*(?:shipping|delivery)|ships?\s+to\s+you\b|listed\s+|\d+(?:\.\d+)?\s*(?:mi|km|miles?)\b)/i.test(
        line
      )
    ) {
      return true;
    }
    if (/^[A-Za-z .'-]+,\s*[A-Z]{2}(?:\s*·.*)?$/.test(line)) return true;
    return false;
  };

  const getCleanTileLines = (el: HTMLElement): string[] => {
    const lines: string[] = [];
    const blockTags = new Set(['DIV', 'P', 'LI', 'BR', 'H1', 'H2', 'H3', 'H4', 'ARTICLE', 'SECTION']);
    let buf = '';
    const flush = () => {
      const cleaned = buf.replace(/\s+/g, ' ').trim();
      if (cleaned) lines.push(cleaned);
      buf = '';
    };
    const walk = (node: Node) => {
      if (node.nodeType === 3) {
        buf += node.textContent || '';
        return;
      }
      if (node.nodeType !== 1) return;
      const elem = node as HTMLElement;
      if (
        elem.id === 'cheapcheck-ios-root' ||
        elem.id === 'cheapcheck-ext-root' ||
        elem.hasAttribute('data-cc-ios-badge') ||
        elem.hasAttribute('data-cheapcheck-badge')
      ) {
        return;
      }
      const isBlock = blockTags.has(elem.tagName);
      if (isBlock) flush();
      for (const child of Array.from(elem.childNodes)) {
        walk(child);
      }
      if (isBlock) flush();
    };
    walk(el);
    flush();
    return lines;
  };

  const getCleanTileText = (el: HTMLElement): string => getCleanTileLines(el).join('\n');

  const parseCardContent = (
    container: HTMLElement,
    rawHref: string,
    canon: string
  ): ScannedCard | null => {
    const rawLines = getCleanTileLines(container);

    const joinedText = rawLines.join(' ');
    const isSoldOrPending = /\b(?:sold|pending)\b/i.test(
      rawLines.filter((l) => l.length < 24).join(' ')
    );

    let price: number | null = null;
    let isFree = false;
    const titleCandidates: string[] = [];

    for (const line of rawLines) {
      if (price === null && /^free$/i.test(line)) {
        price = 0;
        isFree = true;
        continue;
      }
      if (price === null && /^(?:(?:US|CA|AU)\s*)?\$[\d,]+/i.test(line)) {
        price = parsePriceNumber(line);
        continue;
      }
      if (isMetaOrPriceLine(line)) continue;
      if (line.length >= 3) titleCandidates.push(line);
    }

    const imgAlt = (container.querySelector('img')?.getAttribute('alt')?.trim() || '')
      .replace(/\s+in\s+[A-Za-z .'-]+,\s*[A-Z]{2}$/i, '')
      .trim();

    const longestCandidate = titleCandidates.sort((x, y) => y.length - x.length)[0] || '';
    const title = longestCandidate.length >= imgAlt.length ? longestCandidate : imgAlt;
    if (!title || title.length < 3) return null;

    let triage = triageSearchCard({ title, isAuction: false }, spec);
    if (isSoldOrPending) {
      triage = { status: 'likely_bait', reason: 'Sold / Pending' };
    } else if (triage.status === 'ok' && (isFree || (price !== null && price <= 1))) {
      triage = { status: 'likely_bait', reason: 'Placeholder $0/$1 price' };
    }

    return {
      element: container,
      candidate: {
        id: canon,
        url: rawHref,
        canonicalUrl: canon,
        title: title.slice(0, 180),
        store: 'Facebook Marketplace',
        advertisedPrice: price,
        shippingPrice: /free\s+shipping/i.test(joinedText) ? 0 : null,
        shippingText: /ships?\s+to\s+you/i.test(joinedText) ? 'Shipping available' : undefined,
        isAuction: false,
        isPriceRange: false,
        triageStatus: triage.status,
        triageReason: triage.reason,
      },
    };
  };

  // 1. Standard desktop & mobile anchor links (/marketplace/item/ or /commerce/listing/)
  const anchors = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>(
      'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
    )
  );

  for (const a of anchors) {
    const rawHref = a.href;
    if (!rawHref || !/\/(?:marketplace\/item|commerce\/listing)\/\d+/i.test(rawHref)) continue;
    const canon = canonicalizeUrl(rawHref);
    if (seen.has(canon)) continue;
    const cardEl = (a.parentElement as HTMLElement | null) || a;
    const parsed = parseCardContent(a, rawHref, canon);
    if (!parsed) continue;
    parsed.element = cardEl;
    seen.add(canon);
    out.push(parsed);
  }

  // 2. Mobile Facebook (m.facebook.com / www.facebook.com) Bloks fallback: clickable listing tiles
  // use div[role="button"] instead of <a href> tags. Detect tiles containing an <img> + a price + title text.
  if (out.length === 0) {
    const tiles = Array.from(
      doc.querySelectorAll<HTMLElement>(
        'div[role="button"], [data-action-id], [data-tracking-duration-id], article'
      )
    );
    for (const tile of tiles) {
      // Skip large wrapper containers that hold multiple listings or the CheapCheck pill itself
      if (tile.id === 'cheapcheck-ios-root' || tile.closest('#cheapcheck-ios-root')) continue;
      if (tile.closest('[data-cc-ios-badge], [data-cheapcheck-badge]')) continue;
      if (tile.querySelectorAll('img').length === 0 || tile.querySelectorAll('img').length > 3) {
        continue;
      }
      const txt = getCleanTileText(tile);
      if (txt.length < 6 || txt.length > 320) continue;
      if (!/(?:(?:US|CA|AU)\s*)?\$\s*[\d,]+|\bfree\b/i.test(txt)) continue;
      // Avoid duplicate parent/child matches
      if (out.some((existing) => existing.element.contains(tile) || tile.contains(existing.element))) {
        continue;
      }

      // Prefer a real /marketplace/item/<id>/ URL if extractable from React props or nested links
      const realUrl = extractFacebookListingUrlFromTile(tile);
      if (realUrl) {
        const canon = canonicalizeUrl(realUrl);
        if (seen.has(canon)) continue;
        const parsed = parseCardContent(tile, realUrl, canon);
        if (!parsed || parsed.candidate.advertisedPrice === null) continue;
        tile.setAttribute('data-cc-tile-id', canon);
        seen.add(canon);
        out.push(parsed);
        continue;
      }

      // Otherwise parse first so we get a deterministic content-based key that survives Back navigation!
      const tempKey = tile.getAttribute('data-cc-tile-id') || 'fb-tile://pending';
      const parsed = parseCardContent(tile, tempKey, tempKey);
      if (!parsed || parsed.candidate.advertisedPrice === null) continue;

      let stableKey = tile.getAttribute('data-cc-tile-id');
      if (!stableKey || !stableKey.startsWith('fb-tile://')) {
        stableKey = makeDeterministicFbTileKey(
          parsed.candidate.title,
          parsed.candidate.advertisedPrice,
          seen
        );
        tile.setAttribute('data-cc-tile-id', stableKey);
      }
      if (seen.has(stableKey)) continue;
      parsed.candidate.id = stableKey;
      parsed.candidate.url = stableKey;
      parsed.candidate.canonicalUrl = stableKey;
      seen.add(stableKey);
      out.push(parsed);
    }
  }

  return out;
}

function scanMercariSearch(doc: Document, spec: QuerySpec): ScannedCard[] {
  const seen = new Set<string>();
  const out: ScannedCard[] = [];
  const anchors = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>('a[href*="/us/item/"], a[href*="/item/"]')
  );

  for (const a of anchors) {
    const rawHref = a.href;
    if (!rawHref || !/\/(?:us\/)?item\/[a-z0-9]+/i.test(rawHref)) continue;
    const canon = canonicalizeUrl(rawHref);
    if (seen.has(canon)) continue;

    const card =
      (a.closest('[data-testid="ItemContainer"], [data-testid="SearchResultItem"], li') as HTMLElement | null) ||
      a;

    const cardText = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
    const isSold =
      Boolean(card.querySelector('[data-testid="SoldOutBadge"], [class*="SoldOut" i]')) ||
      /\bSOLD\b/.test(cardText);

    const priceEl = card.querySelector('[data-testid="ProductPrice"], [data-testid="ItemPrice"]');
    const priceSource = priceEl?.textContent || cardText;
    const { price, isRange } = extractFirstDollarPrice(priceSource);

    const title =
      card.querySelector('[data-testid="ItemName"], [data-testid="ProductName"], p')?.textContent?.trim() ||
      card.querySelector('img')?.getAttribute('alt')?.trim() ||
      (a.innerText || '')
        .split(/\n+/)
        .map((l) => l.trim())
        .find((l) => l.length >= 4 && !/^\$|^\+\$|^free|^sold$/i.test(l)) ||
      '';

    if (!title || title.length < 3) continue;

    let shippingPrice: number | null = null;
    let shippingText: string | undefined;
    if (/free\s+(?:shipping|delivery)/i.test(cardText)) {
      shippingPrice = 0;
      shippingText = 'Free shipping';
    } else {
      const shipMatch = cardText.match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)?/i);
      if (shipMatch) {
        shippingPrice = parsePriceNumber(shipMatch[1]);
        shippingText = `+$${shipMatch[1]} shipping`;
      }
    }

    let triage = triageSearchCard({ title, isAuction: false }, spec);
    if (isSold) {
      triage = { status: 'likely_bait', reason: 'Sold out' };
    }

    seen.add(canon);
    out.push({
      element: card,
      candidate: {
        id: canon,
        url: rawHref,
        canonicalUrl: canon,
        title: title.slice(0, 180),
        store: 'Mercari',
        advertisedPrice: price,
        shippingPrice,
        shippingText,
        isAuction: false,
        isPriceRange: isRange,
        triageStatus: triage.status,
        triageReason: triage.reason,
      },
    });
  }

  return out;
}

function scanAliExpressSearch(doc: Document, spec: QuerySpec): ScannedCard[] {
  const seen = new Set<string>();
  const out: ScannedCard[] = [];
  const anchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href*="/item/"]'));

  for (const a of anchors) {
    const rawHref = a.href;
    if (!rawHref || !/\/item\/\d+\.html/i.test(rawHref)) continue;
    const canon = canonicalizeUrl(rawHref);
    if (seen.has(canon)) continue;

    const card =
      (a.closest(
        '[class*="search-item-card"], [class*="card-out-wrapper"], [class*="product-card"], [class*="list--gallery"], [class*="multi--container"], article, li'
      ) as HTMLElement | null) || a;

    const rawCardLines = (card.innerText || card.textContent || '')
      .split(/\n+/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length >= 4 && !/^(?:US\s*)?\$[\d,.]+$|^\d+\+?\s*sold$|^free\s+shipping$/i.test(l));

    const title =
      card.querySelector('h1, h2, h3, [class*="title" i]')?.textContent?.trim() ||
      a.getAttribute('title')?.trim() ||
      card.querySelector('img')?.getAttribute('alt')?.trim() ||
      rawCardLines.sort((x, y) => y.length - x.length)[0] ||
      a.textContent?.trim().slice(0, 140) ||
      '';
    if (!title || title.length < 4) continue;

    const cardText = (card.textContent || '').replace(/\s+/g, ' ');
    const { price, isRange } = extractFirstDollarPrice(cardText);
    const freeShip = /free\s+shipping/i.test(cardText);

    const triage = triageSearchCard({ title, isAuction: false }, spec);
    seen.add(canon);

    out.push({
      element: card,
      candidate: {
        id: canon,
        url: rawHref,
        canonicalUrl: canon,
        title: title.slice(0, 180),
        store: 'AliExpress',
        advertisedPrice: price,
        shippingPrice: freeShip ? 0 : null,
        shippingText: freeShip ? 'Free shipping' : undefined,
        isAuction: false,
        isPriceRange: isRange,
        triageStatus: triage.status,
        triageReason: triage.reason,
      },
    });
  }

  return out;
}

function scanEbaySearch(doc: Document, spec: QuerySpec): ScannedCard[] {
  const seen = new Set<string>();
  const out: ScannedCard[] = [];

  // Scope to main results container when present, falling back to full document.
  // Anchoring on a[href*="/itm/"] handles both legacy li.s-item and newer div.s-card / .srp-results layouts.
  const scope =
    doc.querySelector<HTMLElement>(
      '#srp-river-results, ul.srp-results, .srp-results, .b-list__items_nofooter, main'
    ) || doc;
  const anchors = Array.from(scope.querySelectorAll<HTMLAnchorElement>('a[href*="/itm/"]'));

  for (const linkEl of anchors) {
    const rawHref = linkEl.href;
    if (!rawHref || !/\/itm\//i.test(rawHref)) continue;
    const canon = canonicalizeUrl(rawHref);
    if (seen.has(canon)) continue;

    const item =
      (linkEl.closest(
        'li.s-item, li.s-card, div.s-card, .s-card, [data-listingid], .brwrvr__item-card, .srp-results > li, li'
      ) as HTMLElement | null) || linkEl.parentElement;
    if (!item) continue;

    const rawTitle =
      item
        .querySelector(
          '.s-card__title, .s-item__title, [role="heading"], h3, a.s-card__link, a.s-item__link'
        )
        ?.textContent?.replace(/^New Listing/i, '')
        .replace(/Opens in a new window or tab$/i, '')
        .replace(/\s+/g, ' ')
        .trim() ||
      linkEl.textContent
        ?.replace(/^New Listing/i, '')
        .replace(/Opens in a new window or tab$/i, '')
        .replace(/\s+/g, ' ')
        .trim() ||
      item.querySelector('img')?.getAttribute('alt')?.trim() ||
      '';

    if (!rawTitle || rawTitle.length < 3 || /^shop on ebay$/i.test(rawTitle)) continue;

    const fullText = (item.innerText || item.textContent || '').replace(/\s+/g, ' ').trim();
    const priceText =
      item.querySelector('.s-card__price, .s-item__price')?.textContent?.trim() || fullText;
    const { price, isRange } = extractFirstDollarPrice(priceText);

    const shipElText =
      item
        .querySelector(
          '.s-item__shipping, .s-item__logisticsCost, [class*="delivery" i], [class*="shipping" i]'
        )
        ?.textContent?.trim() || '';
    let shippingPrice: number | null = null;
    let shippingText: string | undefined = shipElText || undefined;
    if (/free\s+(?:shipping|delivery)/i.test(shipElText || fullText)) {
      shippingPrice = 0;
      shippingText = 'Free shipping';
    } else if (shipElText) {
      shippingPrice = parsePriceNumber(shipElText);
    } else {
      const sm = fullText.match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i);
      if (sm) {
        shippingPrice = parsePriceNumber(sm[1]);
        shippingText = `+$${sm[1]} shipping`;
      }
    }

    const conditionText =
      item
        .querySelector('.SECONDARY_INFO, .s-item__subtitle, .s-card__subtitle, [class*="condition" i]')
        ?.textContent?.trim() || '';
    const hasBids = /\b\d+\s+bids?\b/i.test(fullText);
    const hasBin = /\bbuy\s+it\s+now\b/i.test(fullText);
    const isAuction = hasBids && !hasBin;

    const triage = triageSearchCard({ title: rawTitle, isAuction, conditionText }, spec);
    seen.add(canon);

    out.push({
      element: item,
      candidate: {
        id: canon,
        url: rawHref,
        canonicalUrl: canon,
        title: rawTitle.slice(0, 180),
        store: 'eBay',
        advertisedPrice: price,
        shippingPrice,
        shippingText,
        conditionText: conditionText || undefined,
        isAuction,
        isPriceRange: isRange,
        triageStatus: triage.status,
        triageReason: triage.reason,
      },
    });
  }

  return out;
}

function scanGoogleSearch(doc: Document, spec: QuerySpec): ScannedCard[] {
  const seen = new Set<string>();
  const out: ScannedCard[] = [];

  // Scan both Google Shopping product tiles and standard organic search results
  const anchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'));
  for (const a of anchors) {
    const rawHref = unwrapRedirectUrl(a.href);
    if (!rawHref || isNonRetailUrl(rawHref)) continue;

    const container =
      (a.closest(
        '.sh-dgr__content, .sh-dlr__list-result, .pla-unit, .cu-container, .mnr-c, .MjjYud, div.g, [data-docid], [data-hveid], div[role="listitem"]'
      ) as HTMLElement | null) || a.parentElement;
    if (!container) continue;

    const containerText = (container.textContent || '').replace(/\s+/g, ' ');
    const { price, isRange } = extractFirstDollarPrice(containerText);

    // Only pick up links that are known retail/marketplace product URLs OR shopping tiles showing a $ price
    const knownRetail = isKnownProductUrl(rawHref);
    if (!knownRetail && price === null) continue;

    const canon = canonicalizeUrl(rawHref);
    if (seen.has(canon)) continue;

    const title =
      container.querySelector('h3, h4, .tAxDx, .Xjkr3b, [role="heading"]')?.textContent?.trim() ||
      a.textContent?.trim() ||
      '';
    if (!title || title.length < 4) continue;

    const triage = triageSearchCard({ title, isAuction: false }, spec);
    seen.add(canon);

    out.push({
      element: container,
      candidate: {
        id: canon,
        url: rawHref,
        canonicalUrl: canon,
        title: title.slice(0, 180),
        store: extractStoreName(rawHref),
        advertisedPrice: price,
        shippingPrice: /free\s+(?:shipping|delivery)/i.test(containerText) ? 0 : null,
        isAuction: false,
        isPriceRange: isRange,
        triageStatus: triage.status,
        triageReason: triage.reason,
      },
    });
  }

  return out;
}
