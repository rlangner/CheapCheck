import type { ExtractedPage, QuerySpec } from '../../shared/types.js';

export function buildSpecParsingPrompt(rawQuery: string): string {
  return `You are a shopping product-specification parser helping a buyer avoid bait-and-switch product listings.
Given the user's product search query, extract structured requirements so we can reject inferior variants (like wrong memory/storage/size tiers), accessories (fan shrouds, cables, brackets, cases, boxes), and broken/for-parts items.

User query: ${JSON.stringify(rawQuery)}

Return ONLY valid JSON matching this exact schema:
{
  "productName": "clean canonical product name",
  "mustMatch": ["key spec token 1", "key spec token 2"],
  "excludeTerms": ["inferior tier or common bait accessory 1", "..."],
  "notes": "one short sentence of verification guidance",
  "preferredCondition": "any" | "new" | "used"
}

Rules:
- Put critical identifying model/capacity/tier specs in mustMatch (e.g. for "MI50 32gb" -> ["MI50", "32GB"]).
- Put common lower-tier bait variants and accessories in excludeTerms (e.g. for "MI50 32gb" -> ["16GB", "fan shroud", "heatsink only", "bracket", "cooler only", "box only", "for parts", "not working", "broken"]).
- Only set preferredCondition to "new" or "used" if the query explicitly asks for it; otherwise "any".
- Keep mustMatch concise (2 to 5 items) and excludeTerms concise (4 to 10 items).`;
}

export function buildVariantVerificationPrompt(page: ExtractedPage, spec: QuerySpec): string {
  const variantList = page.variants.slice(0, 60).map((v) => ({
    id: v.id,
    label: v.label,
    attributes: v.attributes,
    price: v.price,
    currency: v.currency,
    shippingPrice: v.shippingPrice,
    inStock: v.inStock,
  }));

  const payload = {
    buyerSpec: {
      rawQuery: spec.rawQuery,
      productName: spec.productName,
      mustMatch: spec.mustMatch,
      excludeTerms: spec.excludeTerms,
      notes: spec.notes,
      preferredCondition: spec.preferredCondition,
    },
    listing: {
      store: page.store,
      url: page.finalUrl || page.url,
      title: page.title,
      description: page.description.slice(0, 1200),
      basePrice: page.basePrice,
      currency: page.currency,
      shippingPrice: page.shippingPrice,
      shippingNote: page.shippingNote,
      condition: page.condition,
      isAuction: page.isAuction,
      inStock: page.inStock,
      variants: variantList,
    },
  };

  return `You are a strict, skeptical e-commerce listing verifier protecting a buyer from bait-and-switch pricing.
Evaluate whether this product listing ACTUALLY sells the exact product the buyer wants, and if there are multiple variants/SKUs, pick the CHEAPEST IN-STOCK variant that truly satisfies ALL buyer requirements.

Input data:
${JSON.stringify(payload, null, 2)}

Return ONLY valid JSON matching this exact schema:
{
  "matches": true | false,
  "selectedVariantId": "exact id from variants array, or null if single-variant / rejected",
  "selectedVariantLabel": "human-readable selected option label, or null",
  "verifiedItemPrice": number | null,
  "shippingPrice": number | null,
  "condition": "new" | "used" | "refurbished" | "for_parts" | "unknown",
  "reason": "1 concise sentence explaining why it matched (including skipped cheaper bait variants if any) or why it was rejected"
}

Strict rules:
1. REJECT (matches=false) if the listing is an accessory, part, shroud, heatsink, bracket, adapter, cable, manual, or empty box instead of the actual main product.
2. REJECT if the product is broken, dead, defective, or "for parts / not working".
3. REJECT if it is an active auction (isAuction=true) rather than Buy It Now.
4. REJECT if the requested variant is out of stock (inStock=false).
5. If variants[] is non-empty:
   - Inspect EVERY variant carefully.
   - Only consider variants that match ALL mustMatch specs and do NOT match excludeTerms or inferior tiers.
   - Among valid IN-STOCK variants, pick the one with the lowest total price (price + shipping).
   - If NO in-stock variant matches (e.g. only 16GB is in stock when buyer wants 32GB, or 32GB is out of stock), REJECT with a clear reason.
   - Note in "reason" if a cheaper bait variant was skipped (e.g. "Matched 32GB variant ($719.49); skipped cheaper 16GB variant ($251.29)").
6. If variants[] is empty:
   - Verify that the title + description clearly satisfy all mustMatch requirements and do not violate excludeTerms.
   - If the listing title mentions multiple specs ambiguously (like "16GB/32GB") without variant pricing proving the price is for the requested tier, REJECT and explain that variant pricing could not be confirmed for the requested tier.
7. If preferredCondition is "new", reject "used" or "refurbished". If "used", allow "used" or "refurbished".`;
}
