import type {
  AppSettings,
  ExtractedPage,
  ListingCondition,
  QuerySpec,
  VariantOption,
} from '../../shared/types.js';
import { buildSpecParsingPrompt, buildVariantVerificationPrompt } from './prompts.js';

export interface LLMVerificationDecision {
  matches: boolean;
  selectedVariantId: string | null;
  selectedVariantLabel: string | null;
  verifiedItemPrice: number | null;
  shippingPrice: number | null;
  condition: ListingCondition;
  reason: string;
  usedLlm: boolean;
}

const DEFAULT_BAIT_EXCLUSIONS = [
  'for parts',
  'not working',
  'broken',
  'box only',
  'empty box',
  'fan shroud',
  'heatsink only',
  'cooler only',
  'bracket only',
  'shroud',
];

const CAPACITY_TIERS_GB = [4, 6, 8, 12, 16, 24, 32, 48, 64, 80, 96, 128, 256, 512];

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function callGeminiModelOnce(
  prompt: string,
  model: string,
  apiKey: string
): Promise<Record<string, unknown>> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Gemini API error ${res.status} (${model}): ${body.slice(0, 200)}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const parsed = extractJsonObject(text);
  if (!parsed) {
    throw new Error(`Gemini (${model}) returned non-JSON output`);
  }
  return parsed;
}

async function callGeminiJson(prompt: string, settings: AppSettings): Promise<Record<string, unknown>> {
  const primaryModel = settings.geminiModel || 'gemini-3-flash-preview';
  const fallbackModels = ['gemini-3-flash-preview', 'gemini-2.5-flash'].filter(
    (m) => m !== primaryModel
  );

  try {
    return await callGeminiModelOnce(prompt, primaryModel, settings.geminiApiKey);
  } catch (err) {
    const status = (err as { status?: number }).status;
    const isRetryable =
      status === 503 ||
      status === 429 ||
      status === 404 ||
      (err as Error).name === 'TimeoutError' ||
      /timeout|aborted/i.test((err as Error).message);

    if (!isRetryable || fallbackModels.length === 0) {
      throw err;
    }

    for (const fb of fallbackModels) {
      try {
        return await callGeminiModelOnce(prompt, fb, settings.geminiApiKey);
      } catch {
        // try next fallback
      }
    }
    throw err;
  }
}

async function callOpenAICompatibleJson(
  prompt: string,
  settings: AppSettings
): Promise<Record<string, unknown>> {
  const base = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = `${base}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.openaiApiKey) {
    headers.Authorization = `Bearer ${settings.openaiApiKey}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: settings.openaiModel || 'gpt-4o-mini',
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are a precise JSON-only product verification assistant.' },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`OpenAI-compatible API error ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? '';
  const parsed = extractJsonObject(text);
  if (!parsed) {
    throw new Error('OpenAI-compatible endpoint returned non-JSON output');
  }
  return parsed;
}

export function isLlmConfigured(settings: AppSettings): boolean {
  if (settings.llmProvider === 'gemini') {
    return Boolean(settings.geminiApiKey);
  }
  // Local OpenAI-compatible endpoints (e.g. Ollama) might not need an API key
  if (settings.openaiApiKey) return true;
  const base = settings.openaiBaseUrl.toLowerCase();
  return base.includes('localhost') || base.includes('127.0.0.1');
}

async function invokeLlmJson(prompt: string, settings: AppSettings): Promise<Record<string, unknown> | null> {
  if (!isLlmConfigured(settings)) return null;
  try {
    if (settings.llmProvider === 'gemini') {
      return await callGeminiJson(prompt, settings);
    }
    return await callOpenAICompatibleJson(prompt, settings);
  } catch (err) {
    console.warn('[llm] fallback to heuristic due to error:', (err as Error).message);
    return null;
  }
}

