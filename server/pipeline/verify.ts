import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  AppSettings,
  CandidateListing,
  ExtractedPage,
  QuerySpec,
  SearchRun,
  StreamEvent,
  VerifiedResult,
} from '../../shared/types.js';
import { getEffectiveSettings } from '../config.js';
import type { AppDatabase } from '../db.js';
import {
  closeVisibleBrowserSession,
  readVisibleBrowserSession,
} from '../extractors/browser.js';
import { extractProductPage, parseCapturedHtml } from '../extractors/index.js';
import {
  heuristicParseQuery,
  parseQueryToSpec,
  verifyExtractedPageWithLlm,
} from '../llm/client.js';
import { discoverCandidates } from '../search/index.js';
import { canonicalizeUrl, extractStoreName, normalizeUrlsInput, roundMoney } from '../utils.js';

export interface PipelineDeps {
  discover?: typeof discoverCandidates;
  extract?: typeof extractProductPage;
  parseSpec?: typeof parseQueryToSpec;
  verifyPage?: typeof verifyExtractedPageWithLlm;
}

const activeRunEmitters = new Map<string, EventEmitter>();

export function getRunEmitter(runId: string): EventEmitter | undefined {
  return activeRunEmitters.get(runId);
}

export function sortVerifiedResults(results: VerifiedResult[]): VerifiedResult[] {
  const bucketRank = { verified: 0, unverified: 1, rejected: 2 };
  return [...results].sort((a, b) => {
    const br = bucketRank[a.bucket] - bucketRank[b.bucket];
    if (br !== 0) return br;
    if (a.bucket === 'verified') {
      const pa = a.verifiedTotalPrice ?? Number.POSITIVE_INFINITY;
      const pb = b.verifiedTotalPrice ?? Number.POSITIVE_INFINITY;
      return pa - pb;
    }
    const aa = a.advertisedPrice ?? Number.POSITIVE_INFINITY;
    const ab = b.advertisedPrice ?? Number.POSITIVE_INFINITY;
    return aa - ab;
  });
}

export async function evaluateExtractedPage(
  candidate: {
    id?: string;
    url: string;
    canonicalUrl: string;
    store: string;
    title: string;
    advertisedPrice: number | null;
    advertisedCurrency?: string;
  },
  page: ExtractedPage,
  spec: QuerySpec,
  settings: AppSettings,
  fromCache: boolean,
  verifyFn: typeof verifyExtractedPageWithLlm = verifyExtractedPageWithLlm
): Promise<VerifiedResult> {
  const resultId = candidate.id || crypto.randomUUID();
  const now = new Date().toISOString();

  if (page.status === 'blocked' || page.status === 'error') {
    return {
      id: resultId,
      url: page.finalUrl || candidate.url,
      canonicalUrl: candidate.canonicalUrl,
      store: page.store || candidate.store || extractStoreName(candidate.url),
      title: page.title || candidate.title || candidate.url,
      bucket: 'unverified',
      advertisedPrice: candidate.advertisedPrice,
      verifiedItemPrice: null,
      shippingPrice: null,
      verifiedTotalPrice: null,
      priceDelta: null,
      currency: candidate.advertisedCurrency || settings.currency || 'USD',
      selectedVariant: null,
      availableVariantsCount: 0,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      reason:
        page.blockReason ||
        'Could not automatically verify this page (CAPTCHA, login wall, or network block).',
      extractor: page.extractor,
      fromCache,
      verifiedAt: now,
    };
  }

  const decision = await verifyFn(page, spec, settings);
  const itemPrice = decision.verifiedItemPrice;
  const shipPrice = decision.shippingPrice;
  const totalPrice =
    itemPrice !== null ? roundMoney(itemPrice + (shipPrice ?? 0)) : null;
  const priceDelta =
    totalPrice !== null && candidate.advertisedPrice !== null
      ? roundMoney(totalPrice - candidate.advertisedPrice)
      : null;

  return {
    id: resultId,
    url: page.finalUrl || candidate.url,
    canonicalUrl: candidate.canonicalUrl,
    store: page.store || candidate.store || extractStoreName(candidate.url),
    title: page.title || candidate.title || candidate.url,
    bucket: decision.matches ? 'verified' : 'rejected',
    advertisedPrice: candidate.advertisedPrice,
    verifiedItemPrice: itemPrice,
    shippingPrice: shipPrice,
    shippingNote: page.shippingNote,
    verifiedTotalPrice: totalPrice,
    priceDelta,
    currency: page.currency || candidate.advertisedCurrency || settings.currency || 'USD',
    selectedVariant: decision.selectedVariantLabel,
    availableVariantsCount: page.variants.length,
    condition: decision.condition,
    isAuction: page.isAuction,
    inStock: page.inStock,
    reason: decision.reason,
    extractor: page.extractor,
    fromCache,
    verifiedAt: now,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => next()));
}

