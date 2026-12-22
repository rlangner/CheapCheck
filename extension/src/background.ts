import { extractCurrentPageInBrowser } from './dom-extractor.js';
import { maybeResolveAmbiguousWithLlm } from './llm.js';
import {
  canonicalizeUrl,
  detectConditionFromText,
  extractStoreName,
  matchExtractedPage,
} from './matcher.js';
import {
  clearAllCache,
  getCachedPage,
  getCachedPageAnyAge,
  getCacheStats,
  loadSettings,
  saveCachedPage,
  saveSettings,
} from './storage.js';
import type {
  BackgroundProgressMessage,
  ExtensionSettings,
  ExtractedProductPage,
  QuerySpec,
  RuntimeMessage,
  SearchCardCandidate,
  VerifiedListing,
} from './types.js';

const cancelledJobs = new Set<string>();

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendToTab(tabId: number, msg: BackgroundProgressMessage): void {
  chrome.tabs.sendMessage(tabId, msg).catch(() => {
    // Tab might have navigated away or closed
  });
}

function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      resolve();
    };

    const onUpdated = (updatedId: number, info: { status?: string }) => {
      if (updatedId === tabId && info.status === 'complete') {
        finish();
      }
    };

    const onRemoved = (removedId: number) => {
      if (removedId === tabId) finish();
    };

    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