export function heuristicParseQuery(rawQuery: string): QuerySpec {
  const cleaned = rawQuery.trim();
  const lower = cleaned.toLowerCase();

  let preferredCondition: QuerySpec['preferredCondition'] = 'any';
  if (/\bbrand\s+new\b|\bnew\s+only\b|\bsealed\b/i.test(cleaned)) {
    preferredCondition = 'new';
  } else if (/\bused\b|\brefurbished\b|\bpre-owned\b/i.test(cleaned)) {
    preferredCondition = 'used';
  }

  const stopWords = new Set(['new', 'used', 'buy', 'cheap', 'cheapest', 'for', 'the', 'and', 'with', 'only']);
  const tokens = cleaned
    .split(/[\s,/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stopWords.has(t.toLowerCase()));

  const mustMatch = Array.from(
    new Set(
      tokens.map((t) => {
        const capMatch = t.match(/^(\d+)(gb|tb|mb)$/i);
        if (capMatch) return `${capMatch[1]}${capMatch[2].toUpperCase()}`;
        return t;
      })
    )
  ).slice(0, 6);

  const excludeTerms = [...DEFAULT_BAIT_EXCLUSIONS];

  // If user asked for a specific GB capacity (e.g., 32GB), exclude lower capacities (e.g., 16GB, 8GB)
  const gbMatch = lower.match(/\b(\d+)\s*gb\b/);
  if (gbMatch) {
    const wantedGb = Number.parseInt(gbMatch[1], 10);
    for (const tier of CAPACITY_TIERS_GB) {
      if (tier < wantedGb && tier >= Math.max(4, wantedGb / 4)) {
        excludeTerms.unshift(`${tier}GB`);
      }
    }
  }

  const tbMatch = lower.match(/\b(\d+)\s*tb\b/);
  if (tbMatch) {
    const wantedTb = Number.parseInt(tbMatch[1], 10);
    if (wantedTb >= 2) {
      excludeTerms.unshift('1TB', '512GB');
    } else if (wantedTb === 1) {
      excludeTerms.unshift('512GB', '256GB');
    }
  }

  return {
    rawQuery: cleaned,
    productName: cleaned,
    mustMatch: mustMatch.length > 0 ? mustMatch : [cleaned],
    excludeTerms: Array.from(new Set(excludeTerms)),
    notes: 'Verify exact variant specs, exclude accessories/parts/broken items, and prefer cheapest in-stock Buy It Now match.',
    preferredCondition,
  };
}

export async function parseQueryToSpec(rawQuery: string, settings: AppSettings): Promise<QuerySpec> {
  const fallback = heuristicParseQuery(rawQuery);
  const parsed = await invokeLlmJson(buildSpecParsingPrompt(rawQuery), settings);
  if (!parsed) return fallback;

  const mustMatch = Array.isArray(parsed.mustMatch)
    ? parsed.mustMatch.map((x) => String(x).trim()).filter(Boolean)
    : fallback.mustMatch;
  const excludeTerms = Array.isArray(parsed.excludeTerms)
    ? parsed.excludeTerms.map((x) => String(x).trim()).filter(Boolean)
    : fallback.excludeTerms;
  const condRaw = String(parsed.preferredCondition ?? 'any').toLowerCase();
  const preferredCondition: QuerySpec['preferredCondition'] =
    condRaw === 'new' || condRaw === 'used' ? condRaw : 'any';

  return {
    rawQuery: rawQuery.trim(),
    productName:
      typeof parsed.productName === 'string' && parsed.productName.trim()
        ? parsed.productName.trim()
        : fallback.productName,
    mustMatch: mustMatch.length > 0 ? mustMatch : fallback.mustMatch,
    excludeTerms: Array.from(new Set([...excludeTerms, 'for parts', 'not working', 'broken'])),
    notes: typeof parsed.notes === 'string' && parsed.notes.trim() ? parsed.notes.trim() : fallback.notes,
    preferredCondition,
  };
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '');
}

