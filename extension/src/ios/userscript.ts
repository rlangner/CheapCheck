import { extractCurrentPageInBrowser } from '../dom-extractor.js';
import {
  canonicalizeUrl,
  detectConditionFromText,
  matchExtractedPage,
  parseQueryToSpec,
  triageSearchCard,
} from '../matcher.js';
import {
  extractFacebookListingUrlFromTile,
  type ScannedCard,
} from '../search-parsers.js';
import type {
  ExtractedProductPage,
  ListingCondition,
  QuerySpec,
  SearchCardCandidate,
  VerifiedListing,
} from '../types.js';
import {
  clearIosCache,
  clearScanQueue,
  consumeReturnDrawerFlag,
  DEFAULT_IOS_SETTINGS,
  getIosCacheCount,
  getIosCachedPage,
  getIosCachedPageAnyAge,
  gmAddStyle,
  loadIosSettings,
  loadLastSearchSpec,
  loadScanQueue,
  normalizeSameSiteOrigin,
  saveIosCachedPage,
  saveIosSettings,
  saveLastSearchSpec,
  saveScanQueue,
  setReturnDrawerFlag,
  type IosScanQueue,
  type IosSettings,
} from './gm.js';
import { fetchAndExtractProduct } from './html-parser.js';
import {
  detectPageMode,
  extractMobileSearchQuery,
  saveTypedFacebookQuery,
  scanMobileSearchPage,
  type PageMode,
} from './mobile-parsers.js';

const HOST_ROOT_ID = 'cheapcheck-ios-root';
const BADGE_ATTR = 'data-cc-ios-badge';

let pageMode: PageMode = 'other';
let settings: IosSettings = { ...DEFAULT_IOS_SETTINGS };
let cacheCount = 0;

// Search-mode state
let currentQuery = '';
let currentSpec: QuerySpec = parseQueryToSpec('');
let scannedCards: ScannedCard[] = [];
let resultsByCanon = new Map<string, VerifiedListing>();
let activeRunToken: number | null = null;
let progressText = '';
let progressDone = 0;
let progressTotal = 0;
let drawerOpen = false;
let minimized = false;
let condFilter: 'all' | 'new' | 'used' = 'all';
let sortMode: 'price' | 'store' = 'price';
let showRejected = false;
const expandedIds = new Set<string>();

// Product-page mode state
let liveProductPage: ExtractedProductPage | null = null;
let liveProductSpec: QuerySpec | null = null;
let liveProductVerdict: ReturnType<typeof matchExtractedPage> | null = null;
let productScanning = false;
let activeQueue: IosScanQueue | null = null;
let queueAdvanceTimer: number | null = null;
let queuePauseReason = '';

const QUEUE_POST_SCAN_DELAY_MS = 2200;

let lastUrl = window.location.href;

// 100% inline styles (no ShadowDOM, no <style> tags) so strict site CSPs on iOS Safari can never block styling
const S = {
  root:
    'position:fixed !important;bottom:80px !important;left:10px !important;right:10px !important;z-index:2147483647 !important;pointer-events:none !important;display:flex !important;justify-content:flex-end !important;font-family:-apple-system,BlinkMacSystemFont,sans-serif !important;font-size:13px !important;line-height:1.35 !important;color:#e2e8f0 !important;text-align:left !important;',
  pill:
    'pointer-events:auto !important;display:inline-flex !important;align-items:center !important;gap:6px !important;background:#0f172a !important;color:#f8fafc !important;border:1px solid #334155 !important;border-radius:999px !important;padding:8px 11px !important;max-width:100% !important;box-shadow:0 8px 26px rgba(0,0,0,0.5) !important;font-size:12px !important;',
  dot: 'width:8px;height:8px;border-radius:50%;flex-shrink:0;display:inline-block;',
  pillText: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#f8fafc;',
  btn:
    'border:1px solid #334155;background:#1e293b;color:#f8fafc;padding:5px 9px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;',
  btnPrimary:
    'border:1px solid #2563eb;background:#2563eb;color:#ffffff;padding:5px 10px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;',
  btnDanger:
    'border:1px solid #ef4444;background:#7f1d1d;color:#fecaca;padding:5px 9px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;',
  sheet:
    'pointer-events:auto !important;width:100%;max-width:520px;max-height:74vh;display:flex;flex-direction:column;background:#0b1120;color:#e2e8f0;border:1px solid #334155;border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,0.65);overflow:hidden;font-size:13px;',
  sheetHead:
    'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:#111827;border-bottom:1px solid #1f2937;',
  sheetBody:
    'padding:10px 12px;overflow-y:auto;flex:1;-webkit-overflow-scrolling:touch;background:#0b1120;',
  sheetFoot:
    'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#111827;border-top:1px solid #1f2937;font-size:11px;',
  card:
    'background:#111827;border:1px solid #1f2937;border-radius:10px;padding:9px 10px;margin-bottom:7px;cursor:pointer;',
  cardBest:
    'background:#111827;border:1px solid #1f2937;border-left:3px solid #22c55e;border-radius:10px;padding:9px 10px;margin-bottom:7px;cursor:pointer;',
  openLink:
    'color:#60a5fa;text-decoration:none;font-weight:700;font-size:12px;padding:4px 8px;background:rgba(59,130,246,0.16);border-radius:8px;white-space:nowrap;',
  chipMust:
    'display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;font-size:11px;font-weight:600;background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(59,130,246,0.4);',
  chipEx:
    'display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;font-size:11px;font-weight:600;background:rgba(239,68,68,0.18);color:#fca5a5;border:1px solid rgba(239,68,68,0.35);',
  chipInput:
    'background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:999px;padding:4px 8px;font-size:12px;width:96px;margin:0;',
  subToggle:
    'width:100%;display:flex;align-items:center;justify-content:space-between;background:#111827;border:1px solid #1f2937;color:#e2e8f0;border-radius:10px;padding:8px 10px;margin-top:8px;font-size:12px;font-weight:600;cursor:pointer;',
};

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatMoney(v: number | null, currency = 'USD'): string {
  if (v === null) return '—';
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${sym}${v.toFixed(2)}`;
}

function conditionLabel(c: ListingCondition): string {
  if (c === 'new') return 'New';
  if (c === 'used') return 'Used';
  if (c === 'refurbished') return 'Refurb';
  if (c === 'for_parts') return 'For Parts';
  return '';
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parses a CSS declaration string and applies each property via CSSOM (el.style.setProperty),
 * which bypasses strict host-page Content-Security-Policy (style-src 'self') where style="" attributes are blocked!
 */
function applyCssom(el: HTMLElement, cssText: string): void {
  for (const part of cssText.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!prop || !rawVal) continue;
    const important = /\s*!important\s*$/i.test(rawVal);
    const val = rawVal.replace(/\s*!important\s*$/i, '').trim();
    el.style.setProperty(prop, val, important ? 'important' : '');
  }
}

const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Trusted-Types-proof HTML-to-DOM renderer: builds CheapCheck's UI using strictly native
 * DOM APIs (`createElement`, `createTextNode`, `setAttribute`, CSSOM `style.setProperty`,
 * `replaceChildren`). Never calls `innerHTML` or `DOMParser`, so strict host CSPs
 * (`require-trusted-types-for 'script'` on desktop Facebook / iPad Safari, and `style-src 'self'`
 * on eBay) can never block CheapCheck's UI.
 */
function setSafeHtml(container: HTMLElement, html: string): void {
  const frag = document.createDocumentFragment();
  const stack: Array<DocumentFragment | HTMLElement> = [frag];
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[5] !== undefined) {
      stack[stack.length - 1].appendChild(document.createTextNode(decodeHtmlEntities(m[5])));
      continue;
    }
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const rawAttrs = m[3] || '';
    const isSelfClose = m[4] === '/' || VOID_TAGS.has(tag);

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if ((stack[i] as HTMLElement).tagName.toLowerCase() === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const el = document.createElement(tag);
    attrRe.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(rawAttrs)) !== null) {
      const name = am[1];
      const val = decodeHtmlEntities(am[2] ?? am[3] ?? am[4] ?? '');
      if (name.toLowerCase() === 'style') {
        applyCssom(el, val);
      } else {
        el.setAttribute(name, val);
        if (tag === 'input' && name.toLowerCase() === 'value') {
          (el as HTMLInputElement).value = val;
        }
      }
    }
    stack[stack.length - 1].appendChild(el);
    if (!isSelfClose) {
      stack.push(el);
    }
  }

  container.replaceChildren(frag);
}

let gmStylesInjected = false;
function ensureRoot(): HTMLElement {
  if (!gmStylesInjected) {
    gmStylesInjected = true;
    gmAddStyle(
      `#${HOST_ROOT_ID} { position: fixed !important; bottom: 80px !important; left: 10px !important; right: 10px !important; z-index: 2147483647 !important; pointer-events: none !important; display: flex !important; justify-content: flex-end !important; }`
    );
  }
  let root = document.getElementById(HOST_ROOT_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = HOST_ROOT_ID;
    applyCssom(root, S.root);
    // Append to documentElement so desktop Facebook Comet hydration on document.body (iPad Safari)
    // cannot remove or clip CheapCheck's floating UI!
    (document.documentElement || document.body).appendChild(root);
  }
  return root;
}

