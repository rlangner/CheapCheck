import type { ExtractedPage } from '../../shared/types.js';
import { extractAliExpressPage, parseAliExpressHtml } from './aliexpress.js';
import { extractEbayPage, parseEbayHtml } from './ebay.js';
import { extractGenericPage, parseGenericHtml } from './generic.js';

export function detectMarketplace(url: string): 'aliexpress' | 'ebay' | 'generic' {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('aliexpress.')) return 'aliexpress';
    if (host === 'ebay.com' || host.endsWith('.ebay.com') || host.includes('.ebay.')) return 'ebay';
    return 'generic';
  } catch {
    return 'generic';
  }
}

export async function extractProductPage(url: string): Promise<ExtractedPage> {
  const marketplace = detectMarketplace(url);
  if (marketplace === 'aliexpress') {
    return extractAliExpressPage(url);
  }
  if (marketplace === 'ebay') {
    return extractEbayPage(url);
  }
  return extractGenericPage(url);
}

export function parseCapturedHtml(
  html: string,
  url: string,
  runParams?: unknown
): ExtractedPage {
  const marketplace = detectMarketplace(url);
  if (marketplace === 'aliexpress') {
    const ali = parseAliExpressHtml(html, url, runParams);
    if (ali) {
      return { ...ali, extractor: 'visible-browser' };
    }
  }
  if (marketplace === 'ebay') {
    const eb = parseEbayHtml(html, url);
    return { ...eb, extractor: 'visible-browser' };
  }
  const gen = parseGenericHtml(html, url);
  return { ...gen, extractor: 'visible-browser' };
}
