import type { AppSettings, LLMProvider, PublicAppSettings, SearchProvider } from '../shared/types.js';
import type { AppDatabase } from './db.js';
import { maskSecret } from './utils.js';

function parseBoundedInt(val: string | undefined, fallback: number, min: number, max: number): number {
  if (!val) return fallback;
  const parsed = Number.parseInt(val, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function getEffectiveSettings(db: AppDatabase): AppSettings {
  const stored = db.getAllSettings();
  const pick = (key: string, envKey: string, fallback = ''): string => {
    if (stored[key] !== undefined && stored[key] !== '') return stored[key];
    const envVal = process.env[envKey];
    if (envVal !== undefined && envVal !== '') return envVal;
    return fallback;
  };

  const llmProviderRaw = pick('llmProvider', 'LLM_PROVIDER', 'gemini');
  const llmProvider: LLMProvider =
    llmProviderRaw === 'openai-compatible' ? 'openai-compatible' : 'gemini';

  const searchProviderRaw = pick('searchProvider', 'SEARCH_PROVIDER', 'serper');
  const searchProvider: SearchProvider = searchProviderRaw === 'serpapi' ? 'serpapi' : 'serper';

  return {
    llmProvider,
    geminiApiKey: pick('geminiApiKey', 'GEMINI_API_KEY', ''),
    geminiModel: pick('geminiModel', 'GEMINI_MODEL', 'gemini-3-flash-preview'),
    openaiBaseUrl: pick('openaiBaseUrl', 'OPENAI_BASE_URL', 'https://api.openai.com/v1'),
    openaiApiKey: pick('openaiApiKey', 'OPENAI_API_KEY', ''),
    openaiModel: pick('openaiModel', 'OPENAI_MODEL', 'gpt-4o-mini'),
    searchProvider,
    serperApiKey: pick('serperApiKey', 'SERPER_API_KEY', ''),
    serpapiApiKey: pick('serpapiApiKey', 'SERPAPI_API_KEY', ''),
    maxCandidates: parseBoundedInt(pick('maxCandidates', 'MAX_CANDIDATES', '15'), 15, 1, 50),
    concurrency: parseBoundedInt(pick('concurrency', 'CONCURRENCY', '3'), 3, 1, 8),
    cacheTtlHours: parseBoundedInt(pick('cacheTtlHours', 'CACHE_TTL_HOURS', '6'), 6, 0, 168),
    country: pick('country', 'COUNTRY', 'us').toLowerCase(),
    currency: pick('currency', 'CURRENCY', 'USD').toUpperCase(),
  };
}

export function toPublicSettings(s: AppSettings): PublicAppSettings {
  return {
    llmProvider: s.llmProvider,
    hasGeminiApiKey: Boolean(s.geminiApiKey),
    geminiApiKeyPreview: maskSecret(s.geminiApiKey),
    geminiModel: s.geminiModel,
    openaiBaseUrl: s.openaiBaseUrl,
    hasOpenaiApiKey: Boolean(s.openaiApiKey),
    openaiApiKeyPreview: maskSecret(s.openaiApiKey),
    openaiModel: s.openaiModel,
    searchProvider: s.searchProvider,
    hasSerperApiKey: Boolean(s.serperApiKey),
    serperApiKeyPreview: maskSecret(s.serperApiKey),
    hasSerpapiApiKey: Boolean(s.serpapiApiKey),
    serpapiApiKeyPreview: maskSecret(s.serpapiApiKey),
    maxCandidates: s.maxCandidates,
    concurrency: s.concurrency,
    cacheTtlHours: s.cacheTtlHours,
    country: s.country,
    currency: s.currency,
  };
}

export interface SettingsUpdatePayload {
  llmProvider?: LLMProvider;
  geminiApiKey?: string;
  geminiModel?: string;
  openaiBaseUrl?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  searchProvider?: SearchProvider;
  serperApiKey?: string;
  serpapiApiKey?: string;
  maxCandidates?: number;
  concurrency?: number;
  cacheTtlHours?: number;
  country?: string;
  currency?: string;
}

export function updateSettings(db: AppDatabase, payload: SettingsUpdatePayload): AppSettings {
  const toSave: Record<string, string> = {};

  if (payload.llmProvider === 'gemini' || payload.llmProvider === 'openai-compatible') {
    toSave.llmProvider = payload.llmProvider;
  }
  if (typeof payload.geminiApiKey === 'string') {
    toSave.geminiApiKey = payload.geminiApiKey.trim();
  }
  if (typeof payload.geminiModel === 'string' && payload.geminiModel.trim()) {
    toSave.geminiModel = payload.geminiModel.trim();
  }
  if (typeof payload.openaiBaseUrl === 'string' && payload.openaiBaseUrl.trim()) {
    toSave.openaiBaseUrl = payload.openaiBaseUrl.trim();
  }
  if (typeof payload.openaiApiKey === 'string') {
    toSave.openaiApiKey = payload.openaiApiKey.trim();
  }
  if (typeof payload.openaiModel === 'string' && payload.openaiModel.trim()) {
    toSave.openaiModel = payload.openaiModel.trim();
  }
  if (payload.searchProvider === 'serper' || payload.searchProvider === 'serpapi') {
    toSave.searchProvider = payload.searchProvider;
  }
  if (typeof payload.serperApiKey === 'string') {
    toSave.serperApiKey = payload.serperApiKey.trim();
  }
  if (typeof payload.serpapiApiKey === 'string') {
    toSave.serpapiApiKey = payload.serpapiApiKey.trim();
  }
  if (typeof payload.maxCandidates === 'number' && Number.isFinite(payload.maxCandidates)) {
    toSave.maxCandidates = String(Math.max(1, Math.min(50, Math.round(payload.maxCandidates))));
  }
  if (typeof payload.concurrency === 'number' && Number.isFinite(payload.concurrency)) {
    toSave.concurrency = String(Math.max(1, Math.min(8, Math.round(payload.concurrency))));
  }
  if (typeof payload.cacheTtlHours === 'number' && Number.isFinite(payload.cacheTtlHours)) {
    toSave.cacheTtlHours = String(Math.max(0, Math.min(168, Math.round(payload.cacheTtlHours))));
  }
  if (typeof payload.country === 'string' && payload.country.trim()) {
    toSave.country = payload.country.trim().toLowerCase();
  }
  if (typeof payload.currency === 'string' && payload.currency.trim()) {
    toSave.currency = payload.currency.trim().toUpperCase();
  }

  if (Object.keys(toSave).length > 0) {
    db.setSettings(toSave);
  }
  return getEffectiveSettings(db);
}