function removeRoot(): void {
  const existing = document.getElementById(HOST_ROOT_ID);
  if (existing) existing.remove();
}

function setDiag(step: string): void {
  try {
    document.documentElement?.setAttribute('data-cc-diag', step.slice(0, 140));
  } catch {
    // ignore
  }
}

function showFatalErrorPill(err: unknown): void {
  try {
    const msg = err instanceof Error ? err.message : String(err);
    setDiag(`ERR:${msg}`);
    const root = ensureRoot();
    setSafeHtml(
      root,
      `<div style="${S.pill}"><span style="${S.dot}background:#ef4444;"></span><span style="${S.pillText}">CheapCheck err: ${esc(msg.slice(0, 60))}</span></div>`
    );
  } catch {
    // ignore
  }
}

function clearInlineBadges(): void {
  document.querySelectorAll(`[${BADGE_ATTR}]`).forEach((el) => el.remove());
}

function evaluateCandidateWithPage(
  candidate: SearchCardCandidate,
  page: ExtractedProductPage,
  spec: QuerySpec,
  fromCache: boolean
): VerifiedListing {
  const now = new Date().toISOString();

  if (page.status === 'blocked' || page.status === 'error') {
    return {
      id: candidate.id,
      url: page.finalUrl || candidate.url,
      canonicalUrl: candidate.canonicalUrl,
      store: page.store || candidate.store,
      title: page.title || candidate.title,
      bucket: 'unverified',
      advertisedPrice: candidate.advertisedPrice,
      verifiedItemPrice: null,
      shippingPrice: null,
      verifiedTotalPrice: null,
      priceDelta: null,
      currency: 'USD',
      selectedVariant: null,
      availableVariantsCount: 0,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      reason: page.blockReason || 'Tap link to verify live on the product page.',
      extractor: page.extractor,
      fromCache,
      usedLlm: false,
      verifiedAt: now,
    };
  }

  const effectivePage: ExtractedProductPage =
    (page.extractor === 'facebook' || page.extractor === 'mercari') && page.variants.length === 0
      ? {
          ...page,
          title: page.title && page.title.length >= 4 ? page.title : candidate.title,
          basePrice:
            page.basePrice !== null
              ? page.basePrice
              : candidate.advertisedPrice !== null && candidate.advertisedPrice > 1
                ? candidate.advertisedPrice
                : null,
        }
      : page;

  const decision = matchExtractedPage(effectivePage, spec);
  const itemPrice = decision.verifiedItemPrice;
  const shipPrice = decision.shippingPrice ?? candidate.shippingPrice;
  const totalPrice = itemPrice !== null ? roundMoney(itemPrice + (shipPrice ?? 0)) : null;
  const priceDelta =
    totalPrice !== null && candidate.advertisedPrice !== null
      ? roundMoney(totalPrice - candidate.advertisedPrice)
      : null;

  return {
    id: candidate.id,
    url: effectivePage.finalUrl || candidate.url,
    canonicalUrl: candidate.canonicalUrl,
    store: effectivePage.store || candidate.store,
    title: effectivePage.title || candidate.title,
    bucket: decision.matches ? 'verified' : 'rejected',
    advertisedPrice: candidate.advertisedPrice,
    verifiedItemPrice: itemPrice,
    shippingPrice: shipPrice,
    shippingNote: effectivePage.shippingNote ?? candidate.shippingText,
    verifiedTotalPrice: totalPrice,
    priceDelta,
    currency: effectivePage.currency || 'USD',
    selectedVariant: decision.selectedVariantLabel,
    availableVariantsCount: effectivePage.variants.length,
    condition: decision.condition,
    isAuction: effectivePage.isAuction,
    inStock: effectivePage.inStock,
    reason: decision.reason,
    extractor: effectivePage.extractor,
    fromCache,
    usedLlm: false,
    verifiedAt: now,
  };
}

function buildInstantRejected(candidate: SearchCardCandidate): VerifiedListing {
  return {
    id: candidate.id,
    url: candidate.url,
    canonicalUrl: candidate.canonicalUrl,
    store: candidate.store,
    title: candidate.title,
    bucket: 'rejected',
    advertisedPrice: candidate.advertisedPrice,
    verifiedItemPrice: candidate.advertisedPrice,
    shippingPrice: candidate.shippingPrice,
    shippingNote: candidate.shippingText,
    verifiedTotalPrice:
      candidate.advertisedPrice !== null
        ? roundMoney(candidate.advertisedPrice + (candidate.shippingPrice ?? 0))
        : null,
    priceDelta: 0,
    currency: 'USD',
    selectedVariant: null,
    availableVariantsCount: 0,
    condition: candidate.conditionText
      ? detectConditionFromText(candidate.conditionText)
      : 'unknown',
    isAuction: candidate.isAuction,
    inStock: true,
    reason: `Instant triage: ${candidate.triageReason || 'does not match requirements'}.`,
    extractor: 'search-card',
    fromCache: false,
    usedLlm: false,
    verifiedAt: new Date().toISOString(),
  };
}

function updateInlineCardBadge(card: ScannedCard): void {
  const { element, candidate } = card;
  const canon = candidate.canonicalUrl;
  // Enforce strictly ONE badge container per card element
  const existing = element.querySelector<HTMLElement>(`:scope > [${BADGE_ATTR}], [${BADGE_ATTR}]`);
  const wrap = existing || document.createElement('div');

  wrap.setAttribute(BADGE_ATTR, canon);
  if (!existing) {
    applyCssom(
      wrap,
      'display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:3px 0;max-width:100%;font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:10px;line-height:1.2;position:relative;z-index:5;'
    );
    element.insertBefore(wrap, element.firstChild);
  }

  wrap.replaceChildren();
  const verified = resultsByCanon.get(canon);

  const mkPill = (bg: string, fg: string, border: string, text: string, title?: string) => {
    const span = document.createElement('span');
    applyCssom(
      span,
      `display:inline-flex;align-items:center;padding:2px 6px;border-radius:999px;font-weight:700;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:${bg};color:${fg};border:1px solid ${border};`
    );
    span.textContent = text;
    if (title) span.title = title;
    return span;
  };

  if (verified) {
    if (verified.bucket === 'verified') {
      const jumped = verified.priceDelta !== null && verified.priceDelta > 1;
      const delta = jumped ? ` +${formatMoney(verified.priceDelta, verified.currency)}` : '';
      const aucTag = verified.isAuction ? ' · Bid' : '';
      wrap.appendChild(
        mkPill(
          jumped ? '#fef3c7' : '#dcfce7',
          jumped ? '#92400e' : '#166534',
          jumped ? '#f59e0b' : '#22c55e',
          `${jumped ? '⚠' : '✓'} ${formatMoney(verified.verifiedTotalPrice, verified.currency)}${delta}${aucTag}`,
          verified.reason
        )
      );
    } else if (verified.bucket === 'rejected') {
      wrap.appendChild(mkPill('#fee2e2', '#991b1b', '#ef4444', '✕ Bait', verified.reason));
    } else {
      wrap.appendChild(mkPill('#ffedd5', '#9a3412', '#fb923c', 'Tap to check', verified.reason));
    }
    return;
  }

  if (candidate.triageStatus !== 'ok') {
    wrap.appendChild(
      mkPill(
        '#fee2e2',
        '#991b1b',
        '#f87171',
        candidate.triageStatus === 'auction'
          ? '✕ Auction'
          : `✕ ${(candidate.triageReason || 'Bait').slice(0, 22)}`,
        candidate.triageReason
      )
    );
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Check';
  applyCssom(
    btn,
    'padding:2px 7px;border-radius:999px;border:1px solid #3b82f6;background:#eff6ff;color:#1d4ed8;font-size:10px;font-weight:700;cursor:pointer;margin:0;'
  );
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void runVerification([candidate], false);
  });
  wrap.appendChild(btn);
}

