import type { ExtractedProductPage, QuerySpec } from '../types.js';

export interface IosSettings {
  maxVerifyCount: number;
  cacheTtlHours: number;
  includeEbayAuctions: boolean;
}

export interface IosScanQueue {
  returnUrl: string;
  spec: QuerySpec;
  urls: string[];
  currentIndex: number;
  startedAt: number;
  paused: boolean;
  completedCount: number;
  matchedCount: number;
}

export const DEFAULT_IOS_SETTINGS: IosSettings = {
  maxVerifyCount: 20,
  cacheTtlHours: 6,
  includeEbayAuctions: false,
};

interface CachedEntry {
  canonicalUrl: string;
  page: ExtractedProductPage;
  cachedAt: number;
}

interface GmXhrDetails {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  timeout?: number;
  onload?: (resp: { status: number; responseText: string; finalUrl?: string }) => void;
  onerror?: (err: unknown) => void;
  ontimeout?: () => void;
}

interface GmGlobal {
  GM?: {
    getValue?: (key: string, defaultValue?: unknown) => Promise<unknown>;
    setValue?: (key: string, value: unknown) => Promise<void>;
    deleteValue?: (key: string) => Promise<void>;
    addStyle?: (css: string) => void;
    xmlHttpRequest?: (details: GmXhrDetails) => void;
  };
  GM_getValue?: (key: string, defaultValue?: unknown) => unknown;
  GM_setValue?: (key: string, value: unknown) => void;
  GM_deleteValue?: (key: string) => void;
  GM_xmlhttpRequest?: (details: GmXhrDetails) => void;
}

declare const GM:
  | {
      getValue?: (key: string, defaultValue?: unknown) => Promise<unknown>;
      setValue?: (key: string, value: unknown) => Promise<void>;
      deleteValue?: (key: string) => Promise<void>;
      addStyle?: (css: string) => void;
      xmlHttpRequest?: (details: GmXhrDetails) => void;
    }
  | undefined;
declare const GM_getValue: ((key: string, defaultValue?: unknown) => unknown) | undefined;
declare const GM_setValue: ((key: string, value: unknown) => void) | undefined;
declare const GM_deleteValue: ((key: string) => void) | undefined;
declare const GM_xmlhttpRequest: ((details: GmXhrDetails) => void) | undefined;

const g = globalThis as unknown as GmGlobal;

function getGmApi() {
  const gmObj = typeof GM !== 'undefined' ? GM : g.GM;
  const xhr =
    gmObj && typeof gmObj.xmlHttpRequest === 'function'
      ? gmObj.xmlHttpRequest.bind(gmObj)
      : typeof GM_xmlhttpRequest === 'function'
        ? GM_xmlhttpRequest
        : g.GM_xmlhttpRequest;
  const getVal =
    gmObj && typeof gmObj.getValue === 'function'
      ? gmObj.getValue.bind(gmObj)
      : typeof GM_getValue === 'function'
        ? GM_getValue
        : g.GM_getValue;
  const setVal =
    gmObj && typeof gmObj.setValue === 'function'
      ? gmObj.setValue.bind(gmObj)
      : typeof GM_setValue === 'function'
        ? GM_setValue
        : g.GM_setValue;
  const delVal =
    gmObj && typeof gmObj.deleteValue === 'function'
      ? gmObj.deleteValue.bind(gmObj)
      : typeof GM_deleteValue === 'function'
        ? GM_deleteValue
        : g.GM_deleteValue;
  const addStyle =
    gmObj && typeof gmObj.addStyle === 'function'
      ? gmObj.addStyle.bind(gmObj)
      : undefined;
  return { gmObj, xhr, getVal, setVal, delVal, addStyle };
}