async function inspectUrlInBackgroundTab(
  url: string,
  timeoutSec: number
): Promise<ExtractedProductPage> {
  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    if (tabId === undefined) {
      throw new Error('Browser did not return a tab ID.');
    }

    await waitForTabComplete(tabId, timeoutSec * 1000);
    // Allow brief SPA hydration (AliExpress / eBay dynamic price blocks)
    await sleep(1400);

    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: extractCurrentPageInBrowser,
      world: 'MAIN',
    });

    const extracted = results?.[0]?.result as ExtractedProductPage | undefined;
    if (!extracted) {
      return {
        url,
        finalUrl: url,
        store: extractStoreName(url),
        extractor: 'generic',
        status: 'error',
        blockReason: 'Could not read page content from tab.',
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
    return extracted;
  } catch (err) {
    return {
      url,
      finalUrl: url,
      store: extractStoreName(url),
      extractor: 'generic',
      status: 'error',
      blockReason: `Tab inspection failed: ${(err as Error).message}`,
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
  } finally {
    if (tabId !== undefined) {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

async function evaluatePageForCandidate(
  candidate: SearchCardCandidate,
  page: ExtractedProductPage,
  spec: QuerySpec,
  settings: ExtensionSettings,
  fromCache: boolean
): Promise<VerifiedListing> {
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
      reason: page.blockReason || 'Page requires manual check.',
      extractor: page.extractor,
      fromCache,
      usedLlm: false,
      verifiedAt: now,
    };
  }

  // For single-item peer-to-peer listings (Facebook Marketplace / Mercari), fall back to the
  // search card's title or price if the background tab DOM didn't expose one cleanly.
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

  const ruleDecision = matchExtractedPage(effectivePage, spec);
  const { decision, usedLlm } = await maybeResolveAmbiguousWithLlm(
    effectivePage,
    spec,
    ruleDecision,
    settings
  );

  const itemPrice = decision.verifiedItemPrice;
  const shipPrice = decision.shippingPrice ?? candidate.shippingPrice;
  const totalPrice = itemPrice !== null ? roundMoney(itemPrice + (shipPrice ?? 0)) : null;
  const priceDelta =
    totalPrice !== null && candidate.advertisedPrice !== null
      ? roundMoney(totalPrice - candidate.advertisedPrice)
      : null;

  return {
    id: candidate.id,
    url: page.finalUrl || candidate.url,
    canonicalUrl: candidate.canonicalUrl,
    store: page.store || candidate.store,
    title: page.title || candidate.title,
    bucket: decision.matches ? 'verified' : 'rejected',
    advertisedPrice: candidate.advertisedPrice,
    verifiedItemPrice: itemPrice,
    shippingPrice: shipPrice,
    shippingNote: page.shippingNote ?? candidate.shippingText,
    verifiedTotalPrice: totalPrice,
    priceDelta,
    currency: page.currency || 'USD',
    selectedVariant: decision.selectedVariantLabel,
    availableVariantsCount: page.variants.length,
    condition: decision.condition,
    isAuction: page.isAuction,
    inStock: page.inStock,
    reason: decision.reason,
    extractor: page.extractor,
    fromCache,
    usedLlm,
    verifiedAt: now,
  };
}

function buildInstantRejectedFromTriage(candidate: SearchCardCandidate): VerifiedListing {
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
    condition: candidate.conditionText ? detectConditionFromText(candidate.conditionText) : 'unknown',
    isAuction: candidate.isAuction,
    inStock: true,
    reason: `Instant triage: ${candidate.triageReason || 'does not match requirements'}.`,
    extractor: 'search-card',
    fromCache: false,
    usedLlm: false,
    verifiedAt: new Date().toISOString(),
  };
}

async function runBatchVerification(
  tabId: number,
  jobId: string,
  spec: QuerySpec,
  candidates: SearchCardCandidate[],
  forceRefresh: boolean
): Promise<void> {
  cancelledJobs.delete(jobId);
  const settings = await loadSettings();
  const total = candidates.length;
  let completed = 0;

  for (let i = 0; i < candidates.length; i++) {
    if (cancelledJobs.has(jobId)) {
      sendToTab(tabId, { type: 'JOB_DONE', jobId, cancelled: true });
      cancelledJobs.delete(jobId);
      return;
    }

    const candidate = candidates[i];
    sendToTab(tabId, {
      type: 'JOB_PROGRESS',
      jobId,
      currentIndex: i,
      total,
      currentStore: candidate.store,
      currentUrl: candidate.url,
    });

    // Skip opening a tab for obvious auctions / accessories already triaged on search page
    // (unless user explicitly requested verifying a single card)
    if (candidates.length > 1 && candidate.triageStatus !== 'ok') {
      const rejected = buildInstantRejectedFromTriage(candidate);
      completed++;
      sendToTab(tabId, {
        type: 'JOB_RESULT',
        jobId,
        result: rejected,
        completed,
        total,
      });
      continue;
    }

    let page: ExtractedProductPage | null = null;
    let fromCache = false;

    if (!forceRefresh) {
      const cached = await getCachedPage(candidate.canonicalUrl, settings.cacheTtlHours);
      if (
        cached &&
        cached.status === 'ok' &&
        Boolean(cached.title) &&
        (cached.basePrice !== null || cached.variants.length > 0)
      ) {
        page = cached;
        fromCache = true;
      }
    }

    if (!page) {
      if (candidate.url.startsWith('gshop-card://') || candidate.url.startsWith('fb-tile://')) {
        page = {
          url: candidate.url,
          finalUrl: candidate.url,
          store: candidate.store,
          extractor: candidate.url.startsWith('fb-tile://') ? 'facebook' : 'generic',
          status: 'ok',
          title: candidate.title,
          description: candidate.title,
          basePrice: candidate.advertisedPrice,
          currency: 'USD',
          shippingPrice: candidate.shippingPrice,
          shippingNote: candidate.shippingText,
          condition: detectConditionFromText(candidate.conditionText || candidate.title),
          isAuction: candidate.isAuction,
          inStock: true,
          variants: [],
          extractedAt: new Date().toISOString(),
        };
      } else {
        page = await inspectUrlInBackgroundTab(candidate.url, settings.tabTimeoutSec);
      }
      if (
        page.status === 'ok' &&
        Boolean(page.title) &&
        (page.basePrice !== null || page.variants.length > 0)
      ) {
        await saveCachedPage(candidate.canonicalUrl, page);
      }
    }

    let result: VerifiedListing;
    try {
      result = await evaluatePageForCandidate(candidate, page, spec, settings, fromCache);
    } catch (err) {
      result = {
        id: candidate.id,
        url: page.finalUrl || candidate.url,
        canonicalUrl: candidate.canonicalUrl,
        store: page.store || candidate.store,
        title: (typeof page.title === 'string' && page.title) || candidate.title,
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
        reason: `Could not evaluate listing: ${(err as Error).message || 'unexpected error'}`,
        extractor: page.extractor,
        fromCache,
        usedLlm: false,
        verifiedAt: new Date().toISOString(),
      };
    }
    completed++;
    sendToTab(tabId, {
      type: 'JOB_RESULT',
      jobId,
      result,
      completed,
      total,
    });

    // Polite pacing between uncached background tabs
    if (!fromCache && i < candidates.length - 1 && !cancelledJobs.has(jobId)) {
      await sleep(500);
    }
  }

  sendToTab(tabId, { type: 'JOB_DONE', jobId, cancelled: false });
}

chrome.runtime.onMessage.addListener((rawMsg: RuntimeMessage, sender, sendResponse) => {
  void (async () => {
    try {
      switch (rawMsg.type) {
        case 'GET_SETTINGS': {
          const settings = await loadSettings();
          sendResponse({ ok: true, settings });
          return;
        }
        case 'SAVE_SETTINGS': {
          const settings = await saveSettings(rawMsg.settings);
          sendResponse({ ok: true, settings });
          return;
        }
        case 'CLEAR_CACHE': {
          await clearAllCache();
          sendResponse({ ok: true });
          return;
        }
        case 'GET_CACHE_STATS': {
          const stats = await getCacheStats();
          sendResponse({ ok: true, stats });
          return;
        }
        case 'LOOKUP_CACHED': {
          const settings = await loadSettings();
          const found: Record<string, VerifiedListing> = {};
          for (const canon of rawMsg.canonicalUrls) {
            const cached = await getCachedPage(canon, settings.cacheTtlHours);
            if (
              !cached ||
              cached.status !== 'ok' ||
              !cached.title ||
              (cached.basePrice === null && cached.variants.length === 0)
            ) {
              continue;
            }
            const fakeCandidate: SearchCardCandidate = {
              id: canon,
              url: cached.finalUrl || canon,
              canonicalUrl: canon,
              title: cached.title,
              store: cached.store,
              advertisedPrice: null,
              shippingPrice: cached.shippingPrice,
              isAuction: cached.isAuction,
              isPriceRange: false,
              triageStatus: 'ok',
            };
            found[canon] = await evaluatePageForCandidate(
              fakeCandidate,
              cached,
              rawMsg.spec,
              settings,
              true
            );
          }
          sendResponse({ ok: true, cachedResults: found });
          return;
        }
        case 'REFILTER_URLS': {
          const settings = await loadSettings();
          const results: VerifiedListing[] = [];
          for (const candidate of rawMsg.candidates) {
            const cached = await getCachedPageAnyAge(candidate.canonicalUrl);
            if (cached && cached.status === 'ok') {
              results.push(
                await evaluatePageForCandidate(candidate, cached, rawMsg.spec, settings, true)
              );
            } else if (candidate.triageStatus !== 'ok') {
              results.push(buildInstantRejectedFromTriage(candidate));
            }
          }
          sendResponse({ ok: true, results });
          return;
        }
        case 'VERIFY_BATCH': {
          const tabId = sender.tab?.id;
          if (tabId === undefined) {
            sendResponse({ ok: false, error: 'No originating tab ID.' });
            return;
          }
          void runBatchVerification(
            tabId,
            rawMsg.jobId,
            rawMsg.spec,
            rawMsg.candidates,
            Boolean(rawMsg.forceRefresh)
          );
          sendResponse({ ok: true, started: true });
          return;
        }
        case 'CANCEL_JOB': {
          cancelledJobs.add(rawMsg.jobId);
          sendResponse({ ok: true });
          return;
        }
        case 'INSPECT_ACTIVE_TAB': {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!activeTab?.id || !activeTab.url) {
            sendResponse({ ok: false, error: 'No active tab found.' });
            return;
          }
          const res = await chrome.scripting.executeScript({
            target: { tabId: activeTab.id },
            func: extractCurrentPageInBrowser,
            world: 'MAIN',
          });
          const page = res?.[0]?.result as ExtractedProductPage | undefined;
          if (!page) {
            sendResponse({ ok: false, error: 'Could not extract product data from this page.' });
            return;
          }
          if (page.status === 'ok') {
            await saveCachedPage(canonicalizeUrl(page.finalUrl || activeTab.url), page);
          }
          sendResponse({ ok: true, page });
          return;
        }
      }
    } catch (err) {
      sendResponse({ ok: false, error: (err as Error).message });
    }
  })();
  return true; // keep async message channel open
});