function updateAllInlineBadges(): void {
  for (const c of scannedCards) {
    updateInlineCardBadge(c);
  }
}

async function startAliExpressScanQueue(
  candidates: SearchCardCandidate[],
  forceRefresh: boolean
): Promise<void> {
  const toVisit: string[] = [];
  for (const cand of candidates) {
    if (candidates.length > 1 && cand.triageStatus !== 'ok') {
      resultsByCanon.set(cand.canonicalUrl, buildInstantRejected(cand));
      continue;
    }
    if (!forceRefresh) {
      const cached = await getIosCachedPage(cand.canonicalUrl, settings.cacheTtlHours);
      if (cached) {
        resultsByCanon.set(
          cand.canonicalUrl,
          evaluateCandidateWithPage(cand, cached, currentSpec, true)
        );
        continue;
      }
    }
    toVisit.push(normalizeSameSiteOrigin(cand.url));
  }

  updateAllInlineBadges();

  // If everything is already cached, just open the sorted price list immediately
  if (toVisit.length === 0) {
    drawerOpen = true;
    minimized = false;
    renderUi();
    return;
  }

  await saveLastSearchSpec(currentSpec);
  const queue: IosScanQueue = {
    returnUrl: window.location.href,
    spec: currentSpec,
    urls: toVisit,
    currentIndex: 0,
    startedAt: Date.now(),
    paused: false,
    completedCount: 0,
    matchedCount: 0,
  };
  saveScanQueue(queue);
  window.location.href = toVisit[0];
}

async function runVerification(
  candidates: SearchCardCandidate[],
  forceRefresh: boolean
): Promise<void> {
  if (candidates.length === 0) return;

  // On AliExpress mobile, product pages load SKUs via JS and send X-Frame-Options: DENY,
  // so verification uses a politely paced foreground auto-scan queue (including single-card Check).
  const isAliHost = window.location.hostname.toLowerCase().includes('aliexpress.');
  if (isAliHost) {
    await startAliExpressScanQueue(candidates, forceRefresh);
    return;
  }

  const token = Date.now();
  activeRunToken = token;
  progressDone = 0;
  progressTotal = candidates.length;
  progressText = `Verifying 1/${candidates.length}...`;
  drawerOpen = true;
  minimized = false;
  renderUi();

  for (let i = 0; i < candidates.length; i++) {
    if (activeRunToken !== token) return;
    const cand = candidates[i];
    progressText = `Checking ${cand.store} (${i + 1}/${candidates.length})...`;
    renderUi();

    if (candidates.length > 1 && cand.triageStatus !== 'ok') {
      const rej = buildInstantRejected(cand);
      resultsByCanon.set(cand.canonicalUrl, rej);
      progressDone++;
      const card = scannedCards.find((s) => s.candidate.canonicalUrl === cand.canonicalUrl);
      if (card) updateInlineCardBadge(card);
      renderUi();
      continue;
    }

    let page: ExtractedProductPage | null = null;
    let fromCache = false;

    if (!forceRefresh) {
      page = await getIosCachedPage(cand.canonicalUrl, settings.cacheTtlHours);
      if (page) fromCache = true;
    }

    if (!page) {
      // Mobile Facebook Bloks tiles & Google Shopping udm=28 cards have no direct external href — evaluate directly
      if (cand.url.startsWith('fb-tile://') || cand.url.startsWith('gshop-card://')) {
        page = {
          url: window.location.href,
          finalUrl: window.location.href,
          store: cand.store,
          extractor: cand.url.startsWith('fb-tile://') ? 'facebook' : 'generic',
          status: 'ok',
          title: cand.title,
          description: cand.title,
          basePrice: cand.advertisedPrice,
          currency: 'USD',
          shippingPrice: cand.shippingPrice,
          shippingNote: cand.shippingText,
          condition: detectConditionFromText(cand.conditionText || cand.title),
          isAuction: false,
          inStock: true,
          variants: [],
          extractedAt: new Date().toISOString(),
        };
        await saveIosCachedPage(cand.canonicalUrl, page);
      } else {
        page = await fetchAndExtractProduct(cand.url);
        if (page.status === 'ok') {
          await saveIosCachedPage(cand.canonicalUrl, page);
        }
      }
    }

    if (activeRunToken !== token) return;

    const result = evaluateCandidateWithPage(cand, page, currentSpec, fromCache);
    resultsByCanon.set(cand.canonicalUrl, result);
    progressDone++;

    const card = scannedCards.find((s) => s.candidate.canonicalUrl === cand.canonicalUrl);
    if (card) updateInlineCardBadge(card);
    renderUi();

    if (!fromCache && i < candidates.length - 1 && activeRunToken === token) {
      await sleep(300);
    }
  }

  if (activeRunToken === token) {
    activeRunToken = null;
    progressText = '';
    cacheCount = await getIosCacheCount();
    renderUi();
  }
}

async function refilterWithUpdatedSpec(): Promise<void> {
  await saveLastSearchSpec(currentSpec);
  for (const sc of scannedCards) {
    const t = triageSearchCard(sc.candidate, currentSpec);
    sc.candidate.triageStatus = t.status;
    sc.candidate.triageReason = t.reason;
  }

  const nextMap = new Map<string, VerifiedListing>();
  for (const sc of scannedCards) {
    const cached = await getIosCachedPageAnyAge(sc.candidate.canonicalUrl);
    if (cached && cached.status === 'ok') {
      nextMap.set(
        sc.candidate.canonicalUrl,
        evaluateCandidateWithPage(sc.candidate, cached, currentSpec, true)
      );
    } else if (sc.candidate.triageStatus !== 'ok') {
      nextMap.set(sc.candidate.canonicalUrl, buildInstantRejected(sc.candidate));
    }
  }
  resultsByCanon = nextMap;
  updateAllInlineBadges();
  renderUi();
}

function cancelQueueAdvanceTimer(): void {
  if (queueAdvanceTimer !== null) {
    window.clearTimeout(queueAdvanceTimer);
    queueAdvanceTimer = null;
  }
}

function advanceScanQueueNow(): void {
  cancelQueueAdvanceTimer();
  if (!activeQueue) return;
  const nextIdx = activeQueue.currentIndex + 1;
  if (nextIdx >= activeQueue.urls.length) {
    const returnUrl = activeQueue.returnUrl;
    clearScanQueue();
    activeQueue = null;
    setReturnDrawerFlag(returnUrl);
    window.location.href = returnUrl;
    return;
  }
  activeQueue = { ...activeQueue, currentIndex: nextIdx, paused: false };
  saveScanQueue(activeQueue);
  window.location.href = activeQueue.urls[nextIdx];
}

function finishQueueAndReturn(): void {
  cancelQueueAdvanceTimer();
  const returnUrl = activeQueue?.returnUrl;
  clearScanQueue();
  activeQueue = null;
  if (returnUrl) {
    setReturnDrawerFlag(returnUrl);
    window.location.href = returnUrl;
  } else {
    renderUi();
  }
}