export function gmAddStyle(css: string): void {
  try {
    const { addStyle } = getGmApi();
    if (addStyle) {
      addStyle(css);
      return;
    }
  } catch {
    // ignore
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    Promise.resolve(promise)
      .then((val) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

const SETTINGS_KEY = 'cheapcheck_ios_settings';
const CACHE_KEY = 'cheapcheck_ios_cache';
const LAST_SPEC_KEY = 'cheapcheck_ios_last_spec';
const QUEUE_KEY = 'cheapcheck_ios_scan_queue';
const RETURN_DRAWER_KEY = 'cheapcheck_ios_open_drawer_on_return';
const MAX_CACHE_ENTRIES = 200;
const QUEUE_MAX_AGE_MS = 20 * 60 * 1000;

export async function gmGet<T>(key: string, fallback: T): Promise<T> {
  const { getVal } = getGmApi();
  try {
    if (getVal) {
      const val = await withTimeout(Promise.resolve(getVal(key, undefined)), 1200, undefined);
      if (val !== undefined && val !== null) {
        return typeof val === 'string' ? (JSON.parse(val) as T) : (val as T);
      }
    }
  } catch {
    // Fall through to localStorage
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export async function gmSet(key: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    // ignore quota errors
  }
  const { setVal } = getGmApi();
  try {
    if (setVal) {
      await withTimeout(Promise.resolve(setVal(key, serialized)), 1200, undefined);
    }
  } catch {
    // ignore
  }
}

export async function gmDelete(key: string): Promise<void> {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
  const { delVal } = getGmApi();
  try {
    if (delVal) {
      await withTimeout(Promise.resolve(delVal(key)), 1200, undefined);
    }
  } catch {
    // ignore
  }
}

export async function loadIosSettings(): Promise<IosSettings> {
  const saved = await gmGet<Partial<IosSettings>>(SETTINGS_KEY, {});
  return {
    maxVerifyCount: Math.max(
      1,
      Math.min(50, Math.round(saved.maxVerifyCount ?? DEFAULT_IOS_SETTINGS.maxVerifyCount))
    ),
    cacheTtlHours: Math.max(
      0,
      Math.min(168, Math.round(saved.cacheTtlHours ?? DEFAULT_IOS_SETTINGS.cacheTtlHours))
    ),
    includeEbayAuctions: Boolean(
      saved.includeEbayAuctions ?? DEFAULT_IOS_SETTINGS.includeEbayAuctions
    ),
  };
}

export async function saveIosSettings(patch: Partial<IosSettings>): Promise<IosSettings> {
  const cur = await loadIosSettings();
  const next: IosSettings = {
    maxVerifyCount: Math.max(
      1,
      Math.min(50, Math.round(patch.maxVerifyCount ?? cur.maxVerifyCount))
    ),
    cacheTtlHours: Math.max(
      0,
      Math.min(168, Math.round(patch.cacheTtlHours ?? cur.cacheTtlHours))
    ),
    includeEbayAuctions: Boolean(patch.includeEbayAuctions ?? cur.includeEbayAuctions),
  };
  await gmSet(SETTINGS_KEY, next);
  return next;
}

export async function saveLastSearchSpec(spec: QuerySpec): Promise<void> {
  await gmSet(LAST_SPEC_KEY, { spec, savedAt: Date.now() });
}

export async function loadLastSearchSpec(maxAgeMinutes = 60): Promise<QuerySpec | null> {
  const stored = await gmGet<{ spec?: QuerySpec; savedAt?: number } | null>(LAST_SPEC_KEY, null);
  if (!stored?.spec || !stored.savedAt) return null;
  if (Date.now() - stored.savedAt > maxAgeMinutes * 60 * 1000) return null;
  return stored.spec;
}

export async function getIosCachedPage(
  canonicalUrl: string,
  ttlHours: number
): Promise<ExtractedProductPage | null> {
  const map = await gmGet<Record<string, CachedEntry>>(CACHE_KEY, {});
  const entry = map[canonicalUrl];
  if (!entry) return null;
  if (ttlHours > 0 && Date.now() - entry.cachedAt > ttlHours * 3600 * 1000) {
    return null;
  }
  const p = entry.page;
  if (!p || p.status !== 'ok' || !p.title || (p.basePrice === null && p.variants.length === 0)) {
    return null;
  }
  return p;
}

export async function getIosCachedPageAnyAge(
  canonicalUrl: string
): Promise<ExtractedProductPage | null> {
  const map = await gmGet<Record<string, CachedEntry>>(CACHE_KEY, {});
  return map[canonicalUrl]?.page ?? null;
}

export async function saveIosCachedPage(
  canonicalUrl: string,
  page: ExtractedProductPage
): Promise<void> {
  if (
    page.status !== 'ok' ||
    !page.title ||
    (page.basePrice === null && page.variants.length === 0)
  ) {
    return;
  }
  const map = await gmGet<Record<string, CachedEntry>>(CACHE_KEY, {});
  map[canonicalUrl] = { canonicalUrl, page, cachedAt: Date.now() };
  const keys = Object.keys(map);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => map[a].cachedAt - map[b].cachedAt)
      .slice(0, keys.length - MAX_CACHE_ENTRIES)
      .forEach((k) => {
        delete map[k];
      });
  }
  await gmSet(CACHE_KEY, map);
}

export async function getIosCacheCount(): Promise<number> {
  const map = await gmGet<Record<string, CachedEntry>>(CACHE_KEY, {});
  return Object.keys(map).length;
}

export async function clearIosCache(): Promise<void> {
  await gmDelete(CACHE_KEY);
}

export function loadScanQueue(): IosScanQueue | null {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return null;
    const q = JSON.parse(raw) as IosScanQueue;
    if (!q || !Array.isArray(q.urls) || !q.startedAt) return null;
    if (Date.now() - q.startedAt > QUEUE_MAX_AGE_MS) {
      window.localStorage.removeItem(QUEUE_KEY);
      return null;
    }
    return q;
  } catch {
    return null;
  }
}

export function saveScanQueue(queue: IosScanQueue): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore
  }
}

