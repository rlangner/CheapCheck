import {
  DEFAULT_EXTENSION_SETTINGS,
  type CachedExtractionEntry,
  type ExtensionSettings,
  type ExtractedProductPage,
} from './types.js';

const SETTINGS_KEY = 'cheapcheck_settings';
const CACHE_KEY = 'cheapcheck_url_cache';
const MAX_CACHE_ENTRIES = 250;

export async function loadSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = (data[SETTINGS_KEY] ?? {}) as Partial<ExtensionSettings>;
  return {
    ...DEFAULT_EXTENSION_SETTINGS,
    ...stored,
  };
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next: ExtensionSettings = {
    ...current,
    ...patch,
    maxVerifyCount: Math.max(
      1,
      Math.min(50, Math.round(patch.maxVerifyCount ?? current.maxVerifyCount))
    ),
    cacheTtlHours: Math.max(
      0,
      Math.min(168, Math.round(patch.cacheTtlHours ?? current.cacheTtlHours))
    ),
    tabTimeoutSec: Math.max(
      5,
      Math.min(30, Math.round(patch.tabTimeoutSec ?? current.tabTimeoutSec))
    ),
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

async function readCacheMap(): Promise<Record<string, CachedExtractionEntry>> {
  const data = await chrome.storage.local.get(CACHE_KEY);
  return (data[CACHE_KEY] ?? {}) as Record<string, CachedExtractionEntry>;
}

export async function getCachedPage(
  canonicalUrl: string,
  ttlHours: number
): Promise<ExtractedProductPage | null> {
  const map = await readCacheMap();
  const entry = map[canonicalUrl];
  if (!entry) return null;
  if (ttlHours > 0) {
    const ageMs = Date.now() - entry.cachedAt;
    if (ageMs > ttlHours * 3600 * 1000) return null;
  }
  return entry.page;
}

export async function getCachedPageAnyAge(
  canonicalUrl: string
): Promise<ExtractedProductPage | null> {
  const map = await readCacheMap();
  return map[canonicalUrl]?.page ?? null;
}

export async function saveCachedPage(
  canonicalUrl: string,
  page: ExtractedProductPage
): Promise<void> {
  const map = await readCacheMap();
  map[canonicalUrl] = {
    canonicalUrl,
    page,
    cachedAt: Date.now(),
  };

  // Prune oldest entries if cache grows large
  const keys = Object.keys(map);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => map[a].cachedAt - map[b].cachedAt)
      .slice(0, keys.length - MAX_CACHE_ENTRIES)
      .forEach((k) => {
        delete map[k];
      });
  }

  await chrome.storage.local.set({ [CACHE_KEY]: map });
}

export async function clearAllCache(): Promise<void> {
  await chrome.storage.local.remove(CACHE_KEY);
}

export async function getCacheStats(): Promise<{ count: number }> {
  const map = await readCacheMap();
  return { count: Object.keys(map).length };
}