export interface StartSearchParams {
  db: AppDatabase;
  query: string;
  manualUrls?: string[];
  specOverride?: QuerySpec;
  forceRefresh?: boolean;
  deps?: PipelineDeps;
}

export function startSearchRun(params: StartSearchParams): SearchRun {
  const { db, query, forceRefresh = false, deps = {} } = params;
  const cleanQuery = query.trim();
  const cleanManualUrls = normalizeUrlsInput(params.manualUrls ?? []);

  if (!cleanQuery && cleanManualUrls.length === 0) {
    throw new Error('Provide a product search query or at least one product URL.');
  }

  const initialSpec: QuerySpec =
    params.specOverride ??
    heuristicParseQuery(cleanQuery || 'Product verification');

  const runId = crypto.randomUUID();
  const now = new Date().toISOString();

  const run: SearchRun = {
    id: runId,
    query: cleanQuery || `${cleanManualUrls.length} pasted URL(s)`,
    spec: initialSpec,
    manualUrls: cleanManualUrls,
    status: 'running',
    totalCandidates: 0,
    processedCandidates: 0,
    results: [],
    createdAt: now,
    completedAt: null,
  };

  db.createSearchRun(run);

  const emitter = new EventEmitter();
  activeRunEmitters.set(runId, emitter);

  const emit = (event: StreamEvent) => {
    emitter.emit('event', event);
  };

  // Run pipeline asynchronously so HTTP POST returns immediately with the run ID
  void (async () => {
    const settings = getEffectiveSettings(db);
    const discoverFn = deps.discover ?? discoverCandidates;
    const extractFn = deps.extract ?? extractProductPage;
    const parseSpecFn = deps.parseSpec ?? parseQueryToSpec;
    const verifyFn = deps.verifyPage ?? verifyExtractedPageWithLlm;

    try {
      emit({ type: 'run_started', run });

      // 1. Parse query spec (unless user explicitly supplied edited spec)
      let activeSpec = initialSpec;
      if (!params.specOverride && cleanQuery) {
        activeSpec = await parseSpecFn(cleanQuery, settings);
        run.spec = activeSpec;
        db.updateSearchRun(runId, { spec: activeSpec });
      }
      emit({ type: 'spec_parsed', spec: activeSpec });

      // 2. Discover candidate URLs
      const { candidates } = await discoverFn(cleanQuery, cleanManualUrls, settings);
      run.totalCandidates = candidates.length;
      db.updateSearchRun(runId, { totalCandidates: candidates.length });
      emit({
        type: 'candidates_found',
        totalCandidates: candidates.length,
        candidates,
      });

      // 3. Concurrently extract + verify each candidate
      let processed = 0;
      await runWithConcurrency(candidates, settings.concurrency, async (candidate: CandidateListing, idx: number) => {
        emit({
          type: 'candidate_checking',
          url: candidate.url,
          store: candidate.store,
          index: idx,
          total: candidates.length,
        });

        let extracted: ExtractedPage | null = null;
        let fromCache = false;

        if (!forceRefresh) {
          extracted = db.getCachedExtraction(candidate.canonicalUrl, settings.cacheTtlHours);
          if (extracted && extracted.status === 'ok') {
            fromCache = true;
          } else {
            extracted = null;
          }
        }

        if (!extracted) {
          extracted = await extractFn(candidate.url);
          if (extracted.status === 'ok') {
            db.saveCachedExtraction(candidate.canonicalUrl, candidate.url, extracted);
          }
        }

        const verified = await evaluateExtractedPage(
          candidate,
          extracted,
          activeSpec,
          settings,
          fromCache,
          verifyFn
        );

        processed++;
        run.processedCandidates = processed;
        run.results.push(verified);
        db.upsertSearchResult(runId, verified);
        db.updateSearchRun(runId, { processedCandidates: processed });

        emit({
          type: 'result_ready',
          result: verified,
          processedCandidates: processed,
          totalCandidates: candidates.length,
        });
      });

      run.results = sortVerifiedResults(run.results);
      run.status = 'completed';
      run.completedAt = new Date().toISOString();
      db.updateSearchRun(runId, {
        status: 'completed',
        completedAt: run.completedAt,
      });
      emit({ type: 'run_completed', run });
    } catch (err) {
      const msg = (err as Error).message || 'Unexpected verification error';
      run.status = 'error';
      run.error = msg;
      run.completedAt = new Date().toISOString();
      db.updateSearchRun(runId, {
        status: 'error',
        error: msg,
        completedAt: run.completedAt,
      });
      emit({ type: 'run_error', error: msg });
    } finally {
      // Keep emitter briefly so late SSE subscribers catch completion, then clean up
      setTimeout(() => {
        activeRunEmitters.delete(runId);
      }, 15000);
    }
  })();

  return run;
}