function renderProductPageUi(): void {
  if (!liveProductPage && !productScanning && !activeQueue) {
    removeRoot();
    return;
  }

  const root = ensureRoot();

  // Active Auto-Scan Queue banner takes priority on product pages so Pause / Finish are 1 tap away
  if (activeQueue && !drawerOpen) {
    const q = activeQueue;
    const pos = `${q.currentIndex + 1}/${q.urls.length}`;
    const p = liveProductPage;
    const v = liveProductVerdict;
    let statusTxt = `Queue ${pos} · Scanning SKUs...`;
    let dotColor = '#3b82f6';

    if (q.paused) {
      dotColor = '#f59e0b';
      statusTxt = queuePauseReason
        ? `Queue ${pos} paused (${queuePauseReason})`
        : `Queue ${pos} paused (${q.matchedCount} found)`;
    } else if (!productScanning && p) {
      if (v?.matches) {
        dotColor = '#22c55e';
        const total =
          v.verifiedItemPrice !== null
            ? roundMoney(v.verifiedItemPrice + (v.shippingPrice ?? 0))
            : null;
        statusTxt = `Queue ${pos} · ✓ ${formatMoney(total, p.currency)} · Next...`;
      } else {
        dotColor = '#94a3b8';
        statusTxt = `Queue ${pos} · Skipped · Next...`;
      }
    }

    setSafeHtml(
      root,
      `
      <div style="${S.pill}">
        <span style="${S.dot}background:${dotColor};"></span>
        <span style="${S.pillText}">${esc(statusTxt)}</span>
        ${
          q.paused
            ? `<button style="${S.btnPrimary}" id="cc-q-resume">Next →</button>`
            : `<button style="${S.btn}" id="cc-q-pause">Pause</button>`
        }
        <button style="${S.btnDanger}" id="cc-q-finish">Finish</button>
      </div>
    `
    );
    root.querySelector('#cc-q-pause')?.addEventListener('click', () => {
      cancelQueueAdvanceTimer();
      if (activeQueue) {
        activeQueue = { ...activeQueue, paused: true };
        saveScanQueue(activeQueue);
      }
      renderUi();
    });
    root.querySelector('#cc-q-resume')?.addEventListener('click', () => {
      queuePauseReason = '';
      advanceScanQueueNow();
    });
    root.querySelector('#cc-q-finish')?.addEventListener('click', () => {
      finishQueueAndReturn();
    });
    return;
  }

  if (minimized) {
    setSafeHtml(
      root,
      `<div style="${S.pill}"><span style="${S.dot}background:#22c55e;"></span><button style="${S.btn}" id="cc-unmin">CheapCheck</button></div>`
    );
    root.querySelector('#cc-unmin')?.addEventListener('click', () => {
      minimized = false;
      renderUi();
    });
    return;
  }

  const p = liveProductPage;
  const v = liveProductVerdict;

  if (!drawerOpen) {
    let label = 'Scanning page...';
    let dotColor = '#3b82f6';
    if (p && !productScanning) {
      if (p.status !== 'ok') {
        label = 'Could not read variants';
        dotColor = '#f59e0b';
      } else if (v && liveProductSpec) {
        if (v.matches) {
          dotColor = '#22c55e';
          const total =
            v.verifiedItemPrice !== null
              ? roundMoney(v.verifiedItemPrice + (v.shippingPrice ?? 0))
              : null;
          label = `✓ ${formatMoney(total, p.currency)}${
            v.selectedVariantLabel && v.selectedVariantLabel !== 'Standard listing'
              ? ` · ${v.selectedVariantLabel.slice(0, 22)}`
              : ''
          }`;
        } else {
          dotColor = '#ef4444';
          label = `✕ ${v.reason.replace(/^Rejected:\s*/i, '').slice(0, 32)}`;
        }
      } else if (p.variants.length > 0) {
        const prices = p.variants
          .filter((o) => o.inStock && o.price !== null)
          .map((o) => o.price as number);
        const range =
          prices.length > 0
            ? `${formatMoney(Math.min(...prices))}–${formatMoney(Math.max(...prices))}`
            : '';
        label = `${p.variants.length} SKUs ${range}`;
        dotColor = '#22c55e';
      } else {
        label = `${p.store}: ${formatMoney(p.basePrice, p.currency)}`;
        dotColor = '#22c55e';
      }
    }

    setSafeHtml(
      root,
      `
      <div style="${S.pill}">
        <span style="${S.dot}background:${dotColor};"></span>
        <span style="${S.pillText}">${esc(label)}</span>
        <button style="${S.btnPrimary}" id="cc-open-prod">Details</button>
        <button style="${S.btn}" id="cc-min">−</button>
      </div>
    `
    );
    root.querySelector('#cc-open-prod')?.addEventListener('click', () => {
      drawerOpen = true;
      renderUi();
    });
    root.querySelector('#cc-min')?.addEventListener('click', () => {
      minimized = true;
      renderUi();
    });
    return;
  }

  const variantsSorted = [...(p?.variants ?? [])].sort(
    (a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY)
  );

  setSafeHtml(
    root,
    `
    <div style="${S.sheet}">
      <div style="${S.sheetHead}">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="${S.dot}background:#22c55e;"></span>
          <strong style="color:#f8fafc;white-space:nowrap;">CheapCheck</strong>
          <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p?.store || '')}</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button style="${S.btn}" id="cc-rescan">${productScanning ? '...' : 'Re-scan'}</button>
          <button style="${S.btn}" id="cc-close">✕</button>
        </div>
      </div>
      <div style="${S.sheetBody}">
        ${
          productScanning
            ? '<div style="padding:14px;text-align:center;color:#94a3b8;">Scanning live page variants...</div>'
            : !p
              ? '<div style="padding:14px;color:#94a3b8;">No product data found.</div>'
              : `
                <div style="font-weight:700;color:#f8fafc;margin-bottom:6px;">${esc(p.title || p.url)}</div>
                ${
                  v && liveProductSpec
                    ? `<div style="${S.card}border-left:3px solid ${v.matches ? '#22c55e' : '#ef4444'};cursor:default;">
                        <div style="font-size:11px;color:#94a3b8;margin-bottom:2px;">Last search: <strong>${esc(liveProductSpec.rawQuery)}</strong></div>
                        <div style="font-weight:700;color:${v.matches ? '#4ade80' : '#fca5a5'};">${esc(v.reason)}</div>
                      </div>`
                    : ''
                }
                ${
                  variantsSorted.length > 0
                    ? `<div style="font-size:11px;color:#94a3b8;margin:6px 0 4px;">All SKU Options (${variantsSorted.length})</div>
                       ${variantsSorted
                         .map((opt) => {
                           const isPicked = v?.matches && v.selectedVariantId === opt.id;
                           const rowStyle = `display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border-bottom:1px solid #1f2937;font-size:12px;${
                             isPicked ? 'background:rgba(34,197,94,0.14);border-radius:6px;' : ''
                           }${opt.inStock ? '' : 'color:#64748b;text-decoration:line-through;'}`;
                           return `<div style="${rowStyle}">
                             <span>${isPicked ? '✓ ' : ''}${esc(opt.label)}</span>
                             <strong>${formatMoney(opt.price, opt.currency)}${opt.inStock ? '' : ' (OOS)'}</strong>
                           </div>`;
                         })
                         .join('')}`
                    : `<div style="${S.card}cursor:default;">
                        <div style="display:flex;align-items:center;justify-content:space-between;">
                          <span>Base Price (${esc(conditionLabel(p.condition) || 'Listing')})</span>
                          <span style="font-weight:800;font-size:15px;color:#4ade80;">${formatMoney(p.basePrice, p.currency)}</span>
                        </div>
                        <div style="font-size:11px;color:#94a3b8;margin-top:4px;">
                          Shipping: ${p.shippingPrice === 0 ? 'Free' : formatMoney(p.shippingPrice, p.currency)} · Stock: ${p.inStock ? 'Available' : 'Sold / Out of Stock'}
                        </div>
                      </div>`
                }
              `
        }
      </div>
    </div>
  `
  );

  root.querySelector('#cc-close')?.addEventListener('click', () => {
    drawerOpen = false;
    renderUi();
  });
  root.querySelector('#cc-rescan')?.addEventListener('click', () => {
    void scanCurrentProductPage();
  });
}