export function clearScanQueue(): void {
  try {
    window.localStorage.removeItem(QUEUE_KEY);
  } catch {
    // ignore
  }
}

export function setReturnDrawerFlag(returnUrl: string): void {
  try {
    window.localStorage.setItem(
      RETURN_DRAWER_KEY,
      JSON.stringify({ returnUrl, savedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function consumeReturnDrawerFlag(currentUrl: string): boolean {
  try {
    const raw = window.localStorage.getItem(RETURN_DRAWER_KEY);
    if (!raw) return false;
    window.localStorage.removeItem(RETURN_DRAWER_KEY);
    const parsed = JSON.parse(raw) as { returnUrl?: string; savedAt?: number };
    if (!parsed.savedAt || Date.now() - parsed.savedAt > 5 * 60 * 1000) return false;
    return Boolean(parsed.returnUrl && currentUrl.includes(new URL(parsed.returnUrl).pathname));
  } catch {
    return false;
  }
}

export interface FetchHtmlResponse {
  ok: boolean;
  status: number;
  finalUrl: string;
  text: string;
  error?: string;
}

export function hasCrossOriginGmXhr(): boolean {
  return Boolean(getGmApi().xhr);
}

function isSameOrigin(targetUrl: string): boolean {
  try {
    return new URL(targetUrl, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Rewrites same-site mobile/desktop subdomains (e.g., www.aliexpress.us <-> m.aliexpress.us,
 * www.facebook.com <-> m.facebook.com) to match the current origin so native fetch() stays
 * same-origin and sends real Safari session cookies without CORS failures.
 */
export function normalizeSameSiteOrigin(targetUrl: string): string {
  try {
    const target = new URL(targetUrl, window.location.href);
    const cur = new URL(window.location.href);
    if (target.origin === cur.origin) return target.href;
    const stripSub = (h: string) => h.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
    if (stripSub(target.hostname) === stripSub(cur.hostname)) {
      target.protocol = cur.protocol;
      target.hostname = cur.hostname;
      return target.href;
    }
    return target.href;
  } catch {
    return targetUrl;
  }
}

/**
 * Fetches page HTML/JSON politely:
 * - Same-origin (or same-site mobile/desktop subdomain) URLs use native fetch() with real Safari cookies.
 * - Cross-origin URLs use GM.xmlHttpRequest when granted.
 */
export async function fetchPageText(
  url: string,
  timeoutMs = 13000,
  accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
): Promise<FetchHtmlResponse> {
  const fetchUrl = normalizeSameSiteOrigin(url);
  if (isSameOrigin(fetchUrl)) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(fetchUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: accept },
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const text = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        finalUrl: res.url || fetchUrl,
        text,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        finalUrl: fetchUrl,
        text: '',
        error: (err as Error).message || 'Fetch failed',
      };
    }
  }

  const xhrFn = getGmApi().xhr;
  if (!xhrFn) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      text: '',
      error: 'Cross-origin fetch unavailable (tap link to verify directly on the product page).',
    };
  }

  return new Promise<FetchHtmlResponse>((resolve) => {
    try {
      xhrFn({
        method: 'GET',
        url,
        headers: { Accept: accept },
        timeout: timeoutMs,
        onload: (resp) => {
          resolve({
            ok: resp.status >= 200 && resp.status < 300,
            status: resp.status,
            finalUrl: resp.finalUrl || url,
            text: resp.responseText || '',
          });
        },
        onerror: () => {
          resolve({
            ok: false,
            status: 0,
            finalUrl: url,
            text: '',
            error: 'Network blocked or unavailable (tap link to check).',
          });
        },
        ontimeout: () => {
          resolve({
            ok: false,
            status: 0,
            finalUrl: url,
            text: '',
            error: 'Request timed out (tap link to check).',
          });
        },
      });
    } catch (err) {
      resolve({
        ok: false,
        status: 0,
        finalUrl: url,
        text: '',
        error: (err as Error).message || 'GM request failed',
      });
    }
  });
}
