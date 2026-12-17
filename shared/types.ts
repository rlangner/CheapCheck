export type LLMProvider = 'gemini' | 'openai-compatible';
export type SearchProvider = 'serper' | 'serpapi';
export type ListingCondition = 'new' | 'used' | 'refurbished' | 'for_parts' | 'unknown';
export type VerificationBucket = 'verified' | 'rejected' | 'unverified';
export type CandidateSource =
  | 'serper-shopping'
  | 'serper-web'
  | 'serpapi-shopping'
  | 'serpapi-web'
  | 'manual';

export interface AppSettings {
  llmProvider: LLMProvider;
  geminiApiKey: string;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  searchProvider: SearchProvider;
  serperApiKey: string;
  serpapiApiKey: string;
  maxCandidates: number;
  concurrency: number;
  cacheTtlHours: number;
  country: string;
  currency: string;
}

export interface PublicAppSettings {
  llmProvider: LLMProvider;
  hasGeminiApiKey: boolean;
  geminiApiKeyPreview: string;
  geminiModel: string;
  openaiBaseUrl: string;
  hasOpenaiApiKey: boolean;
  openaiApiKeyPreview: string;
  openaiModel: string;
  searchProvider: SearchProvider;
  hasSerperApiKey: boolean;
  serperApiKeyPreview: string;
  hasSerpapiApiKey: boolean;
  serpapiApiKeyPreview: string;
  maxCandidates: number;
  concurrency: number;
  cacheTtlHours: number;
  country: string;
  currency: string;
}

export interface QuerySpec {
  rawQuery: string;
  productName: string;
  mustMatch: string[];
  excludeTerms: string[];
  notes: string;
  preferredCondition: 'any' | 'new' | 'used';
}

export interface CandidateListing {
  url: string;
  canonicalUrl: string;
  title: string;
  store: string;
  advertisedPrice: number | null;
  advertisedCurrency: string;
  source: CandidateSource;
  snippet?: string;
}

export interface VariantOption {
  id: string;
  label: string;
  attributes: Record<string, string>;
  price: number | null;
  currency: string;
  shippingPrice: number | null;
  inStock: boolean;
  url?: string;
}

export interface ExtractedPage {
  url: string;
  finalUrl: string;
  store: string;
  extractor:
    | 'aliexpress'
    | 'ebay'
    | 'shopify'
    | 'jsonld'
    | 'playwright-generic'
    | 'visible-browser'
    | 'http-generic';
  status: 'ok' | 'blocked' | 'error';
  blockReason?: string;
  title: string;
  description: string;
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

export interface VerifiedResult {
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
  verifiedAt: string;
}

export interface SearchRun {
  id: string;
  query: string;
  spec: QuerySpec;
  manualUrls: string[];
  status: 'running' | 'completed' | 'error';
  totalCandidates: number;
  processedCandidates: number;
  results: VerifiedResult[];
  createdAt: string;
  completedAt: string | null;
  error?: string;
}

export interface SearchHistoryItem {
  id: string;
  query: string;
  status: 'running' | 'completed' | 'error';
  totalCandidates: number;
  verifiedCount: number;
  rejectedCount: number;
  unverifiedCount: number;
  lowestPrice: number | null;
  currency: string;
  createdAt: string;
}

export type StreamEvent =
  | { type: 'run_started'; run: SearchRun }
  | { type: 'spec_parsed'; spec: QuerySpec }
  | { type: 'candidates_found'; totalCandidates: number; candidates: CandidateListing[] }
  | { type: 'candidate_checking'; url: string; store: string; index: number; total: number }
  | { type: 'result_ready'; result: VerifiedResult; processedCandidates: number; totalCandidates: number }
  | { type: 'run_completed'; run: SearchRun }
  | { type: 'run_error'; error: string };

export interface VisibleBrowserSessionInfo {
  sessionId: string;
  url: string;
  runId?: string;
  resultId?: string;
  status: 'open' | 'captured' | 'closed' | 'error';
  message?: string;
}
