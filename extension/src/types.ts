export type ListingCondition = 'new' | 'used' | 'refurbished' | 'for_parts' | 'unknown';
export type VerificationBucket = 'verified' | 'rejected' | 'unverified';
export type LlmMode = 'none' | 'ollama' | 'gemini' | 'openai-compatible';

export interface ExtensionSettings {
  maxVerifyCount: number;
  cacheTtlHours: number;
  tabTimeoutSec: number;
  includeEbayAuctions?: boolean;
  llmMode: LlmMode;
  ollamaUrl: string;
  ollamaModel: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
}

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  maxVerifyCount: 20,
  cacheTtlHours: 6,
  tabTimeoutSec: 14,
  includeEbayAuctions: false,
  llmMode: 'none',
  ollamaUrl: 'http://localhost:11434/v1',
  ollamaModel: 'qwen2.5:7b',
  geminiApiKey: '',
  geminiModel: 'gemini-3-flash-preview',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
};

export interface QuerySpec {
  rawQuery: string;
  mustMatch: string[];
  excludeTerms: string[];
  preferredCondition: 'any' | 'new' | 'used';
  includeAuctions?: boolean;
}

export interface SearchCardCandidate {
  id: string;
  url: string;
  canonicalUrl: string;
  title: string;
  store: string;
  advertisedPrice: number | null;
  shippingText?: string;
  shippingPrice: number | null;
  conditionText?: string;
  isAuction: boolean;
  isPriceRange: boolean;
  triageStatus: 'ok' | 'likely_bait' | 'auction';
  triageReason?: string;
}

export interface VariantOption {
  id: string;
  label: string;
  attributes: Record<string, string>;
  price: number | null;
  currency: string;
  shippingPrice: number | null;
  inStock: boolean;
}

export interface ExtractedProductPage {
  url: string;
  finalUrl: string;
  store: string;
  extractor:
    | 'aliexpress'
    | 'ebay'
    | 'facebook'
    | 'mercari'
    | 'amazon'
    | 'shopify'
    | 'jsonld'
    | 'generic'
    | 'search-card';
  status: 'ok' | 'blocked' | 'error';
  blockReason?: string;
  title: string;
  description: string;
  specsText?: string;
  basePrice: number | null;
  currency: string;
  shippingPrice: number | null;
  shippingNote?: string;
  condition: ListingCondition;
  isAuction: boolean;
  inStock: boolean;
  variants: VariantOption[];
  extractedAt: string;
}

export interface VerifiedListing {
  id: string;
  url: string;
  canonicalUrl: string;
  store: string;
  title: string;
  bucket: VerificationBucket;
  advertisedPrice: number | null;
  verifiedItemPrice: number | null;
  shippingPrice: number | null;
  shippingNote?: string;
  verifiedTotalPrice: number | null;
  priceDelta: number | null;
  currency: string;
  selectedVariant: string | null;
  availableVariantsCount: number;
  condition: ListingCondition;
  isAuction: boolean;
  inStock: boolean;
  reason: string;
  extractor: string;
  fromCache: boolean;
  usedLlm: boolean;
  verifiedAt: string;
}

export interface CachedExtractionEntry {
  canonicalUrl: string;
  page: ExtractedProductPage;
  cachedAt: number;
}

export type RuntimeMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: Partial<ExtensionSettings> }
  | { type: 'CLEAR_CACHE' }
  | { type: 'GET_CACHE_STATS' }
  | { type: 'LOOKUP_CACHED'; canonicalUrls: string[]; spec: QuerySpec }
  | {
      type: 'VERIFY_BATCH';
      jobId: string;
      spec: QuerySpec;
      candidates: SearchCardCandidate[];
      forceRefresh?: boolean;
    }
  | { type: 'CANCEL_JOB'; jobId: string }
  | {
      type: 'REFILTER_URLS';
      spec: QuerySpec;
      candidates: SearchCardCandidate[];
    }
  | { type: 'INSPECT_ACTIVE_TAB' };

export type BackgroundProgressMessage =
  | {
      type: 'JOB_PROGRESS';
      jobId: string;
      currentIndex: number;
      total: number;
      currentStore: string;
      currentUrl: string;
    }
  | {
      type: 'JOB_RESULT';
      jobId: string;
      result: VerifiedListing;
      completed: number;
      total: number;
    }
  | {
      type: 'JOB_DONE';
      jobId: string;
      cancelled: boolean;
    };