function renderSearchUi(): void {
  const isGoogle = window.location.hostname.toLowerCase().includes('google.');
  const isGoogleShopping = isGoogle && /[?&](?:udm=28|tbm=shop)\b/i.test(window.location.search);
  if (scannedCards.length === 0 && isGoogle && !isGoogleShopping) {
    removeRoot();
    return;
  }

  const root = ensureRoot();
  if (scannedCards.length === 0) {
    setSafeHtml(
      root,
      `
      <div style="${S.pill}">
        <span style="${S.dot}background:#f59e0b;"></span>
        <span style="${S.pillText}">CheapCheck · 0 cards</span>
        <button style="${S.btnPrimary}" id="cc-rescan-empty">Rescan</button>
        <button style="${S.btn}" id="cc-min-empty">−</button>
      </div>
    `
    );
    root.querySelector('#cc-rescan-empty')?.addEventListener('click', () => {
      void initCurrentPage();
    });
    root.querySelector('#cc-min-empty')?.addEventListener('click', () => {
      removeRoot();
    });
    return;
  }

  const all = Array.from(resultsByCanon.values());
  const verifiedAll = all.filter((r) => r.bucket === 'verified');
  const unverified = all.filter((r) => r.bucket === 'unverified');
  const rejected = all.filter((r) => r.bucket === 'rejected');

  const verified = verifiedAll
    .filter((r) => {
      if (condFilter === 'new') return r.condition === 'new';
      if (condFilter === 'used') return r.condition === 'used' || r.condition === 'refurbished';
      return true;
    })
    .sort((a, b) => {
      if (sortMode === 'store') return a.store.localeCompare(b.store);
      return (
        (a.verifiedTotalPrice ?? Number.POSITIVE_INFINITY) -
        (b.verifiedTotalPrice ?? Number.POSITIVE_INFINITY)
      );
    });

  const lowest =
    verified
      .map((r) => r.verifiedTotalPrice)
      .filter((p): p is number => p !== null)
      .sort((a, b) => a - b)[0] ?? null;

  const okCount = scannedCards.filter((s) => s.candidate.triageStatus === 'ok').length;
  const baitCount = scannedCards.length - okCount;
  const verifyN = Math.min(settings.maxVerifyCount, okCount);

  if (minimized) {
    setSafeHtml(
      root,
      `<div style="${S.pill}"><span style="${S.dot}background:#22c55e;"></span><button style="${S.btn}" id="cc-unmin">CheapCheck (${verified.length})</button></div>`
    );
    root.querySelector('#cc-unmin')?.addEventListener('click', () => {
      minimized = false;
      renderUi();
    });
    return;
  }

  if (!drawerOpen) {
    const isEbay = window.location.hostname.toLowerCase().includes('ebay.');
    const includeAuctions = Boolean(currentSpec.includeAuctions);
    const bestTxt = lowest !== null ? ` · ${formatMoney(lowest)}` : '';
    const auctionBtn = isEbay
      ? `<button style="${S.btn}${
          includeAuctions
            ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;color:#fde68a;'
            : ''
        }" id="cc-toggle-auctions">Bid: ${includeAuctions ? 'On' : 'Off'}</button>`
      : '';
    setSafeHtml(
      root,
      `
      <div style="${S.pill}">
        <span style="${S.dot}background:#22c55e;"></span>
        <span style="${S.pillText}">${scannedCards.length} items${baitCount > 0 ? ` (${baitCount} bait)` : ''}${bestTxt}</span>
        ${auctionBtn}
        <button style="${S.btnPrimary}" id="cc-verify-top">Verify ${verifyN || scannedCards.length}</button>
        <button style="${S.btn}" id="cc-open">List${verified.length > 0 ? ` (${verified.length})` : ''}</button>
        <button style="${S.btn}" id="cc-min">−</button>
      </div>
    `
    );
    root.querySelector('#cc-toggle-auctions')?.addEventListener('click', () => {
      const nextVal = !currentSpec.includeAuctions;
      currentSpec = { ...currentSpec, includeAuctions: nextVal };
      settings = { ...settings, includeEbayAuctions: nextVal };
      void saveIosSettings({ includeEbayAuctions: nextVal });
      void refilterWithUpdatedSpec();
    });
    root.querySelector('#cc-verify-top')?.addEventListener('click', () => {
      const ok = scannedCards
        .map((s) => s.candidate)
        .filter((c) => c.triageStatus === 'ok')
        .slice(0, settings.maxVerifyCount);
      const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== 'ok');
      void runVerification([...ok, ...bait], false);
    });
    root.querySelector('#cc-open')?.addEventListener('click', () => {
      drawerOpen = true;
      renderUi();
    });
    root.querySelector('#cc-min')?.addEventListener('click', () => {
      minimized = true;
      renderUi();
    });
    return;
  }

  const pct = progressTotal > 0 ? Math.round((progressDone / progressTotal) * 100) : 0;

  const verifiedHtml =
    verified.length === 0
      ? `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;">${
          activeRunToken
            ? 'Checking listings...'
            : `Tap <strong>Verify ${verifyN || scannedCards.length}</strong> above or <strong>Check</strong> on any card.`
        }</div>`
      : verified
          .map((r) => {
            const isBest = lowest !== null && r.verifiedTotalPrice === lowest;
            const expanded = expandedIds.has(r.canonicalUrl);
            const cond = conditionLabel(r.condition);
            const jumped = r.priceDelta !== null && r.priceDelta > 1;
            return `
              <div style="${isBest ? S.cardBest : S.card}" data-exp="${esc(r.canonicalUrl)}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div style="display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap;">
                    <span style="font-weight:800;font-size:15px;color:${isBest ? '#4ade80' : '#f8fafc'};">${formatMoney(r.verifiedTotalPrice, r.currency)}</span>
                    ${jumped ? `<span style="padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(245,158,11,0.18);color:#fbbf24;">+${formatMoney(r.priceDelta, r.currency)}</span>` : ''}
                    <strong style="font-size:12px;color:#e2e8f0;">${esc(r.store)}</strong>
                    ${r.isAuction ? `<span style="padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(245,158,11,0.18);color:#fbbf24;">Auction</span>` : ''}
                    ${cond ? `<span style="padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:#1e293b;color:#94a3b8;">${cond}</span>` : ''}
                  </div>
                  ${
                    r.canonicalUrl.startsWith('fb-tile://') || r.canonicalUrl.startsWith('gshop-card://')
                      ? `<button style="${S.btnPrimary}" data-fb-open="${esc(r.canonicalUrl)}">View</button>`
                      : `<a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
                  }
                </div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(
                  r.selectedVariant && r.selectedVariant !== 'Standard listing'
                    ? r.selectedVariant
                    : r.title
                )}</div>
                ${
                  expanded
                    ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #1f2937;font-size:11px;color:#94a3b8;">
                        <div style="color:#e2e8f0;font-weight:600;">${esc(r.title)}</div>
                        <div style="display:flex;flex-wrap:wrap;gap:10px;margin:5px 0;">
                          <span>Ad: <strong>${formatMoney(r.advertisedPrice, r.currency)}</strong></span>
                          <span>Item: <strong>${formatMoney(r.verifiedItemPrice, r.currency)}</strong></span>
                          <span>Ship: <strong>${r.shippingPrice === 0 ? 'Free' : formatMoney(r.shippingPrice, r.currency)}</strong></span>
                          <span>${esc(r.extractor)}${r.fromCache ? ' · cached' : ''}</span>
                        </div>
                        <div style="color:#cbd5e1;">${esc(r.reason)}</div>
                        <div style="margin-top:6px;text-align:right;">
                          <button style="${S.btn}" data-ref="${esc(r.canonicalUrl)}">Refresh Live</button>
                        </div>
                      </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('');

  const unverifiedHtml =
    unverified.length === 0
      ? ''
      : `
        <div style="margin-top:10px;">
          <div style="font-size:11px;font-weight:700;color:#fbbf24;margin-bottom:5px;">
            Tap to Check Live (${unverified.length})
          </div>
          ${unverified
            .map(
              (r) => `
            <div style="${S.card}cursor:default;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div><strong>${esc(r.store)}</strong> · <span style="color:#cbd5e1;">${formatMoney(r.advertisedPrice, r.currency)}</span></div>
                <a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Check ↗</a>
              </div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.title)}</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${esc(r.reason)}</div>
            </div>`
            )
            .join('')}
        </div>
      `;

  const rejectedHtml =
    rejected.length === 0
      ? ''
      : `
        <button style="${S.subToggle}" id="cc-rej-toggle">
          <span>Rejected / Bait <span style="padding:1px 6px;border-radius:999px;font-size:10px;background:rgba(239,68,68,0.2);color:#f87171;">${rejected.length}</span></span>
          <span>${showRejected ? '▾' : '▸'}</span>
        </button>
        ${
          showRejected
            ? rejected
                .map(
                  (r) => `
                <div style="${S.card}margin-top:6px;cursor:default;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <span><strong>${esc(r.store)}</strong> · ${formatMoney(r.advertisedPrice ?? r.verifiedTotalPrice, r.currency)}</span>
                    ${
                    r.canonicalUrl.startsWith('fb-tile://') || r.canonicalUrl.startsWith('gshop-card://')
                      ? `<button style="${S.btnPrimary}" data-fb-open="${esc(r.canonicalUrl)}">View</button>`
                      : `<a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
                  }
                  </div>
                  <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.title)}</div>
                  <div style="font-size:11px;color:#fca5a5;margin-top:2px;">${esc(r.reason)}</div>
                </div>`
                )
                .join('')
            : ''
        }
      `;

  const tabBtn = (active: boolean) =>
    `border:none;background:${active ? '#1e293b' : 'transparent'};color:${active ? '#f8fafc' : '#94a3b8'};padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;margin:0;`;

  setSafeHtml(
    root,
    `
    <div style="${S.sheet}">
      <div style="${S.sheetHead}">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="${S.dot}background:#22c55e;"></span>
          <strong style="color:#f8fafc;">CheapCheck</strong>
          <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(currentSpec.rawQuery)}</span>
        </div>
        <div style="display:flex;gap:6px;">
          ${
            activeRunToken
              ? `<button style="${S.btnDanger}" id="cc-stop">Stop</button>`
              : `<button style="${S.btnPrimary}" id="cc-go">Verify ${verifyN || scannedCards.length}</button>`
          }
          <button style="${S.btn}" id="cc-close">✕</button>
        </div>
      </div>

      <div style="${S.sheetBody}">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:7px;">
          <span style="font-size:10px;text-transform:uppercase;color:#94a3b8;font-weight:700;min-width:52px;">Match</span>
          ${currentSpec.mustMatch
            .map(
              (m) =>
                `<span style="${S.chipMust}">${esc(m)} <button style="border:none;background:none;color:inherit;padding:0;font-size:13px;cursor:pointer;" data-rm-m="${esc(m)}">×</button></span>`
            )
            .join('')}
          <input style="${S.chipInput}" id="cc-in-m" placeholder="+ spec" />
          <button style="${S.btn}padding:3px 7px;font-size:11px;" id="cc-add-m">+</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:7px;">
          <span style="font-size:10px;text-transform:uppercase;color:#94a3b8;font-weight:700;min-width:52px;">Exclude</span>
          ${currentSpec.excludeTerms
            .slice(0, 8)
            .map(
              (ex) =>
                `<span style="${S.chipEx}">${esc(ex)} <button style="border:none;background:none;color:inherit;padding:0;font-size:13px;cursor:pointer;" data-rm-e="${esc(ex)}">×</button></span>`
            )
            .join('')}
          <input style="${S.chipInput}" id="cc-in-e" placeholder="+ exclude" />
        </div>

        ${
          activeRunToken
            ? `<div style="background:rgba(37,99,235,0.16);border:1px solid rgba(59,130,246,0.35);border-radius:10px;padding:8px 10px;margin-bottom:8px;font-size:12px;">
                <div style="display:flex;justify-content:space-between;">
                  <span>${esc(progressText)}</span>
                  <strong>${progressDone}/${progressTotal}</strong>
                </div>
                <div style="height:5px;background:#1e293b;border-radius:999px;margin-top:5px;overflow:hidden;">
                  <div style="height:100%;background:#3b82f6;width:${Math.max(6, pct)}%;"></div>
                </div>
              </div>`
            : ''
        }

        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin:6px 0 8px;flex-wrap:wrap;">
          <strong style="font-size:12px;color:#f8fafc;">Verified <span style="padding:1px 6px;border-radius:999px;font-size:10px;background:rgba(34,197,94,0.18);color:#4ade80;">${verified.length}</span></strong>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            ${
              window.location.hostname.toLowerCase().includes('ebay.')
                ? `<button style="${S.btn}${
                    currentSpec.includeAuctions
                      ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;color:#fde68a;'
                      : ''
                  }" id="cc-toggle-auctions-drawer">Auctions: ${currentSpec.includeAuctions ? 'On' : 'Off'}</button>`
                : ''
            }
            <div style="display:inline-flex;gap:2px;background:#111827;padding:2px;border-radius:8px;border:1px solid #1f2937;">
              <button style="${tabBtn(condFilter === 'all')}" data-c="all">All</button>
              <button style="${tabBtn(condFilter === 'new')}" data-c="new">New</button>
              <button style="${tabBtn(condFilter === 'used')}" data-c="used">Used</button>
            </div>
            <button style="${S.btn}" id="cc-sort">${sortMode === 'price' ? 'Price ↑' : 'Store'}</button>
          </div>
        </div>

        ${verifiedHtml}
        ${unverifiedHtml}
        ${rejectedHtml}
      </div>

      <div style="${S.sheetFoot}">
        <label style="display:inline-flex;align-items:center;gap:5px;color:#94a3b8;">
          Max verify:
          <input style="width:52px;padding:3px 6px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#f8fafc;font-size:12px;" id="cc-max" type="number" min="1" max="50" value="${settings.maxVerifyCount}" />
        </label>
        <button style="${S.btnDanger}" id="cc-clear-cache">Clear Cache (${cacheCount})</button>
      </div>
    </div>
  `
  );

  root.querySelector('#cc-toggle-auctions-drawer')?.addEventListener('click', () => {
    const nextVal = !currentSpec.includeAuctions;
    currentSpec = { ...currentSpec, includeAuctions: nextVal };
    settings = { ...settings, includeEbayAuctions: nextVal };
    void saveIosSettings({ includeEbayAuctions: nextVal });
    void refilterWithUpdatedSpec();
  });
  root.querySelector('#cc-close')?.addEventListener('click', () => {
    drawerOpen = false;
    renderUi();
  });
  root.querySelector('#cc-stop')?.addEventListener('click', () => {
    activeRunToken = null;
    progressText = '';
    renderUi();
  });
  root.querySelector('#cc-go')?.addEventListener('click', () => {
    const ok = scannedCards
      .map((s) => s.candidate)
      .filter((c) => c.triageStatus === 'ok')
      .slice(0, settings.maxVerifyCount);
    const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== 'ok');
    void runVerification([...ok, ...bait], false);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-rm-m]').forEach((b) => {
    b.addEventListener('click', () => {
      currentSpec = {
        ...currentSpec,
        mustMatch: currentSpec.mustMatch.filter((x) => x !== b.dataset.rmM),
      };
      void refilterWithUpdatedSpec();
    });
  });
  root.querySelectorAll<HTMLButtonElement>('[data-rm-e]').forEach((b) => {
    b.addEventListener('click', () => {
      currentSpec = {
        ...currentSpec,
        excludeTerms: currentSpec.excludeTerms.filter((x) => x !== b.dataset.rmE),
      };
      void refilterWithUpdatedSpec();
    });
  });

  const inM = root.querySelector<HTMLInputElement>('#cc-in-m');
  const submitMustMatch = () => {
    const val = inM?.value.trim() || '';
    if (!val) return;
    if (currentSpec.mustMatch.length === 0) {
      currentQuery = val;
      currentSpec = parseQueryToSpec(val);
      if (window.location.hostname.toLowerCase().includes('facebook.')) {
        saveTypedFacebookQuery(val);
      }
      void refilterWithUpdatedSpec();
      return;
    }
    if (!currentSpec.mustMatch.includes(val)) {
      currentSpec = {
        ...currentSpec,
        rawQuery: currentSpec.rawQuery ? `${currentSpec.rawQuery} ${val}` : val,
        mustMatch: [...currentSpec.mustMatch, val],
      };
      if (window.location.hostname.toLowerCase().includes('facebook.')) {
        saveTypedFacebookQuery(currentSpec.rawQuery);
      }
      void refilterWithUpdatedSpec();
    }
  };
  inM?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitMustMatch();
    }
  });
  root.querySelector('#cc-add-m')?.addEventListener('click', () => {
    submitMustMatch();
  });

  const inE = root.querySelector<HTMLInputElement>('#cc-in-e');
  inE?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && inE.value.trim()) {
      e.preventDefault();
      const val = inE.value.trim();
      if (!currentSpec.excludeTerms.includes(val)) {
        currentSpec = { ...currentSpec, excludeTerms: [...currentSpec.excludeTerms, val] };
        void refilterWithUpdatedSpec();
      }
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-c]').forEach((b) => {
    b.addEventListener('click', () => {
      condFilter = (b.dataset.c as 'all' | 'new' | 'used') || 'all';
      renderUi();
    });
  });

  root.querySelector('#cc-sort')?.addEventListener('click', () => {
    sortMode = sortMode === 'price' ? 'store' : 'price';
    renderUi();
  });

  root.querySelectorAll<HTMLElement>('[data-exp]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a, button')) return;
      const canon = card.dataset.exp || '';
      if (expandedIds.has(canon)) expandedIds.delete(canon);
      else expandedIds.add(canon);
      renderUi();
    });
  });

  const openFacebookMarketplaceTile = (canon: string, initialEl?: HTMLElement) => {
    const liveTile =
      (initialEl && initialEl.isConnected ? initialEl : null) ||
      Array.from(document.querySelectorAll<HTMLElement>('[data-cc-tile-id]')).find(
        (el) => el.getAttribute('data-cc-tile-id') === canon
      );
    if (!liveTile) return;

    // 1. If a real /marketplace/item/<id>/ URL can be resolved from anchors or React props, navigate directly!
    const directUrl = extractFacebookListingUrlFromTile(liveTile);
    if (directUrl) {
      drawerOpen = false;
      renderUi();
      window.location.href = directUrl;
      return;
    }

    // 2. Otherwise close the drawer, jump-scroll into center viewport, and dispatch a full touch/pointer/mouse tap
    drawerOpen = false;
    renderUi();
    try {
      liveTile.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'center' });
    } catch {
      liveTile.scrollIntoView({ block: 'center' });
    }

    window.setTimeout(() => {
      const target =
        liveTile.querySelector<HTMLElement>('a[href], img') ||
        liveTile.querySelector<HTMLElement>('[role="button"], [data-action-id]') ||
        liveTile;
      const rect = target.getBoundingClientRect();
      const cx = Math.round(rect.left + rect.width / 2);
      const cy = Math.round(rect.top + rect.height / 2);

      const fireTap = (el: HTMLElement) => {
        try {
          if (typeof PointerEvent !== 'undefined') {
            el.dispatchEvent(
              new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                clientX: cx,
                clientY: cy,
                pointerType: 'touch',
                isPrimary: true,
              })
            );
          }
        } catch {
          // ignore
        }
        el.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
            clientX: cx,
            clientY: cy,
            view: window,
          })
        );
        try {
          if (typeof PointerEvent !== 'undefined') {
            el.dispatchEvent(
              new PointerEvent('pointerup', {
                bubbles: true,
                cancelable: true,
                clientX: cx,
                clientY: cy,
                pointerType: 'touch',
                isPrimary: true,
              })
            );
          }
        } catch {
          // ignore
        }
        el.dispatchEvent(
          new MouseEvent('mouseup', {
            bubbles: true,
            cancelable: true,
            clientX: cx,
            clientY: cy,
            view: window,
          })
        );
        el.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            clientX: cx,
            clientY: cy,
            view: window,
          })
        );
      };

      const startHref = window.location.href;
      fireTap(target);

      // If tapping the inner img/span didn't open the listing via delegation, also trigger the outer Bloks button / React onClick
      window.setTimeout(() => {
        if (window.location.href !== startHref) return;
        const reactPropKey = Object.keys(liveTile).find((k) => k.startsWith('__reactProps$'));
        const onClick = reactPropKey
          ? ((liveTile as unknown as Record<string, unknown>)[reactPropKey] as Record<string, unknown> | undefined)
              ?.onClick
          : undefined;
        if (typeof onClick === 'function') {
          try {
            (onClick as (ev: unknown) => void)({
              preventDefault: () => {},
              stopPropagation: () => {},
              currentTarget: liveTile,
              target: target,
            });
            return;
          } catch {
            // fall through to native click
          }
        }
        if (target !== liveTile) {
          fireTap(liveTile);
        }
      }, 120);
    }, 120);
  };

  root.querySelectorAll<HTMLButtonElement>('[data-fb-open]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const canon = b.dataset.fbOpen || '';
      const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
      openFacebookMarketplaceTile(canon, found?.element);
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-ref]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const canon = b.dataset.ref || '';
      const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
      if (found) void runVerification([found.candidate], true);
    });
  });

  root.querySelector('#cc-rej-toggle')?.addEventListener('click', () => {
    showRejected = !showRejected;
    renderUi();
  });

  const maxIn = root.querySelector<HTMLInputElement>('#cc-max');
  maxIn?.addEventListener('change', async () => {
    const val = Number(maxIn.value);
    if (Number.isFinite(val)) {
      settings = await saveIosSettings({ maxVerifyCount: val });
      renderUi();
    }
  });

  root.querySelector('#cc-clear-cache')?.addEventListener('click', async () => {
    await clearIosCache();
    cacheCount = 0;
    resultsByCanon.clear();
    updateAllInlineBadges();
    renderUi();
  });
}

function renderUi(): void {
  try {
    if (pageMode === 'product' || (pageMode === 'other' && activeQueue)) {
      renderProductPageUi();
    } else if (pageMode === 'search') {
      renderSearchUi();
    } else {
      removeRoot();
      return;
    }
  } catch (err) {
    showFatalErrorPill(err);
  }
}

async function scanCurrentProductPage(): Promise<void> {
  cancelQueueAdvanceTimer();
  queuePauseReason = '';
  productScanning = true;
  renderUi();
  try {
    await sleep(900);
    const extracted = await extractCurrentPageInBrowser();
    liveProductPage = extracted;
    liveProductSpec = activeQueue?.spec ?? (await loadLastSearchSpec(60));
    if (extracted.status === 'ok') {
      const canon = canonicalizeUrl(extracted.finalUrl || window.location.href);
      await saveIosCachedPage(canon, extracted);
      cacheCount = await getIosCacheCount();
      liveProductVerdict = liveProductSpec
        ? matchExtractedPage(extracted, liveProductSpec)
        : null;
    } else {
      liveProductVerdict = null;
    }
  } catch (err) {
    showFatalErrorPill(err);
  } finally {
    productScanning = false;
    if (activeQueue && !activeQueue.paused) {
      // Never auto-advance past a CAPTCHA / verification gate — pause immediately so user stays in control
      if (liveProductPage?.status === 'blocked') {
        queuePauseReason = 'check required';
        activeQueue = { ...activeQueue, paused: true };
        saveScanQueue(activeQueue);
        renderUi();
        return;
      }
      activeQueue = {
        ...activeQueue,
        completedCount: activeQueue.completedCount + 1,
        matchedCount: activeQueue.matchedCount + (liveProductVerdict?.matches ? 1 : 0),
      };
      saveScanQueue(activeQueue);
      renderUi();
      // Polite human-speed delay before loading the next AliExpress listing
      queueAdvanceTimer = window.setTimeout(() => {
        advanceScanQueueNow();
      }, QUEUE_POST_SCAN_DELAY_MS);
      return;
    }
    renderUi();
  }
}

async function hydrateCachedForCards(cards: ScannedCard[]): Promise<void> {
  for (const sc of cards) {
    const cached = await getIosCachedPage(sc.candidate.canonicalUrl, settings.cacheTtlHours);
    if (cached) {
      resultsByCanon.set(
        sc.candidate.canonicalUrl,
        evaluateCandidateWithPage(sc.candidate, cached, currentSpec, true)
      );
    }
  }
}

async function initCurrentPage(): Promise<void> {
  try {
    pageMode = detectPageMode(window.location.href, document);
    setDiag(`init:mode=${pageMode}`);

    if (pageMode === 'product') {
      clearInlineBadges();
      scannedCards = [];
      resultsByCanon.clear();
      liveProductPage = null;
      liveProductVerdict = null;
      const loadedQueue = loadScanQueue();
      if (loadedQueue) {
        const curCanon = canonicalizeUrl(window.location.href);
        const matchIdx = loadedQueue.urls.findIndex((u) => canonicalizeUrl(u) === curCanon);
        if (matchIdx >= 0) {
          activeQueue = { ...loadedQueue, currentIndex: matchIdx };
          saveScanQueue(activeQueue);
        } else {
          activeQueue = null;
        }
      } else {
        activeQueue = null;
      }
      productScanning = true;
      renderUi();
      settings = await loadIosSettings();
      cacheCount = await getIosCacheCount();
      void scanCurrentProductPage();
      return;
    }

    if (pageMode === 'search') {
      activeQueue = null;
      cancelQueueAdvanceTimer();
      liveProductPage = null;
      liveProductVerdict = null;
      const isFbHost = window.location.hostname.toLowerCase().includes('facebook.');
      currentQuery = extractMobileSearchQuery(window.location.href, document);
      if (!currentQuery && !isFbHost) {
        scannedCards = [];
        renderUi();
        return;
      }
      if (currentQuery && isFbHost) {
        saveTypedFacebookQuery(currentQuery);
      }
      if (!currentQuery && isFbHost) {
        const lastSpec = await loadLastSearchSpec(30);
        if (lastSpec && lastSpec.rawQuery) {
          currentQuery = lastSpec.rawQuery;
          currentSpec = lastSpec;
        } else {
          currentSpec = parseQueryToSpec('');
        }
      } else {
        currentSpec = parseQueryToSpec(currentQuery);
      }

      // Auto-open the ranked price drawer if we just returned from a completed AliExpress auto-scan queue
      if (consumeReturnDrawerFlag(window.location.href)) {
        drawerOpen = true;
        minimized = false;
      }

      // Render immediately before async GM storage calls
      scannedCards = scanMobileSearchPage(document, window.location.href, currentSpec);
      setDiag(`search:q=${currentQuery || '(empty)'}:cards=${scannedCards.length}`);
      if (scannedCards.length > 0) {
        updateAllInlineBadges();
      }
      renderUi();

      settings = await loadIosSettings();
      cacheCount = await getIosCacheCount();
      if (
        window.location.hostname.toLowerCase().includes('ebay.') &&
        Boolean(settings.includeEbayAuctions) !== Boolean(currentSpec.includeAuctions)
      ) {
        currentSpec = { ...currentSpec, includeAuctions: Boolean(settings.includeEbayAuctions) };
        for (const sc of scannedCards) {
          const t = triageSearchCard(sc.candidate, currentSpec);
          sc.candidate.triageStatus = t.status;
          sc.candidate.triageReason = t.reason;
        }
      }
      if (currentQuery) {
        await saveLastSearchSpec(currentSpec);
      }
      if (scannedCards.length > 0) {
        await hydrateCachedForCards(scannedCards);
        updateAllInlineBadges();
      }
      renderUi();

      window.setTimeout(async () => {
        if (pageMode !== 'search' || (!currentQuery && !isFbHost)) return;
        const fresh = scanMobileSearchPage(document, window.location.href, currentSpec);
        if (fresh.length > scannedCards.length) {
          scannedCards = fresh;
          await hydrateCachedForCards(scannedCards);
          updateAllInlineBadges();
          renderUi();
        }
      }, 1200);
      return;
    }

    scannedCards = [];
    resultsByCanon.clear();
    liveProductPage = null;
    clearInlineBadges();
    const strandedQueue = loadScanQueue();
    if (strandedQueue) {
      activeQueue = { ...strandedQueue, paused: true };
      queuePauseReason = 'check required';
      saveScanQueue(activeQueue);
      renderUi();
    } else {
      activeQueue = null;
      removeRoot();
    }
  } catch (err) {
    showFatalErrorPill(err);
  }
}

async function handleRouteChange(force = false): Promise<void> {
  if (!force && window.location.href === lastUrl) return;
  lastUrl = window.location.href;
  activeRunToken = null;
  progressText = '';
  clearInlineBadges();
  scannedCards = [];
  resultsByCanon.clear();
  expandedIds.clear();
  drawerOpen = false;
  minimized = false;
  await initCurrentPage();
}

window.addEventListener('popstate', () => {
  void handleRouteChange();
});
window.setInterval(() => {
  if (window.location.href !== lastUrl) {
    void handleRouteChange();
    return;
  }
  // Facebook's desktop/mobile SPA (including iPad Safari) often keeps or changes Marketplace DOM
  // in-place and may detach nodes during React hydration.
  if (window.location.hostname.toLowerCase().includes('facebook.')) {
    const liveMode = detectPageMode(window.location.href, document);
    if (liveMode !== pageMode) {
      void handleRouteChange(true);
      return;
    }
    if (pageMode === 'search') {
      const liveQuery = extractMobileSearchQuery(window.location.href, document);
      if (liveQuery && liveQuery !== currentQuery) {
        void handleRouteChange(true);
        return;
      }
    }
  }
  if ((pageMode === 'search' || pageMode === 'product') && !document.getElementById(HOST_ROOT_ID)) {
    const isGoogle = window.location.hostname.toLowerCase().includes('google.');
    const isGoogleShopping = isGoogle && /[?&](?:udm=28|tbm=shop)\b/i.test(window.location.search);
    if (!isGoogle || isGoogleShopping || scannedCards.length > 0) {
      renderUi();
    }
  }
}, 800);

let rescanTimer: number | null = null;
const observer = new MutationObserver((mutations) => {
  if (window.location.href !== lastUrl) {
    void handleRouteChange();
    return;
  }
  const isFbHost = window.location.hostname.toLowerCase().includes('facebook.');
  if (pageMode !== 'search' || (!currentQuery && !isFbHost) || rescanTimer !== null) return;
  // Ignore DOM mutations caused by our own pill or inline badges
  const hasExternalMutation = mutations.some((m) => {
    const target = m.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return true;
    if (target.id === HOST_ROOT_ID || target.closest(`#${HOST_ROOT_ID}`)) return false;
    if (target.hasAttribute(BADGE_ATTR) || target.closest(`[${BADGE_ATTR}]`)) return false;
    const addedOwnOnly =
      m.addedNodes.length > 0 &&
      Array.from(m.addedNodes).every((n) => {
        const el = n as HTMLElement;
        return (
          el.nodeType === 1 &&
          (el.id === HOST_ROOT_ID || el.hasAttribute?.(BADGE_ATTR))
        );
      });
    return !addedOwnOnly;
  });
  if (!hasExternalMutation) return;

  rescanTimer = window.setTimeout(async () => {
    rescanTimer = null;
    if (pageMode !== 'search' || (!currentQuery && !isFbHost)) return;
    const prevSet = new Set(scannedCards.map((s) => s.candidate.canonicalUrl));
    const fresh = scanMobileSearchPage(document, window.location.href, currentSpec);
    const newlyFound = fresh.filter((s) => !prevSet.has(s.candidate.canonicalUrl));
    if (newlyFound.length > 0 || (scannedCards.length === 0 && fresh.length > 0)) {
      scannedCards = fresh;
      await hydrateCachedForCards(newlyFound);
      updateAllInlineBadges();
      renderUi();
    }
  }, 900);
});