function textContainsTerm(haystack: string, term: string): boolean {
  const lower = haystack.toLowerCase();
  const termLower = term.toLowerCase().trim();
  if (!termLower) return false;
  if (lower.includes(termLower)) return true;
  // Also match spaced vs compact capacity tokens like "32 gb" vs "32gb"
  const compactTerm = normalizeToken(termLower);
  if (/^\d+(gb|tb|mb|w|v|mm|hz)$/.test(compactTerm)) {
    const compactHaystack = normalizeToken(lower);
    const re = new RegExp(`(?<!\\d)${compactTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'i');
    return re.test(compactHaystack);
  }
  return false;
}

const ACCESSORY_TITLE_PATTERNS = [
  /\bfan\s+shroud\b/i,
  /\bshroud\s+(?:for|only)\b/i,
  /\b3d\s*printed\b/i,
  /\bheatsink\s+only\b/i,
  /\bcooler\s+only\b/i,
  /\bbracket\s+only\b/i,
  /\bempty\s+box\b/i,
  /\bbox\s+only\b/i,
  /\bfor\s+parts\b/i,
  /\bnot\s+working\b/i,
  /\bdead\s+(?:card|gpu|board)\b/i,
  /\bno\s+gpu\b/i,
  /\bcooling\s+duct\b/i,
  /\bfan\s+shell\b/i,
  /\bradiator\s+for\b/i,
  /\bheatsink\s+for\b/i,
  /\bcooler\s+for\b/i,
  /\badapter\s+kit\s+for\b/i,
  /\bthermal\s+pad\s+for\b/i,
  /\breplacement\s+fan\s+for\b/i,
];

function isAccessoryOrPartsText(text: string): string | null {
  for (const rx of ACCESSORY_TITLE_PATTERNS) {
    const m = text.match(rx);
    if (m) return m[0];
  }
  return null;
}

export function heuristicVerifyPage(page: ExtractedPage, spec: QuerySpec): LLMVerificationDecision {
  const baseCond = page.condition;
  if (page.isAuction) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: active auction listing (Buy It Now required).',
      usedLlm: false,
    };
  }

  if (baseCond === 'for_parts') {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: listing condition is For Parts / Not Working.',
      usedLlm: false,
    };
  }

  if (spec.preferredCondition === 'new' && (baseCond === 'used' || baseCond === 'refurbished')) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: listing is ${baseCond}, but New condition was requested.`,
      usedLlm: false,
    };
  }

  const baitHit = isAccessoryOrPartsText(page.title);
  if (baitHit) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: appears to be an accessory or broken item ("${baitHit}").`,
      usedLlm: false,
    };
  }

  // Multi-variant evaluation
  if (page.variants.length > 0) {
    const scoredVariants: Array<{
      v: VariantOption;
      totalPrice: number;
      matchedAll: boolean;
      excludedBy: string | null;
    }> = [];

    for (const v of page.variants) {
      const variantText = `${v.label} ${Object.entries(v.attributes)
        .map(([k, val]) => `${k} ${val}`)
        .join(' ')}`;
      const combined = `${page.title} ${variantText}`;

      let excludedBy: string | null = null;
      const variantBait = isAccessoryOrPartsText(variantText);
      if (variantBait) {
        excludedBy = variantBait;
      } else {
        for (const ex of spec.excludeTerms) {
          // Check exclusion specifically against the variant text first (since title often lists both "16GB 32GB")
          if (textContainsTerm(variantText, ex)) {
            excludedBy = ex;
            break;
          }
        }
      }

      const missingMust = spec.mustMatch.filter((m) => !textContainsTerm(combined, m));
      // For capacity/tier tokens present in mustMatch, require the variant text itself to confirm it if title lists multiple tiers
      const matchedAll = missingMust.length === 0 && !excludedBy;
      const itemPrice = v.price ?? page.basePrice ?? Number.POSITIVE_INFINITY;
      const ship = v.shippingPrice ?? page.shippingPrice ?? 0;

      scoredVariants.push({
        v,
        totalPrice: itemPrice + ship,
        matchedAll,
        excludedBy,
      });
    }

    const matchingInStock = scoredVariants
      .filter((x) => x.matchedAll && x.v.inStock && x.v.price !== null)
      .sort((a, b) => a.totalPrice - b.totalPrice);

    if (matchingInStock.length > 0) {
      const best = matchingInStock[0];
      const cheaperRejected = scoredVariants
        .filter((x) => !x.matchedAll && x.v.price !== null && x.v.price < (best.v.price ?? Infinity))
        .sort((a, b) => (a.v.price ?? Infinity) - (b.v.price ?? Infinity))[0];

      const skipNote = cheaperRejected
        ? `; skipped cheaper non-matching option "${cheaperRejected.v.label}" ($${cheaperRejected.v.price?.toFixed(2)})`
        : '';

      return {
        matches: true,
        selectedVariantId: best.v.id,
        selectedVariantLabel: best.v.label,
        verifiedItemPrice: best.v.price,
        shippingPrice: best.v.shippingPrice ?? page.shippingPrice,
        condition: baseCond,
        reason: `Matched variant "${best.v.label}" ($${best.v.price?.toFixed(2)})${skipNote}.`,
        usedLlm: false,
      };
    }

    const matchingOutOfStock = scoredVariants.find((x) => x.matchedAll && !x.v.inStock);
    if (matchingOutOfStock) {
      return {
        matches: false,
        selectedVariantId: matchingOutOfStock.v.id,
        selectedVariantLabel: matchingOutOfStock.v.label,
        verifiedItemPrice: matchingOutOfStock.v.price,
        shippingPrice: matchingOutOfStock.v.shippingPrice ?? page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: matching variant "${matchingOutOfStock.v.label}" is out of stock.`,
        usedLlm: false,
      };
    }

    const sampleLabels = page.variants
      .slice(0, 3)
      .map((v) => v.label)
      .join(', ');
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: no variant matched all required specs (${spec.mustMatch.join(', ')}). Found options: ${sampleLabels}.`,
      usedLlm: false,
    };
  }

  // Single-variant page
  if (!page.inStock) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: item is out of stock.',
      usedLlm: false,
    };
  }

  const fullText = `${page.title} ${page.description}`;
  for (const ex of spec.excludeTerms) {
    if (textContainsTerm(page.title, ex)) {
      return {
        matches: false,
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: title contains excluded term "${ex}".`,
        usedLlm: false,
      };
    }
  }

  const missing = spec.mustMatch.filter((m) => !textContainsTerm(fullText, m));
  if (missing.length > 0) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Rejected: missing required spec(s): ${missing.join(', ')}.`,
      usedLlm: false,
    };
  }

  if (page.basePrice === null) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: null,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: 'Rejected: could not detect a valid Buy It Now price on page.',
      usedLlm: false,
    };
  }

  return {
    matches: true,
    selectedVariantId: null,
    selectedVariantLabel: 'Standard listing',
    verifiedItemPrice: page.basePrice,
    shippingPrice: page.shippingPrice,
    condition: baseCond,
    reason: `Verified listing matches required specs (${spec.mustMatch.join(', ')}).`,
    usedLlm: false,
  };
}

export async function verifyExtractedPageWithLlm(
  page: ExtractedPage,
  spec: QuerySpec,
  settings: AppSettings
): Promise<LLMVerificationDecision> {
  // Hard deterministic guardrails first (auctions / for_parts always rejected)
  if (page.isAuction) {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: page.condition,
      reason: 'Rejected: active auction listing (Buy It Now only).',
      usedLlm: false,
    };
  }
  if (page.condition === 'for_parts') {
    return {
      matches: false,
      selectedVariantId: null,
      selectedVariantLabel: null,
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: 'for_parts',
      reason: 'Rejected: listing condition is For Parts / Not Working.',
      usedLlm: false,
    };
  }

  const parsed = await invokeLlmJson(buildVariantVerificationPrompt(page, spec), settings);
  if (!parsed) {
    return heuristicVerifyPage(page, spec);
  }

  const matches = Boolean(parsed.matches);
  const selectedVariantId =
    typeof parsed.selectedVariantId === 'string' && parsed.selectedVariantId.trim()
      ? parsed.selectedVariantId.trim()
      : null;

  // Ground the LLM's variant choice back to our actual extracted variant prices/stock!
  let matchedVariant: VariantOption | undefined;
  if (selectedVariantId && page.variants.length > 0) {
    matchedVariant = page.variants.find((v) => v.id === selectedVariantId);
  }
  if (!matchedVariant && typeof parsed.selectedVariantLabel === 'string' && page.variants.length > 0) {
    const lbl = parsed.selectedVariantLabel.trim().toLowerCase();
    matchedVariant = page.variants.find((v) => v.label.toLowerCase() === lbl);
  }

  // Prevent LLM hallucinating an in-stock match for an out-of-stock variant
  if (matches && matchedVariant && !matchedVariant.inStock) {
    return {
      matches: false,
      selectedVariantId: matchedVariant.id,
      selectedVariantLabel: matchedVariant.label,
      verifiedItemPrice: matchedVariant.price,
      shippingPrice: matchedVariant.shippingPrice ?? page.shippingPrice,
      condition: page.condition,
      reason: `Rejected: matching variant "${matchedVariant.label}" is out of stock.`,
      usedLlm: true,
    };
  }

  const condRaw = String(parsed.condition ?? page.condition).toLowerCase();
  const condition: ListingCondition =
    condRaw === 'new' ||
    condRaw === 'used' ||
    condRaw === 'refurbished' ||
    condRaw === 'for_parts' ||
    condRaw === 'unknown'
      ? condRaw
      : page.condition;

  if (matches && condition === 'for_parts') {
    return {
      matches: false,
      selectedVariantId: matchedVariant?.id ?? selectedVariantId,
      selectedVariantLabel: matchedVariant?.label ?? null,
      verifiedItemPrice: matchedVariant?.price ?? page.basePrice,
      shippingPrice: matchedVariant?.shippingPrice ?? page.shippingPrice,
      condition: 'for_parts',
      reason: 'Rejected: identified as broken or for parts.',
      usedLlm: true,
    };
  }

  const verifiedItemPrice =
    matchedVariant?.price ??
    (typeof parsed.verifiedItemPrice === 'number' && Number.isFinite(parsed.verifiedItemPrice)
      ? parsed.verifiedItemPrice
      : page.basePrice);

  const shippingPrice =
    matchedVariant?.shippingPrice ??
    (typeof parsed.shippingPrice === 'number' && Number.isFinite(parsed.shippingPrice)
      ? parsed.shippingPrice
      : page.shippingPrice);

  const reason =
    typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim()
      : matches
        ? 'Verified matching product and variant.'
        : 'Rejected as non-matching or bait listing.';

  return {
    matches: matches && verifiedItemPrice !== null,
    selectedVariantId: matchedVariant?.id ?? selectedVariantId,
    selectedVariantLabel:
      matchedVariant?.label ??
      (typeof parsed.selectedVariantLabel === 'string' && parsed.selectedVariantLabel.trim()
        ? parsed.selectedVariantLabel.trim()
        : page.variants.length === 0
          ? 'Standard listing'
          : null),
    verifiedItemPrice,
    shippingPrice,
    condition,
    reason,
    usedLlm: true,
  };
}