export async function refilterSearchRun(
  db: AppDatabase,
  runId: string,
  updatedSpec: QuerySpec,
  deps: PipelineDeps = {}
): Promise<SearchRun> {
  const run = db.getSearchRun(runId);
  if (!run) {
    throw new Error('Search run not found.');
  }
  const settings = getEffectiveSettings(db);
  const verifyFn = deps.verifyPage ?? verifyExtractedPageWithLlm;

  const updatedResults: VerifiedResult[] = [];

  for (const existing of run.results) {
    const cachedPage = db.getCachedExtractionAnyAge(existing.canonicalUrl);
    if (!cachedPage || cachedPage.status !== 'ok') {
      updatedResults.push(existing);
      continue;
    }

    const reevaluated = await evaluateExtractedPage(
      {
        id: existing.id,
        url: existing.url,
        canonicalUrl: existing.canonicalUrl,
        store: existing.store,
        title: existing.title,
        advertisedPrice: existing.advertisedPrice,
        advertisedCurrency: existing.currency,
      },
      cachedPage,
      updatedSpec,
      settings,
      true,
      verifyFn
    );
    updatedResults.push(reevaluated);
  }

  const sorted = sortVerifiedResults(updatedResults);
  db.updateSearchRun(runId, { spec: updatedSpec });
  db.replaceSearchResults(runId, sorted);

  return {
    ...run,
    spec: updatedSpec,
    results: sorted,
  };
}

export async function refreshSingleResult(
  db: AppDatabase,
  runId: string,
  resultId: string,
  deps: PipelineDeps = {}
): Promise<VerifiedResult> {
  const run = db.getSearchRun(runId);
  if (!run) throw new Error('Search run not found.');
  const existing = run.results.find((r) => r.id === resultId);
  if (!existing) throw new Error('Result not found in search run.');

  const settings = getEffectiveSettings(db);
  const extractFn = deps.extract ?? extractProductPage;
  const verifyFn = deps.verifyPage ?? verifyExtractedPageWithLlm;

  const extracted = await extractFn(existing.url);
  if (extracted.status === 'ok') {
    db.saveCachedExtraction(existing.canonicalUrl, existing.url, extracted);
  }

  const updated = await evaluateExtractedPage(
    {
      id: existing.id,
      url: existing.url,
      canonicalUrl: existing.canonicalUrl,
      store: existing.store,
      title: existing.title,
      advertisedPrice: existing.advertisedPrice,
      advertisedCurrency: existing.currency,
    },
    extracted,
    run.spec,
    settings,
    false,
    verifyFn
  );

  db.upsertSearchResult(runId, updated);
  return updated;
}

export async function captureVisibleBrowserResult(
  db: AppDatabase,
  sessionId: string,
  deps: PipelineDeps = {}
): Promise<{ result: VerifiedResult; extracted: ExtractedPage }> {
  const { session, html, finalUrl, runParams } = await readVisibleBrowserSession(sessionId);
  const extracted = parseCapturedHtml(html, finalUrl || session.url, runParams);
  const canon = canonicalizeUrl(finalUrl || session.url);

  if (extracted.status === 'ok') {
    db.saveCachedExtraction(canon, finalUrl || session.url, extracted);
  }

  const settings = getEffectiveSettings(db);
  const verifyFn = deps.verifyPage ?? verifyExtractedPageWithLlm;

  let spec = heuristicParseQuery(extracted.title || 'Product');
  let existing: VerifiedResult | undefined;

  if (session.runId) {
    const run = db.getSearchRun(session.runId);
    if (run) {
      spec = run.spec;
      if (session.resultId) {
        existing = run.results.find((r) => r.id === session.resultId);
      }
    }
  }

  const result = await evaluateExtractedPage(
    {
      id: existing?.id,
      url: finalUrl || session.url,
      canonicalUrl: existing?.canonicalUrl || canon,
      store: extracted.store || existing?.store || extractStoreName(finalUrl || session.url),
      title: extracted.title || existing?.title || finalUrl,
      advertisedPrice: existing?.advertisedPrice ?? null,
      advertisedCurrency: existing?.currency || settings.currency,
    },
    extracted,
    spec,
    settings,
    false,
    verifyFn
  );

  if (session.runId) {
    db.upsertSearchResult(session.runId, result);
  }

  await closeVisibleBrowserSession(sessionId);
  return { result, extracted };
}