function attachFacebookSearchCapture(): void {
  if (!window.location.hostname.toLowerCase().includes('facebook.')) return;
  const captureFromEl = (target: EventTarget | null) => {
    if (!target || !(target instanceof HTMLElement)) return;
    if (target.closest(`#${HOST_ROOT_ID}`)) return;
    if (target instanceof HTMLInputElement) {
      const t = (target.type || 'text').toLowerCase();
      if (t !== 'text' && t !== 'search') return;
      if (target.value.trim().length >= 2) {
        saveTypedFacebookQuery(target.value);
      }
    }
  };
  document.addEventListener('input', (e) => captureFromEl(e.target), true);
  document.addEventListener('change', (e) => captureFromEl(e.target), true);
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter') {
        captureFromEl(e.target);
        window.setTimeout(() => {
          const liveQuery = extractMobileSearchQuery(window.location.href, document);
          if (liveQuery && liveQuery !== currentQuery) {
            void handleRouteChange(true);
          }
        }, 650);
      }
    },
    true
  );
}

function boot(): void {
  try {
    if (window.top !== window.self) return;
    setDiag(`boot:ok:${window.location.hostname}`);
    attachFacebookSearchCapture();
    void initCurrentPage().then(() => {
      const target = document.documentElement || document.body;
      if (target) {
        observer.observe(target, { childList: true, subtree: true });
      }
    });
  } catch (err) {
    showFatalErrorPill(err);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
