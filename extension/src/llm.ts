import type {
  ExtensionSettings,
  ExtractedProductPage,
  ListingCondition,
  QuerySpec,
} from './types.js';
import type { MatchDecision } from './matcher.js';

function extractJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const s = candidate.indexOf('{');
    const e = candidate.lastIndexOf('}');
    if (s >= 0 && e > s) {
      try {
        return JSON.parse(candidate.slice(s, e + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function buildTieBreakerPrompt(page: ExtractedProductPage, spec: QuerySpec): string {
  return `You are verifying an e-commerce product listing to protect a buyer from bait-and-switch variant prices and accessories.
Buyer wants: ${JSON.stringify(spec)}
Listing: ${JSON.stringify({
    store: page.store,
    title: page.title,
    description: page.description.slice(0, 600),
    basePrice: page.basePrice,
    shippingPrice: page.shippingPrice,
    condition: page.condition,
    variants: page.variants.slice(0, 30),
  })}

Return ONLY JSON:
{
  "matches": true | false,
  "selectedVariantId": string | null,
  "selectedVariantLabel": string | null,
  "verifiedItemPrice": number | null,
  "condition": "new" | "used" | "refurbished" | "for_parts" | "unknown",
  "reason": "one short sentence"
}
Reject accessories/shrouds/heatsinks/broken/for-parts/wrong-capacity tiers/out-of-stock variants. Pick the cheapest IN-STOCK matching variant.`;
}

/**
 * Optional LLM tie-breaker — ONLY called when user explicitly enables Ollama/Gemini/OpenAI
 * AND deterministic rules return 'ambiguous'. Default mode is 'none' ($0, 0 API calls).
 */
export async function maybeResolveAmbiguousWithLlm(
  page: ExtractedProductPage,
  spec: QuerySpec,
  baseDecision: MatchDecision,
  settings: ExtensionSettings
): Promise<{ decision: MatchDecision; usedLlm: boolean }> {
  if (settings.llmMode === 'none' || baseDecision.confidence !== 'ambiguous') {
    return { decision: baseDecision, usedLlm: false };
  }

  const prompt = buildTieBreakerPrompt(page, spec);

  try {
    let rawJson: Record<string, unknown> | null = null;

    if (settings.llmMode === 'gemini') {
      if (!settings.geminiApiKey) return { decision: baseDecision, usedLlm: false };
      const model = settings.geminiModel || 'gemini-3-flash-preview';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return { decision: baseDecision, usedLlm: false };
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawJson = extractJson(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
    } else {
      // Ollama or OpenAI-compatible
      const baseUrl = (
        settings.llmMode === 'ollama' ? settings.ollamaUrl : settings.openaiBaseUrl
      ).replace(/\/+$/, '');
      const model = settings.llmMode === 'ollama' ? settings.ollamaModel : settings.openaiModel;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (settings.llmMode === 'openai-compatible' && settings.openaiApiKey) {
        headers.Authorization = `Bearer ${settings.openaiApiKey}`;
      }
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Return strictly valid JSON.' },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return { decision: baseDecision, usedLlm: false };
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawJson = extractJson(data.choices?.[0]?.message?.content ?? '');
    }

    if (!rawJson) return { decision: baseDecision, usedLlm: false };

    const selectedId =
      typeof rawJson.selectedVariantId === 'string' ? rawJson.selectedVariantId : null;
    const matchedVariant = selectedId
      ? page.variants.find((v) => v.id === selectedId)
      : undefined;

    if (Boolean(rawJson.matches) && matchedVariant && !matchedVariant.inStock) {
      return { decision: baseDecision, usedLlm: true };
    }

    const condRaw = String(rawJson.condition ?? page.condition).toLowerCase();
    const condition: ListingCondition =
      condRaw === 'new' ||
      condRaw === 'used' ||
      condRaw === 'refurbished' ||
      condRaw === 'for_parts' ||
      condRaw === 'unknown'
        ? condRaw
        : page.condition;

    const itemPrice =
      matchedVariant?.price ??
      (typeof rawJson.verifiedItemPrice === 'number' ? rawJson.verifiedItemPrice : page.basePrice);

    return {
      usedLlm: true,
      decision: {
        matches: Boolean(rawJson.matches) && itemPrice !== null && condition !== 'for_parts',
        confidence: 'high',
        selectedVariantId: matchedVariant?.id ?? selectedId,
        selectedVariantLabel:
          matchedVariant?.label ??
          (typeof rawJson.selectedVariantLabel === 'string'
            ? rawJson.selectedVariantLabel
            : baseDecision.selectedVariantLabel),
        verifiedItemPrice: itemPrice,
        shippingPrice: matchedVariant?.shippingPrice ?? page.shippingPrice,
        condition,
        reason:
          typeof rawJson.reason === 'string' && rawJson.reason.trim()
            ? rawJson.reason.trim()
            : baseDecision.reason,
      },
    };
  } catch {
    return { decision: baseDecision, usedLlm: false };
  }
}
