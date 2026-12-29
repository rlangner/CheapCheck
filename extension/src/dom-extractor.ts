import type { ExtractedProductPage, ListingCondition, VariantOption } from './types.js';

/**
 * Self-contained function executed inside the live product tab (world: 'MAIN') via
 * chrome.scripting.executeScript. Must NOT reference outer module imports.
 */
export async function extractCurrentPageInBrowser(): Promise<ExtractedProductPage> {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const parsePrice = (input: unknown): number | null => {
    if (typeof input === 'number') {
      return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
    }
    if (typeof input !== 'string') return null;
    const cleaned = input.replace(/\s+/g, ' ').trim();
    if (!cleaned) return null;
    if (/^free(\s+(?:shipping|delivery))?$/i.test(cleaned)) return 0;
    const m = cleaned.match(
      /(?:US\s*\$|\$|USD\s*|€|£)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
    );
    if (!m) return null;
    const val = Number.parseFloat(m[1].replace(/,/g, ''));
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
  };

  const detectCondition = (text: string): ListingCondition => {
    const lower = text.toLowerCase();
    if (/\bfor\s+parts\b|\bnot\s+working\b|\bbroken\b|\bdefective\b|\bas[\s-]is\b/.test(lower)) {
      return 'for_parts';
    }
    if (/\brefurbished\b|\brecertified\b|\brenewed\b/.test(lower)) return 'refurbished';
    if (/\bused\b|\bpre-owned\b|\bpreowned\b|\bopen\s+box\b|\bpulled\b/.test(lower)) return 'used';
    if (/\bbrand\s+new\b|\bnewcondition\b|\bnew\s+in\s+box\b|\bfactory\s+sealed\b/.test(lower)) {
      return 'new';
    }
    return 'unknown';
  };

  const url = window.location.href;
  const host = window.location.hostname.toLowerCase().replace(/^www\./, '');
  const now = new Date().toISOString();

  const storeName = (() => {
    if (host.includes('aliexpress.')) return 'AliExpress';
    if (host.includes('ebay.')) return 'eBay';
    if (host.includes('facebook.')) return 'Facebook Marketplace';
    if (host.includes('mercari.')) return 'Mercari';
    if (host.includes('amazon.')) return 'Amazon';
    if (host.includes('newegg.')) return 'Newegg';
    if (host.includes('walmart.')) return 'Walmart';
    if (host.includes('bestbuy.')) return 'Best Buy';
    const parts = host.split('.');
    const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return base.charAt(0).toUpperCase() + base.slice(1);
  })();

  // 1. Respect CAPTCHAs / bot walls / login gates immediately (never attempt to bypass)
  const lowerUrl = url.toLowerCase();
  const bodyText = (document.body?.innerText || '').slice(0, 12000);
  const lowerBody = bodyText.toLowerCase();
  const pageTitle = document.title || '';

  const isVisibleChallengeEl = (el: Element | null): boolean => {
    if (!el || !(el instanceof HTMLElement)) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number.parseFloat(style.opacity || '1') <= 0.05
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 60 && rect.height >= 40;
  };

  const hasLiveProductContent = Boolean(
    (document.querySelector('h1.x-item-title__mainTitle, h1#itemTitle') &&
      document.querySelector('[data-testid="x-bin-price"], .x-price-primary, #prcIsum')) ||
      document.querySelector('[class*="priceWrap--"], [class*="skus--"]') ||
      document.querySelector('#productTitle')
  );

  const blockReason = (() => {
    if (
      lowerUrl.includes('/punish') ||
      lowerUrl.includes('login.aliexpress') ||
      lowerUrl.includes('passport.aliexpress') ||
      lowerUrl.includes('splashui/challenge') ||
      lowerUrl.includes('validatecaptcha') ||
      lowerUrl.includes('/captcha')
    ) {
      return 'Site redirected to a CAPTCHA or login verification page.';
    }
    if (/just a moment/i.test(pageTitle) && /verify you are human|cloudflare/i.test(lowerBody)) {
      return 'Cloudflare verification check shown.';
    }
    if (/pardon our interruption/i.test(lowerBody) && !hasLiveProductContent) {
      return 'eBay bot verification check shown.';
    }
    const visibleBaxia = Array.from(
      document.querySelectorAll('.baxia-dialog, #nc_1_n1z, iframe[src*="punish"]')
    ).some((el) => isVisibleChallengeEl(el));
    if (visibleBaxia) {
      return 'Anti-bot verification check shown.';
    }
    if (!hasLiveProductContent) {
      const visibleCaptchaFrame = Array.from(
        document.querySelectorAll('iframe[src*="captcha"]')
      ).some((el) => isVisibleChallengeEl(el));
      if (
        visibleCaptchaFrame ||
        /slide to verify|unusual traffic from your network|verify you are human|complete the captcha|security verification/i.test(
          `${pageTitle} ${lowerBody}`
        )
      ) {
        return 'Anti-bot verification check shown.';
      }
      if (/enter the characters you see below|type the characters you see/i.test(lowerBody)) {
        return 'CAPTCHA image verification shown.';
      }
    }
    return null;
  })();

  if (blockReason) {
    return {
      url,
      finalUrl: url,
      store: storeName,
      extractor: host.includes('aliexpress.')
        ? 'aliexpress'
        : host.includes('ebay.')
          ? 'ebay'
          : host.includes('facebook.')
            ? 'facebook'
            : host.includes('mercari.')
              ? 'mercari'
              : 'generic',
      status: 'blocked',
      blockReason,
      title: pageTitle,
      description: '',
      basePrice: null,
      currency: 'USD',
      shippingPrice: null,
      condition: 'unknown',
      isAuction: false,
      inStock: false,
      variants: [],
      extractedAt: now,
    };
  }

  // 2. AliExpress Extractor (live window.runParams + interactive SKU button fallback)
  if (host.includes('aliexpress.')) {
    // Wait up to ~5s for AliExpress mobile React app (ai-pdp-m) to hydrate price & SKU tiles
    for (let attempt = 0; attempt < 14; attempt++) {
      const hasMobileSkus = Boolean(document.querySelector('[class*="skus--"] > *'));
      const hasDesktopSkus = Boolean(
        document.querySelector('[class*="sku-item--text"], [class*="sku-item--image"], [data-sku-col]')
      );
      const hasPriceText = Boolean(
        parsePrice(
          document.querySelector(
            '[class*="priceWrap--"], [class*="price--currentPriceText"], [class*="product-price-value"], [data-pl="product-price"]'
          )?.textContent || ''
        )
      );
      const hasWinData = Boolean(
        (window as unknown as Record<string, unknown>).runParams ||
          ((window as unknown as Record<string, unknown>)._d_c_ as Record<string, unknown> | undefined)
            ?.DCData
      );
      if (hasWinData || (hasPriceText && (hasMobileSkus || hasDesktopSkus)) || (attempt >= 8 && hasPriceText)) {
        break;
      }
      await sleep(350);
    }

    const metaTitle =
      document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      document.querySelector('h1')?.textContent?.trim() ||
      (document.title || pageTitle).replace(/\s*-\s*AliExpress.*$/i, '').trim();

    const win = window as unknown as Record<string, unknown>;
    const unsafeWin = (
      typeof (globalThis as unknown as { unsafeWindow?: Record<string, unknown> }).unsafeWindow !==
      'undefined'
        ? (globalThis as unknown as { unsafeWindow?: Record<string, unknown> }).unsafeWindow
        : null
    );

    // Also parse inline <script> window.runParams when running in isolated Safari Userscripts content scope
    const parseRunParamsFromScripts = (): Record<string, unknown> | null => {
      const scripts = Array.from(document.querySelectorAll('script'));
      for (const sc of scripts) {
        const src = sc.textContent || '';
        const m = /window\.runParams\s*=\s*\{/.exec(src);
        if (!m) continue;
        const startIdx = src.indexOf('{', m.index + m[0].length - 1);
        if (startIdx < 0) continue;
        let depth = 0;
        let inStr = false;
        let escChar = false;
        for (let i = startIdx; i < Math.min(src.length, startIdx + 700000); i++) {
          const ch = src[i];
          if (inStr) {
            if (escChar) escChar = false;
            else if (ch === '\\') escChar = true;
            else if (ch === '"') inStr = false;
            continue;
          }
          if (ch === '"') inStr = true;
          else if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              try {
                return JSON.parse(src.slice(startIdx, i + 1)) as Record<string, unknown>;
              } catch {
                break;
              }
            }
          }
        }
      }
      return null;
    };

    const extractBalancedArrFromScripts = (keyName: string): unknown[] | null => {
      const scripts = Array.from(document.querySelectorAll('script'));
      const re = new RegExp(`"${keyName}"\\s*:\\s*\\[`);
      for (const sc of scripts) {
        const src = sc.textContent || '';
        const m = re.exec(src);
        if (!m) continue;
        const startIdx = src.indexOf('[', m.index + m[0].length - 1);
        if (startIdx < 0) continue;
        let depth = 0;
        let inStr = false;
        let escChar = false;
        for (let i = startIdx; i < Math.min(src.length, startIdx + 600000); i++) {
          const ch = src[i];
          if (inStr) {
            if (escChar) escChar = false;
            else if (ch === '\\') escChar = true;
            else if (ch === '"') inStr = false;
            continue;
          }
          if (ch === '"') inStr = true;
          else if (ch === '[') depth++;
          else if (ch === ']') {
            depth--;
            if (depth === 0) {
              try {
                const parsed = JSON.parse(src.slice(startIdx, i + 1));
                if (Array.isArray(parsed)) return parsed;
              } catch {
                break;
              }
            }
          }
        }
      }
      return null;
    };

    const dcData = (win._d_c_ as Record<string, unknown> | undefined)?.DCData ?? null;
    const rawRunParams = (win.runParams ??
      dcData ??
      win.__INIT_DATA__ ??
      unsafeWin?.runParams ??
      parseRunParamsFromScripts() ??
      null) as Record<string, unknown> | null;
    const data =
      rawRunParams && typeof rawRunParams.data === 'object' && rawRunParams.data
        ? (rawRunParams.data as Record<string, unknown>)
        : rawRunParams;

    const directProps = extractBalancedArrFromScripts('productSKUPropertyList');
    const directPrices = extractBalancedArrFromScripts('skuPriceList');

    if (data || directPrices) {
      const productInfo = ((data?.productInfoComponent ?? data?.titleModule ?? {}) as Record<string, unknown>);
      const skuComp = ((data?.skuComponent ?? data?.skuModule ?? {}) as Record<string, unknown>);
      const priceComp = ((data?.priceComponent ?? data?.priceModule ?? {}) as Record<string, unknown>);
      const shipComp = ((data?.shippingComponent ?? data?.shippingModule ?? {}) as Record<string, unknown>);

      const title =
        (typeof productInfo.subject === 'string' && productInfo.subject.trim()) ||
        (typeof data?.subject === 'string' && data.subject.trim()) ||
        metaTitle;

      const propList = ((skuComp.productSKUPropertyList as unknown[] | undefined) ??
        directProps ??
        []) as Array<{
        skuPropertyId?: number | string;
        skuPropertyName?: string;
        skuPropertyValues?: Array<{
          propertyValueId?: number | string;
          propertyValueIdLong?: number | string;
          propertyValueDisplayName?: string;
          propertyValueName?: string;
          skuPropertyTips?: string;
        }>;
      }>;
      const priceList = ((priceComp.skuPriceList as unknown[] | undefined) ??
        (skuComp.skuPriceList as unknown[] | undefined) ??
        directPrices ??
        []) as Array<{
        skuId?: number | string;
        skuIdStr?: string;
        skuAttr?: string;
        skuPropIds?: string;
        salable?: boolean;
        skuVal?: {
          availQuantity?: number;
          inventory?: number;
          skuAmount?: { value?: number; formatedAmount?: string; currency?: string };
          skuActivityAmount?: { value?: number; formatedAmount?: string; currency?: string };
          actSkuCalPrice?: string;
          skuCalPrice?: string;
        };
      }>;

      const propMap = new Map<string, { propName: string; valueName: string }>();
      for (const prop of propList) {
        const propName = prop.skuPropertyName?.trim() || 'Option';
        for (const val of prop.skuPropertyValues ?? []) {
          const valueName =
            val.propertyValueDisplayName?.trim() ||
            val.propertyValueName?.trim() ||
            val.skuPropertyTips?.trim() ||
            '';
          if (!valueName) continue;
          if (val.propertyValueId !== undefined) {
            propMap.set(String(val.propertyValueId), { propName, valueName });
          }
          if (val.propertyValueIdLong !== undefined) {
            propMap.set(String(val.propertyValueIdLong), { propName, valueName });
          }
          if (prop.skuPropertyId !== undefined && val.propertyValueId !== undefined) {
            propMap.set(`${prop.skuPropertyId}:${val.propertyValueId}`, { propName, valueName });
          }
        }
      }

      let shippingPrice: number | null = null;
      let shippingNote: string | undefined;
      const shipJson = JSON.stringify(shipComp);
      if (/free\s+shipping/i.test(shipJson)) {
        shippingPrice = 0;
        shippingNote = 'Free shipping';
      } else {
        const feeMatch = shipJson.match(/"(?:freightAmount|shippingFee|amount)"\s*:\s*\{[^}]*"value"\s*:\s*([0-9.]+)/i);
        if (feeMatch) shippingPrice = parsePrice(feeMatch[1]);
      }

      const variants: VariantOption[] = [];
      for (let i = 0; i < priceList.length; i++) {
        const entry = priceList[i];
        const skuVal = entry.skuVal;
        if (!skuVal) continue;
        const price =
          parsePrice(skuVal.skuActivityAmount?.value) ??
          parsePrice(skuVal.actSkuCalPrice) ??
          parsePrice(skuVal.skuActivityAmount?.formatedAmount) ??
          parsePrice(skuVal.skuAmount?.value) ??
          parsePrice(skuVal.skuCalPrice) ??
          parsePrice(skuVal.skuAmount?.formatedAmount);
        const currency = skuVal.skuActivityAmount?.currency || skuVal.skuAmount?.currency || 'USD';
        const qty = skuVal.availQuantity ?? skuVal.inventory;
        const inStock = entry.salable !== false && (typeof qty === 'number' ? qty > 0 : true);

        const attrs: Record<string, string> = {};
        const labelParts: string[] = [];
        if (entry.skuAttr) {
          for (const seg of entry.skuAttr.split(';')) {
            const [pair, hashLabel] = seg.split('#');
            const mapped = propMap.get(pair) ?? propMap.get(pair.split(':')[1] || '');
            const cleanHash = hashLabel?.trim();
            if (mapped) {
              attrs[mapped.propName] = cleanHash || mapped.valueName;
              labelParts.push(`${mapped.propName}: ${cleanHash || mapped.valueName}`);
            } else if (cleanHash) {
              labelParts.push(cleanHash);
            }
          }
        } else if (entry.skuPropIds) {
          for (const idPart of entry.skuPropIds.split(',')) {
            const mapped = propMap.get(idPart.trim());
            if (mapped) {
              attrs[mapped.propName] = mapped.valueName;
              labelParts.push(`${mapped.propName}: ${mapped.valueName}`);
            }
          }
        }

        variants.push({
          id: String(entry.skuIdStr || entry.skuId || `ali-${i}`),
          label: labelParts.length > 0 ? labelParts.join(' | ') : `SKU ${i + 1}`,
          attributes: attrs,
          price,
          currency,
          shippingPrice,
          inStock,
        });
      }

      if (variants.length > 0) {
        const inStockPrices = variants
          .filter((v) => v.inStock && v.price !== null)
          .map((v) => v.price as number);
        return {
          url,
          finalUrl: url,
          store: 'AliExpress',
          extractor: 'aliexpress',
          status: 'ok',
          title,
          description: title,
          basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : null,
          currency: variants[0]?.currency || 'USD',
          shippingPrice,
          shippingNote,
          condition: detectCondition(title),
          isAuction: false,
          inStock: variants.some((v) => v.inStock),
          variants,
          extractedAt: now,
        };
      }
    }

    // Interactive SKU option clicker fallback on modern AliExpress React DOM (both desktop & mobile ai-pdp-m)
    const readAliPrice = (): number | null => {
      const sel =
        '[class*="priceWrap--"], [class*="price--currentPriceText"], [class*="product-price-value"], [data-pl="product-price"], [class*="price-default--current"]';
      const el = document.querySelector(sel);
      return parsePrice(el?.textContent || '');
    };

    const readAliShipping = (): { price: number | null; note?: string } => {
      const txt =
        document.querySelector('[class*="dynamic-shipping"], [class*="shipping--"]')?.textContent ||
        (document.body?.innerText || '').slice(0, 2500);
      if (/free\s+shipping/i.test(txt)) return { price: 0, note: 'Free shipping' };
      const m = txt.match(/\+\s*\$\s?\d+(?:\.\d{1,2})?\s*shipping/i) || txt.match(/\$\s?\d+(?:\.\d{1,2})?/);
      return { price: m ? parsePrice(m[0]) : null, note: txt.trim().slice(0, 60) || undefined };
    };

    const readSelectedSkuHeader = (): string => {
      const headers = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[class*="skuValue--"], [class*="sku-item--title"], [class*="sku-header"], [class*="sku-property-text"]'
        )
      )
        .map((el) => (el.textContent || '').replace(/^[:\s]+/, '').replace(/\s+/g, ' ').trim())
        .filter((t) => t.length > 0 && t.length < 120 && !/^ships?\s+from/i.test(t));
      return headers.join(' | ');
    };

    // Mobile AliExpress (ai-pdp-m) renders SKU tiles as direct children of [class*="skus--"]
    const mobileSkuEls = Array.from(
      document.querySelectorAll<HTMLElement>('[class*="skus--"] > *')
    ).filter((el) => {
      const txt = (el.textContent || '').trim();
      return txt.length > 0 || Boolean(el.querySelector('img'));
    });

    const desktopSkuEls = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[class*="sku-item--text"], [class*="sku-item--image"], [data-sku-col]'
      )
    ).filter((el) => {
      const groupText =
        el
          .closest('[class*="sku-item--property"]')
          ?.querySelector('[class*="sku-item--title"]')?.textContent || '';
      return !/^ships?\s+from|^plug\s+type/i.test(groupText.trim());
    });

    const skuEls = (mobileSkuEls.length > 0 ? mobileSkuEls : desktopSkuEls).slice(0, 18);

    const shipInfo = readAliShipping();
    const domVariants: VariantOption[] = [];

    for (let i = 0; i < skuEls.length; i++) {
      const el = skuEls[i];
      const cls = String(el.className || '');
      const disabled = /disabled|soldout/i.test(cls) || el.getAttribute('aria-disabled') === 'true';

      if (!disabled) {
        el.click();
        await sleep(300);
      }

      const rawLabel =
        el.getAttribute('title')?.trim() ||
        el.querySelector('img')?.getAttribute('alt')?.trim() ||
        (el.textContent || '').replace(/\s+/g, ' ').trim() ||
        '';
      const headerLabel = !disabled ? readSelectedSkuHeader() : '';
      const label = rawLabel.length >= 2 ? rawLabel : headerLabel || `Option ${i + 1}`;

      const price = readAliPrice();
      domVariants.push({
        id: `ali-dom-${i}`,
        label,
        attributes: {},
        price,
        currency: 'USD',
        shippingPrice: shipInfo.price,
        inStock: !disabled,
      });
    }

    const basePrice =
      domVariants.find((v) => v.inStock && v.price !== null)?.price ?? readAliPrice();

    return {
      url,
      finalUrl: url,
      store: 'AliExpress',
      extractor: 'aliexpress',
      status: basePrice !== null || domVariants.length > 0 ? 'ok' : 'error',
      blockReason:
        basePrice === null && domVariants.length === 0
          ? 'Could not detect AliExpress price or SKU options on page.'
          : undefined,
      title: metaTitle,
      description: metaTitle,
      basePrice,
      currency: 'USD',
      shippingPrice: shipInfo.price,
      shippingNote: shipInfo.note,
      condition: detectCondition(metaTitle),
      isAuction: false,
      inStock: domVariants.length > 0 ? domVariants.some((v) => v.inStock) : true,
      variants: domVariants,
      extractedAt: now,
    };
  }

  // 3. eBay Extractor
  if (host === 'ebay.com' || host.endsWith('.ebay.com') || host.includes('.ebay.')) {
    const title =
      document.querySelector('h1.x-item-title__mainTitle span')?.textContent?.trim() ||
      document.querySelector('h1.x-item-title__mainTitle')?.textContent?.trim() ||
      document.querySelector('h1#itemTitle')?.textContent?.replace(/^Details about\s+/i, '').trim() ||
      pageTitle.replace(/\s*\|\s*eBay$/i, '').trim();

    const condText =
      document.querySelector('.x-item-condition-text .ux-textspans')?.textContent?.trim() ||
      document.querySelector('[data-testid="x-item-condition-text"]')?.textContent?.trim() ||
      '';
    const condition = detectCondition(condText || title);

    const hasBid =
      Boolean(document.querySelector('[data-testid="x-bid-action"], #bidBtn_btn')) ||
      /\bPlace\s+bid\b/i.test(document.querySelector('.x-bid-action')?.textContent || '');
    const hasBin =
      Boolean(document.querySelector('[data-testid="x-bin-action"], #binBtn_btn')) ||
      /\bBuy\s+It\s+Now\b/i.test(document.querySelector('.x-bin-action')?.textContent || '');
    const isAuction = hasBid && !hasBin;

    const readEbayPrice = (): number | null => {
      const txt =
        document.querySelector('[data-testid="x-bin-price"] .ux-textspans')?.textContent?.trim() ||
        document.querySelector('[data-testid="x-bid-price"] .ux-textspans')?.textContent?.trim() ||
        document.querySelector('.x-bid-price .ux-textspans')?.textContent?.trim() ||
        document.querySelector('.x-price-primary .ux-textspans')?.textContent?.trim() ||
        document.querySelector('#prcIsum, #prcIsum_bidPrice')?.textContent?.trim() ||
        '';
      return parsePrice(txt);
    };

    const shipText =
      document
        .querySelector('.ux-labels-values--shipping .ux-labels-values__values')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() ||
      document.querySelector('[data-testid="x-shipping-cost"]')?.textContent?.trim() ||
      '';

    let shippingPrice: number | null = null;
    let shippingNote: string | undefined;
    if (/\bfree\b/i.test(shipText)) {
      shippingPrice = 0;
      shippingNote = 'Free shipping';
    } else if (shipText) {
      shippingPrice = parsePrice(shipText);
      shippingNote = shipText.slice(0, 70);
    }

    const endedOrOut = /\bthis listing has ended\b|\bout of stock\b|\bitem was sold\b/i.test(lowerBody);

    // 3a. Parse eBay MSKU JSON directly from inline <script> blocks (handles 1, 2, 3+ chained dropdowns instantaneously)
    const variants: VariantOption[] = [];

    const extractBalanced = (
      source: string,
      markerRegex: RegExp,
      openChar: '{' | '[',
      closeChar: '}' | ']'
    ): unknown | null => {
      const m = markerRegex.exec(source);
      if (!m) return null;
      const startIdx = source.indexOf(openChar, m.index + m[0].length - 1);
      if (startIdx < 0) return null;
      let depth = 0;
      let inStr = false;
      let esc = false;
      let endIdx = -1;
      for (let i = startIdx; i < Math.min(source.length, startIdx + 800000); i++) {
        const ch = source[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === openChar) depth++;
        else if (ch === closeChar) {
          depth--;
          if (depth === 0) {
            endIdx = i;
            break;
          }
        }
      }
      if (endIdx < 0) return null;
      try {
        return JSON.parse(source.slice(startIdx, endIdx + 1));
      } catch {
        return null;
      }
    };

    const extractEbayPriceNode = (node: unknown): number | null => {
      if (node === null || node === undefined) return null;
      if (typeof node === 'number' || typeof node === 'string') return parsePrice(node);
      if (typeof node !== 'object') return null;
      const rec = node as Record<string, unknown>;
      if (rec.value !== undefined) {
        const p = extractEbayPriceNode(rec.value);
        if (p !== null) return p;
      }
      if (Array.isArray(rec.textSpans)) {
        const joined = rec.textSpans
          .map((s) => (s && typeof s === 'object' ? String((s as Record<string, unknown>).text ?? '') : ''))
          .join(' ')
          .trim();
        const p = parsePrice(joined);
        if (p !== null) return p;
      }
      for (const k of ['displayPrice', 'convertedFromValue', 'amount', 'price', 'rawValue']) {
        if (rec[k] !== undefined) {
          const p = extractEbayPriceNode(rec[k]);
          if (p !== null) return p;
        }
      }
      return null;
    };

    const scriptTexts = Array.from(document.querySelectorAll('script'))
      .map((s) => s.textContent || '')
      .filter((t) => t.length > 30);

    let hasMskuScriptMarker = false;
    for (const st of scriptTexts) {
      if (
        !st.includes('variationsMap') &&
        !st.includes('itemVariationsMap') &&
        !st.includes('variationCombinations')
      ) {
        continue;
      }
      hasMskuScriptMarker = true;

      const mskuObj = extractBalanced(
        st,
        /"(?:MSKU|msku|itmVarModel|itmVarModelV2)"\s*:\s*\{/,
        '{',
        '}'
      ) as Record<string, unknown> | null;

      const variationsMap =
        (mskuObj?.variationsMap as Record<string, Record<string, unknown>> | undefined) ??
        (mskuObj?.itemVariationsMap as Record<string, Record<string, unknown>> | undefined) ??
        (extractBalanced(st, /"(?:variationsMap|itemVariationsMap)"\s*:\s*\{/, '{', '}') as
          | Record<string, Record<string, unknown>>
          | null);

      if (!variationsMap || Object.keys(variationsMap).length === 0) continue;

      const menuItemMap =
        (mskuObj?.menuItemMap as Record<string, Record<string, unknown>> | undefined) ??
        (extractBalanced(st, /"menuItemMap"\s*:\s*\{/, '{', '}') as
          | Record<string, Record<string, unknown>>
          | null) ??
        {};

      const variationCombinations =
        (mskuObj?.variationCombinations as Record<string, string | number> | undefined) ??
        (extractBalanced(st, /"variationCombinations"\s*:\s*\{/, '{', '}') as
          | Record<string, string | number>
          | null) ??
        {};

      const selectMenus =
        (Array.isArray(mskuObj?.selectMenus) ? mskuObj.selectMenus : null) ??
        (Array.isArray(mskuObj?.menuModels) ? mskuObj.menuModels : null) ??
        (extractBalanced(st, /"(?:selectMenus|menuModels)"\s*:\s*\[/, '[', ']') as
          | unknown[]
          | null) ??
        [];

      const menuNameByIdx: string[] = [];
      const menuNameByMenuId = new Map<string, string>();
      const menuNameByItemId = new Map<string, string>();
      selectMenus.forEach((rawMenu, idx) => {
        if (!rawMenu || typeof rawMenu !== 'object') return;
        const m = rawMenu as Record<string, unknown>;
        const name =
          (typeof m.displayLabel === 'string' && m.displayLabel.trim()) ||
          (typeof m.displayName === 'string' && m.displayName.trim()) ||
          (typeof m.name === 'string' && m.name.trim()) ||
          (typeof m.label === 'string' && m.label.trim()) ||
          `Option ${idx + 1}`;
        menuNameByIdx[idx] = name;
        if (m.menuId !== undefined) menuNameByMenuId.set(String(m.menuId), name);
        if (Array.isArray(m.menuItemIds)) {
          for (const id of m.menuItemIds) menuNameByItemId.set(String(id), name);
        }
      });

      const itemLabelById = new Map<string, string>();
      const attrsByVarId = new Map<string, Record<string, string>>();
      const addVarAttr = (varId: string, key: string, val: string) => {
        if (!val.trim()) return;
        const cur = attrsByVarId.get(varId) ?? {};
        cur[key] = val.trim();
        attrsByVarId.set(varId, cur);
      };

      for (const [itemId, rawItem] of Object.entries(menuItemMap)) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const textSpans = (rawItem.label as Record<string, unknown> | undefined)?.textSpans;
        const spanText = Array.isArray(textSpans)
          ? textSpans
              .map((s) =>
                s && typeof s === 'object' ? String((s as Record<string, unknown>).text ?? '') : ''
              )
              .join(' ')
              .trim()
          : '';
        const displayName =
          (typeof rawItem.displayName === 'string' && rawItem.displayName.trim()) ||
          (typeof rawItem.valueName === 'string' && rawItem.valueName.trim()) ||
          (typeof rawItem.name === 'string' && rawItem.name.trim()) ||
          spanText ||
          '';
        if (!displayName) continue;
        itemLabelById.set(itemId, displayName);

        const menuKey =
          menuNameByItemId.get(itemId) ||
          (rawItem.menuId !== undefined ? menuNameByMenuId.get(String(rawItem.menuId)) : undefined) ||
          (itemId.includes('_') ? menuNameByMenuId.get(itemId.split('_')[0]) : undefined) ||
          'Option';

        if (Array.isArray(rawItem.matchingVariationIds)) {
          for (const rawVid of rawItem.matchingVariationIds) {
            addVarAttr(String(rawVid), menuKey, displayName);
          }
        }
      }

      for (const [comboKey, rawVarId] of Object.entries(variationCombinations)) {
        const varId = String(rawVarId);
        let parts = comboKey.split(/[:;,]/).filter(Boolean);
        if (parts.length === 1 && comboKey.includes('_') && !itemLabelById.has(comboKey)) {
          parts = comboKey.split('_').filter(Boolean);
        }
        parts.forEach((partId, idx) => {
          const val = itemLabelById.get(partId);
          if (!val) return;
          const key =
            menuNameByItemId.get(partId) ||
            (partId.includes('_') ? menuNameByMenuId.get(partId.split('_')[0]) : undefined) ||
            menuNameByIdx[idx] ||
            `Option ${idx + 1}`;
          addVarAttr(varId, key, val);
        });
      }

      for (const [varId, info] of Object.entries(variationsMap)) {
        if (!info || typeof info !== 'object') continue;
        const attrs: Record<string, string> = { ...(attrsByVarId.get(varId) ?? {}) };
        const traits = (info.traitValuesMap ?? {}) as Record<string, string | number>;
        for (const [k, rawVal] of Object.entries(traits)) {
          const strVal = String(rawVal);
          attrs[k] = itemLabelById.get(strVal) ?? strVal;
        }
        const binModel = info.binModel as Record<string, unknown> | undefined;
        const price =
          extractEbayPriceNode(binModel?.price) ??
          extractEbayPriceNode(info.displayPrice) ??
          extractEbayPriceNode(info.price) ??
          extractEbayPriceNode((info.priceModel as Record<string, unknown> | undefined)?.price) ??
          extractEbayPriceNode(info.convertedFromValue) ??
          extractEbayPriceNode(info.buyItNowPrice);

        const qtyNode = info.quantity as Record<string, unknown> | number | undefined;
        let inStock = true;
        if (info.outOfStock === true || info.inStock === false) inStock = false;
        if (/out_of_stock|sold_out/i.test(String(info.stockState ?? info.availabilityStatus ?? ''))) {
          inStock = false;
        }
        if (info.quantityAvailable !== undefined && Number(info.quantityAvailable) <= 0) {
          inStock = false;
        }
        if (typeof qtyNode === 'number' && qtyNode <= 0) {
          inStock = false;
        } else if (qtyNode && typeof qtyNode === 'object') {
          if (qtyNode.outOfStock === true) inStock = false;
          if (qtyNode.available !== undefined && Number(qtyNode.available) <= 0) inStock = false;
          if (
            Array.isArray(qtyNode.textSpans) &&
            /out of stock|0 available|sold out/i.test(JSON.stringify(qtyNode.textSpans))
          ) {
            inStock = false;
          }
        }

        const label = Object.entries(attrs)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' | ');

        variants.push({
          id: varId,
          label: label || `Option ${varId}`,
          attributes: attrs,
          price,
          currency: 'USD',
          shippingPrice,
          inStock,
        });
      }

      if (variants.length > 0) break;
    }

    // 3b. Interactive DOM fallback for multi-variation eBay Evo listboxes & legacy <select> dropdowns
    const evoBoxes = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="x-msku-evo"] .x-msku__box-cont, .x-msku-evo .x-msku__box-cont, .vim.x-msku .x-msku__box-cont, .x-msku__box-cont'
      )
    ).filter((box) =>
      Boolean(box.querySelector('button.listbox-button__control, button[aria-haspopup="listbox"], [role="option"], .listbox__option'))
    );

    const legacySelects = Array.from(
      document.querySelectorAll<HTMLSelectElement>('select.x-msku__select-box, select[id^="msku-sel-"]')
    );

    const hasMultiVariationUi =
      hasMskuScriptMarker ||
      evoBoxes.length > 0 ||
      legacySelects.length > 0 ||
      Boolean(document.querySelector('[data-testid="x-msku-evo"], .x-msku-evo, .vim.x-msku'));

    const MAX_DOM_COMBOS = 28;
    const isPlaceholderOption = (txt: string): boolean =>
      !txt || /^(?:-\s*)?select(?:\s*-)?$/i.test(txt.trim());

    if (variants.length === 0 && evoBoxes.length > 0) {
      const getBoxName = (box: HTMLElement, idx: number): string => {
        const lbl =
          box.querySelector('.x-msku__label-text, .btn__label, label')?.textContent?.trim() ||
          box.querySelector('button')?.getAttribute('aria-label')?.split(':')[0]?.trim() ||
          `Option ${idx + 1}`;
        return lbl.replace(/[:\s]+$/, '') || `Option ${idx + 1}`;
      };

      const readBoxOptions = async (box: HTMLElement): Promise<HTMLElement[]> => {
        let opts = Array.from(
          box.querySelectorAll<HTMLElement>('[role="option"], .listbox__option')
        );
        const btn = box.querySelector<HTMLElement>(
          'button.listbox-button__control, button[aria-haspopup="listbox"]'
        );
        if (btn && (opts.length === 0 || btn.getAttribute('aria-expanded') !== 'true')) {
          btn.click();
          await sleep(160);
          opts = Array.from(
            box.querySelectorAll<HTMLElement>('[role="option"], .listbox__option')
          );
        }
        return opts.filter((o) => {
          const t = (o.getAttribute('data-sku-value-name') || o.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          return !isPlaceholderOption(t);
        });
      };

      let comboCount = 0;
      const walkEvoMenus = async (
        menuIdx: number,
        chosenAttrs: Record<string, string>
      ): Promise<void> => {
        if (comboCount >= MAX_DOM_COMBOS || menuIdx >= evoBoxes.length) return;
        const box = evoBoxes[menuIdx];
        const menuName = getBoxName(box, menuIdx);
        const rawOpts = await readBoxOptions(box);
        const maxPerLevel = evoBoxes.length >= 3 ? 4 : evoBoxes.length === 2 ? 6 : 16;

        for (let i = 0; i < Math.min(rawOpts.length, maxPerLevel); i++) {
          if (comboCount >= MAX_DOM_COMBOS) break;
          // Re-query options each iteration in case eBay re-renders option nodes after clicks
          const freshOpts = await readBoxOptions(box);
          const optEl = freshOpts[i];
          if (!optEl) continue;

          const rawText = (
            optEl.getAttribute('data-sku-value-name') ||
            optEl.textContent ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim();
          const oos =
            optEl.getAttribute('aria-disabled') === 'true' ||
            optEl.classList.contains('listbox__option--disabled') ||
            /out of stock|sold out|not available/i.test(rawText);
          const cleanVal = rawText
            .replace(/\s*[\[(]?(?:out of stock|sold out|not available)[\])]?/gi, '')
            .trim();
          if (!cleanVal) continue;

          const nextAttrs = { ...chosenAttrs, [menuName]: cleanVal };

          if (oos) {
            if (menuIdx === evoBoxes.length - 1) {
              comboCount++;
              variants.push({
                id: `ebay-evo-${comboCount}`,
                label: Object.entries(nextAttrs)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(' | '),
                attributes: nextAttrs,
                price: null,
                currency: 'USD',
                shippingPrice,
                inStock: false,
              });
            }
            continue;
          }

          optEl.click();
          await sleep(240);

          if (menuIdx === evoBoxes.length - 1) {
            comboCount++;
            variants.push({
              id: `ebay-evo-${comboCount}`,
              label: Object.entries(nextAttrs)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' | '),
              attributes: nextAttrs,
              price: readEbayPrice(),
              currency: 'USD',
              shippingPrice,
              inStock: true,
            });
          } else {
            await walkEvoMenus(menuIdx + 1, nextAttrs);
          }
        }
      };

      await walkEvoMenus(0, {});
    } else if (variants.length === 0 && legacySelects.length > 0) {
      let comboCount = 0;
      const walkSelects = async (
        selIdx: number,
        chosenAttrs: Record<string, string>
      ): Promise<void> => {
        if (comboCount >= MAX_DOM_COMBOS || selIdx >= legacySelects.length) return;
        const sel = legacySelects[selIdx];
        const menuName =
          document.querySelector(`label[for="${sel.id}"]`)?.textContent?.replace(/[:\s]+$/, '').trim() ||
          sel.getAttribute('name') ||
          `Option ${selIdx + 1}`;
        const maxPerLevel = legacySelects.length >= 3 ? 4 : legacySelects.length === 2 ? 6 : 16;
        const opts = Array.from(sel.options)
          .filter((o) => o.value && o.value !== '-1' && !isPlaceholderOption(o.text))
          .slice(0, maxPerLevel);

        for (const opt of opts) {
          if (comboCount >= MAX_DOM_COMBOS) break;
          const oos = opt.disabled || /out of stock|sold out|not available/i.test(opt.text);
          const cleanVal = opt.text
            .replace(/\s*[\[(]?(?:out of stock|sold out|not available)[\])]?/gi, '')
            .trim();
          const nextAttrs = { ...chosenAttrs, [menuName]: cleanVal };

          if (oos) {
            if (selIdx === legacySelects.length - 1) {
              comboCount++;
              variants.push({
                id: `ebay-sel-${comboCount}`,
                label: Object.entries(nextAttrs)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(' | '),
                attributes: nextAttrs,
                price: null,
                currency: 'USD',
                shippingPrice,
                inStock: false,
              });
            }
            continue;
          }

          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(260);

          if (selIdx === legacySelects.length - 1) {
            comboCount++;
            variants.push({
              id: `ebay-sel-${comboCount}`,
              label: Object.entries(nextAttrs)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' | '),
              attributes: nextAttrs,
              price: readEbayPrice(),
              currency: 'USD',
              shippingPrice,
              inStock: true,
            });
          } else {
            await walkSelects(selIdx + 1, nextAttrs);
          }
        }
      };

      await walkSelects(0, {});
    }

    const ebaySpecsText = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.ux-layout-section-evo__item--table-view .ux-labels-values, #viTabs_0_is tr, [data-testid="ux-layout-section-evo"] .ux-labels-values'
      )
    )
      .map((el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' | ')
      .slice(0, 2000);

    // Safety guard: NEVER return the lowest starting basePrice as verified on a multi-variation eBay page
    // if we failed to extract any per-option pricing!
    if (hasMultiVariationUi && variants.length === 0) {
      return {
        url,
        finalUrl: url,
        store: 'eBay',
        extractor: 'ebay',
        status: 'error',
        blockReason:
          'eBay multi-variation listing detected, but option pricing could not be read.',
        title,
        description:
          document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || title,
        specsText: ebaySpecsText || undefined,
        basePrice: null,
        currency: 'USD',
        shippingPrice,
        shippingNote,
        condition,
        isAuction,
        inStock: !endedOrOut,
        variants: [],
        extractedAt: now,
      };
    }

    const basePrice = readEbayPrice();
    return {
      url,
      finalUrl: url,
      store: 'eBay',
      extractor: 'ebay',
      status: 'ok',
      title,
      description:
        document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || title,
      specsText: ebaySpecsText || undefined,
      basePrice,
      currency: 'USD',
      shippingPrice,
      shippingNote,
      condition,
      isAuction,
      inStock: variants.length > 0 ? variants.some((v) => v.inStock) && !endedOrOut : !endedOrOut,
      variants,
      extractedAt: now,
    };
  }

  // 3b. Facebook Marketplace item extractor
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) {
    const itemIdMatch = url.match(/\/marketplace\/item\/(\d+)/i);
    const currentItemId = itemIdMatch?.[1] || '';

    const isGenericFbHeading = (t: string): boolean =>
      !t ||
      /^(?:marketplace|facebook|notifications|chats|messenger|filters|categories|browse all|today'?s picks|results|search results|buying|selling|menu|account|log in|sign up|create new listing)$/i.test(
        t.trim()
      );

    // Helper: read Facebook's embedded Relay JSON (<script type="application/json">) for this item ID
    const readRelayListingData = (): {
      title?: string;
      price?: number | null;
      description?: string;
      isSold?: boolean;
      isPending?: boolean;
      condition?: string;
    } | null => {
      const scripts = Array.from(
        document.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')
      );
      let fallbackHit: {
        title?: string;
        price?: number | null;
        description?: string;
        isSold?: boolean;
        isPending?: boolean;
        condition?: string;
      } | null = null;

      const walk = (node: unknown, depth: number): typeof fallbackHit => {
        if (!node || typeof node !== 'object' || depth > 22) return null;
        if (Array.isArray(node)) {
          for (const item of node) {
            const found = walk(item, depth + 1);
            if (found) return found;
          }
          return null;
        }
        const rec = node as Record<string, unknown>;
        const rawTitle = rec.marketplace_listing_title;
        if (typeof rawTitle === 'string' && rawTitle.trim()) {
          const recId = String(rec.id ?? rec.listing_id ?? '');
          const lp = rec.listing_price as Record<string, unknown> | undefined;
          const fp = rec.formatted_price as Record<string, unknown> | undefined;
          const rd = rec.redacted_description as Record<string, unknown> | undefined;
          const candidate = {
            title: rawTitle.trim(),
            price:
              parsePrice(lp?.amount) ??
              parsePrice(lp?.formatted_amount) ??
              parsePrice(fp?.text) ??
              null,
            description: typeof rd?.text === 'string' ? rd.text.trim() : undefined,
            isSold: rec.is_sold === true,
            isPending: rec.is_pending === true,
            condition:
              typeof rec.condition === 'string'
                ? rec.condition
                : typeof rec.attribute_data === 'string'
                  ? rec.attribute_data
                  : undefined,
          };
          if (currentItemId && recId === currentItemId) {
            return candidate;
          }
          if (!fallbackHit) fallbackHit = candidate;
        }
        for (const val of Object.values(rec)) {
          if (val && typeof val === 'object') {
            const found = walk(val, depth + 1);
            if (found) return found;
          }
        }
        return null;
      };

      for (const sc of scripts) {
        const txt = sc.textContent || '';
        if (!txt.includes('marketplace_listing_title')) continue;
        try {
          const parsed = JSON.parse(txt);
          const exact = walk(parsed, 0);
          if (exact) return exact;
        } catch {
          // ignore malformed script JSON
        }
      }
      return fallbackHit;
    };

    // Wait up to ~4.5s for Facebook's React/Relay SPA to hydrate the item heading & price in background tabs
    let relayData = readRelayListingData();
    for (let attempt = 0; attempt < 12; attempt++) {
      const hasHeading = Array.from(document.querySelectorAll<HTMLElement>('h1')).some((el) => {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return t.length >= 3 && !isGenericFbHeading(t);
      });
      const bodyNow = (document.body?.innerText || '').slice(0, 8000);
      const hasPriceOrStatus =
        /(?:US\s*\$|\$)\s*\d|\bfree\b|\bsold\b|\bisn'?t available\b/i.test(bodyNow);
      if ((hasHeading && hasPriceOrStatus) || (relayData?.title && relayData?.price !== null && relayData?.price !== undefined)) {
        break;
      }
      await sleep(350);
      if (!relayData) relayData = readRelayListingData();
    }

    // Pick the container that actually holds the listing <h1> (not a random chat/notification dialog)
    const allRealH1s = Array.from(document.querySelectorAll<HTMLElement>('h1')).filter((el) => {
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return t.length >= 3 && !isGenericFbHeading(t);
    });
    const listingH1 = allRealH1s[0] || null;
    const h1Dialog = listingH1?.closest<HTMLElement>('[role="dialog"]') || null;
    const h1Main = listingH1?.closest<HTMLElement>('[role="main"]') || null;
    const main =
      h1Dialog ||
      h1Main ||
      document.querySelector<HTMLElement>('[role="main"]') ||
      document.body;

    // Expand truncated seller description ("See more") if present
    const seeMoreBtn = Array.from(main.querySelectorAll<HTMLElement>('div[role="button"], span')).find(
      (el) => /^see\s+more$/i.test((el.textContent || '').trim())
    );
    if (seeMoreBtn) {
      seeMoreBtn.click();
      await sleep(250);
    }

    const mainText = (main.innerText || '').slice(0, 20000);
    const lines = mainText
      .split(/\n+/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    const cleanPageTitle = (document.title || pageTitle)
      .replace(/^\(\d+\)\s*/, '')
      .replace(/^Marketplace\s*[-–—]\s*/i, '')
      .replace(/\s*\|\s*Facebook$/i, '')
      .trim();

    const ogTitle = (
      document.querySelector('meta[property="og:title"]')?.getAttribute('content') || ''
    )
      .replace(/^Marketplace\s*[-–—]\s*/i, '')
      .replace(/\s*\|\s*Facebook$/i, '')
      .trim();

    const h1Text = listingH1 ? (listingH1.textContent || '').replace(/\s+/g, ' ').trim() : '';

    const title =
      relayData?.title ||
      h1Text ||
      (!isGenericFbHeading(ogTitle) ? ogTitle : '') ||
      (!isGenericFbHeading(cleanPageTitle) ? cleanPageTitle : '') ||
      lines.find(
        (l) =>
          l.length >= 5 &&
          !isGenericFbHeading(l) &&
          !/^(?:US\s*)?\$[\d,]+/i.test(l) &&
          !/^free$/i.test(l)
      ) ||
      '';

    // Anchor price search around the listing title line (NOT just lines 0..20, which may be sidebar/nav!)
    const titleLineIdx = title
      ? lines.findIndex((l) => l.toLowerCase().includes(title.toLowerCase().slice(0, 24)))
      : -1;
    const priceSearchWindow =
      titleLineIdx >= 0
        ? lines.slice(Math.max(0, titleLineIdx - 4), titleLineIdx + 20)
        : lines.slice(0, 60);

    let basePrice: number | null =
      relayData?.price !== undefined ? relayData.price : null;

    if (basePrice === null) {
      for (const line of priceSearchWindow) {
        if (/^free$/i.test(line)) {
          basePrice = 0;
          break;
        }
        // Matches "$1,650", "$1,650 $1,900" (price drop -> grabs current $1,650), "$1,650 · In stock", "US$1,650"
        const priceLead = line.match(
          /^(?:(?:US|CA|AU)\s*)?\$\s*([\d,]+(?:\.\d{2})?)(?:\s|$|·|-|–)/i
        );
        if (priceLead) {
          basePrice = parsePrice(priceLead[1]);
          break;
        }
      }
    }
    if (basePrice === null) {
      // Fallback: look near the h1's immediate parent container text
      const h1BlockText = (
        listingH1?.parentElement?.parentElement?.innerText ||
        mainText.slice(0, 4000)
      ).slice(0, 4000);
      const m = h1BlockText.match(/(?:(?:US|CA|AU)\s*)?\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/i);
      if (m) basePrice = parsePrice(m[1]);
    }

    const detailsWindowText =
      titleLineIdx >= 0 ? lines.slice(titleLineIdx, titleLineIdx + 60).join('\n') : mainText.slice(0, 4000);

    let shippingPrice: number | null = null;
    let shippingNote: string | undefined;
    if (/free\s+shipping/i.test(detailsWindowText)) {
      shippingPrice = 0;
      shippingNote = 'Free shipping';
    } else {
      const shipMatch = detailsWindowText.match(
        /(?:\+|shipping[:\s]+)\$?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i
      );
      if (shipMatch) {
        shippingPrice = parsePrice(shipMatch[1]);
        shippingNote = `+$${shipMatch[1]} shipping`;
      } else if (/local\s+pickup|pickup\s+only|door\s+pickup/i.test(detailsWindowText)) {
        shippingPrice = 0;
        shippingNote = 'Local pickup';
      }
    }

    // Condition line (Facebook lists "Condition" followed by "Used - Good", "New", etc.)
    let condLine = relayData?.condition || '';
    if (!condLine) {
      const condIdx = lines.findIndex((l) => /^condition$/i.test(l));
      if (condIdx >= 0 && lines[condIdx + 1]) {
        condLine = lines[condIdx + 1];
      }
    }

    // Extract seller description & details block
    const descStartIdx = lines.findIndex((l) => /^(?:details|description)$/i.test(l));
    const domDescription =
      descStartIdx >= 0
        ? lines.slice(descStartIdx + 1, descStartIdx + 40).join(' ').slice(0, 2000)
        : (titleLineIdx >= 0
            ? lines.slice(titleLineIdx, titleLineIdx + 40)
            : lines.slice(0, 40)
          )
            .join(' ')
            .slice(0, 2000);

    const description = relayData?.description
      ? `${relayData.description} ${domDescription}`.slice(0, 2200)
      : domDescription;

    const unavailable =
      Boolean(relayData?.isSold || relayData?.isPending) ||
      /\bthis\s+listing\s+isn'?t\s+available\b|\bmarked\s+as\s+sold\b|\bout\s+of\s+stock\b/i.test(
        detailsWindowText
      ) ||
      priceSearchWindow.some((l) => /^(?:sold|pending)$/i.test(l));

    return {
      url,
      finalUrl: url,
      store: 'Facebook Marketplace',
      extractor: 'facebook',
      status: 'ok',
      title,
      description,
      specsText: condLine ? `Condition: ${condLine}` : undefined,
      basePrice,
      currency: 'USD',
      shippingPrice,
      shippingNote,
      condition: detectCondition(`${condLine} ${title}`),
      isAuction: false,
      inStock: !unavailable,
      variants: [],
      extractedAt: now,
    };
  }

  // 3c. Mercari item extractor
  if (host === 'mercari.com' || host.endsWith('.mercari.com')) {
    const title =
      document.querySelector('h1[data-testid="ItemName"], [data-testid="ItemName"]')?.textContent?.trim() ||
      document.querySelector('h1')?.textContent?.trim() ||
      document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.replace(/\s*\|\s*Mercari$/i, '').trim() ||
      pageTitle.replace(/\s*\|\s*Mercari$/i, '').trim();

    const priceText =
      document.querySelector('[data-testid="ItemPrice"], [data-testid="ProductPrice"]')?.textContent?.trim() ||
      document.querySelector('meta[property="product:price:amount"]')?.getAttribute('content') ||
      '';
    let basePrice = parsePrice(priceText);
    if (basePrice === null) {
      const m = bodyText.slice(0, 1500).match(/\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/);
      if (m) basePrice = parsePrice(m[1]);
    }

    const shipText =
      document
        .querySelector('[data-testid="ItemShipping"], [data-testid="ShippingCost"], [class*="Shipping" i]')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || '';
    let shippingPrice: number | null = null;
    let shippingNote: string | undefined;
    if (/free/i.test(shipText) || /free\s+shipping/i.test(bodyText.slice(0, 2000))) {
      shippingPrice = 0;
      shippingNote = 'Free shipping';
    } else if (shipText) {
      shippingPrice = parsePrice(shipText);
      shippingNote = shipText.slice(0, 70);
    } else {
      const sm = bodyText.slice(0, 2000).match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i);
      if (sm) {
        shippingPrice = parsePrice(sm[1]);
        shippingNote = `+$${sm[1]} shipping`;
      }
    }

    const condText =
      document
        .querySelector('[data-testid="ItemDetailsCondition"], [data-testid="ItemCondition"]')
        ?.textContent?.trim() || '';
    let condition = detectCondition(condText);
    if (condition === 'unknown') {
      if (/\blike\s+new\b|\bgood\b|\bfair\b/i.test(condText)) condition = 'used';
      else if (/\bpoor\b/i.test(condText)) condition = 'for_parts';
      else condition = detectCondition(title);
    }

    const description =
      document.querySelector('[data-testid="ItemDescription"]')?.textContent?.replace(/\s+/g, ' ').trim() ||
      document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
      title;

    // Extract Mercari structured Details / Specs / Attributes section (GPU, RAM, SSD, Brand, Model, Category)
    const specSelectors = [
      '[data-testid="ItemDetails"]',
      '[data-testid="ItemDetailsAttributes"]',
      '[data-testid="ItemAttributes"]',
      '[data-testid="ItemDetailsCategory"]',
      '[data-testid="ItemDetailsBrand"]',
      '[data-testid="ItemDetailsModel"]',
      '[data-testid="ItemSpecs"]',
      '[class*="ItemDetails" i]',
      '[class*="SpecTable" i]',
    ];
    const specParts: string[] = [];
    const seenSpecChunks = new Set<string>();
    for (const sel of specSelectors) {
      document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && txt.length <= 1500 && !seenSpecChunks.has(txt)) {
          seenSpecChunks.add(txt);
          specParts.push(txt);
        }
      });
    }

    // Fallback: extract text between "Details"/"Specifications" and "Seller"/"Similar items" in main body
    if (specParts.length === 0) {
      const detailsMatch = bodyText.match(
        /(?:Details|Specifications|Item\s+details|Overview)([\s\S]{10,2000}?)(?:Similar\s+items|More\s+from\s+this\s+seller|Reviews|Questions\s+about|$)/i
      );
      if (detailsMatch?.[1]) {
        specParts.push(detailsMatch[1].replace(/\s+/g, ' ').trim());
      }
    }

    const specsText = specParts.join(' | ').slice(0, 2500);

    const isSold =
      Boolean(document.querySelector('[data-testid="SoldOutBadge"]')) ||
      /\bthis\s+item\s+has\s+sold\b|\bitem\s+is\s+sold\b|\bsold\s+out\b/i.test(bodyText.slice(0, 2500));

    return {
      url,
      finalUrl: url,
      store: 'Mercari',
      extractor: 'mercari',
      status: 'ok',
      title,
      description: description.slice(0, 2000),
      specsText: specsText || undefined,
      basePrice,
      currency: 'USD',
      shippingPrice,
      shippingNote,
      condition,
      isAuction: false,
      inStock: !isSold,
      variants: [],
      extractedAt: now,
    };
  }

  // 4. Shopify same-origin JSON check
  if (/\/products\/[^/?#]+/i.test(window.location.pathname)) {
    try {
      const res = await fetch(`${window.location.pathname.replace(/\/$/, '')}.json`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const json = (await res.json()) as {
          product?: {
            title?: string;
            options?: Array<{ name?: string }>;
            variants?: Array<{
              id?: number | string;
              title?: string;
              price?: string;
              available?: boolean;
            }>;
          };
        };
        if (json.product?.title) {
          const variants: VariantOption[] = (json.product.variants ?? []).map((v, idx) => ({
            id: String(v.id ?? `shop-${idx}`),
            label: v.title && v.title !== 'Default Title' ? v.title : json.product?.title || `Option ${idx + 1}`,
            attributes: {},
            price: parsePrice(v.price),
            currency: 'USD',
            shippingPrice: null,
            inStock: v.available !== false,
          }));
          const inStockPrices = variants
            .filter((v) => v.inStock && v.price !== null)
            .map((v) => v.price as number);
          return {
            url,
            finalUrl: url,
            store: storeName,
            extractor: 'shopify',
            status: 'ok',
            title: json.product.title.trim(),
            description: json.product.title.trim(),
            basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : variants[0]?.price ?? null,
            currency: 'USD',
            shippingPrice: null,
            condition: detectCondition(json.product.title),
            isAuction: false,
            inStock: inStockPrices.length > 0 || variants.length === 0,
            variants: variants.length > 1 ? variants : [],
            extractedAt: now,
          };
        }
      }
    } catch {
      // Fall through to JSON-LD / generic DOM
    }
  }

  // 5. Amazon + JSON-LD + Generic DOM extractor
  const jsonLdVariants: VariantOption[] = [];
  let ldTitle = '';
  let ldPrice: number | null = null;
  let ldInStock = true;
  let ldCondition: ListingCondition = 'unknown';

  const ldScripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
  for (const sc of ldScripts) {
    try {
      const parsed = JSON.parse(sc.textContent || '');
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
        const t = node['@type'];
        const isProd =
          t === 'Product' ||
          t === 'ProductGroup' ||
          (Array.isArray(t) && (t.includes('Product') || t.includes('ProductGroup')));
        if (!isProd) continue;

        if (typeof node.name === 'string' && !ldTitle) ldTitle = node.name.trim();
        if (typeof node.itemCondition === 'string') {
          const c = detectCondition(node.itemCondition);
          if (c !== 'unknown') ldCondition = c;
        }
        if (Array.isArray(node.hasVariant)) {
          node.hasVariant.forEach((v: Record<string, unknown>, idx: number) => {
            const offer = Array.isArray(v.offers) ? v.offers[0] : v.offers;
            const p = parsePrice(offer?.price ?? offer?.lowPrice);
            const avail = String(offer?.availability ?? '');
            jsonLdVariants.push({
              id: String(v.sku || `ld-${idx}`),
              label: String(v.name || v.model || `Variant ${idx + 1}`),
              attributes: {},
              price: p,
              currency: String(offer?.priceCurrency || 'USD'),
              shippingPrice: null,
              inStock: !/outofstock|soldout/i.test(avail),
            });
          });
        }
        const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        if (offer && typeof offer === 'object') {
          const p = parsePrice(offer.price ?? offer.lowPrice);
          if (p !== null && ldPrice === null) ldPrice = p;
          if (/outofstock|soldout/i.test(String(offer.availability ?? ''))) ldInStock = false;
        }
      }
    } catch {
      // ignore invalid JSON-LD
    }
  }

  const title =
    (host.includes('amazon.')
      ? document.querySelector('#productTitle')?.textContent?.trim()
      : '') ||
    ldTitle ||
    document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    document.querySelector('h1')?.textContent?.trim() ||
    pageTitle;

  const amazonPrice = host.includes('amazon.')
    ? parsePrice(
        document.querySelector('.a-price .a-offscreen, #priceblock_ourprice, #corePrice_feature_div .a-offscreen')
          ?.textContent || ''
      )
    : null;

  const readSafeGenericDomPrice = (): number | null => {
    const els = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-qa="productpage-product-price"], [data-test="product-price"], [class*="product-price"], [class*="sale-price"], .price'
      )
    );
    for (const el of els) {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || /\/mo\b|per\s+month|monthly|payments?\s+of|affirm|klarna|afterpay/i.test(txt)) {
        continue;
      }
      const p = parsePrice(txt);
      if (p !== null && p > 0) return p;
    }
    return null;
  };

  const domPrice =
    amazonPrice ??
    ldPrice ??
    parsePrice(document.querySelector('meta[property="product:price:amount"]')?.getAttribute('content')) ??
    parsePrice(document.querySelector('[itemprop="price"]')?.getAttribute('content') || document.querySelector('[itemprop="price"]')?.textContent) ??
    readSafeGenericDomPrice();

  const availText = document.querySelector('#availability, [class*="availability"], [class*="stock"]')?.textContent || '';
  const inStock =
    ldInStock && !/\bout\s+of\s+stock\b|\bcurrently\s+unavailable\b|\bsold\s+out\b/i.test(availText);

  const genericSpecsText = Array.from(
    document.querySelectorAll<HTMLElement>(
      '#productOverview_feature_div, #feature-bullets, #productDetails_techSpec_section_1, [class*="spec" i] table, [class*="attribute" i] dl'
    )
  )
    .map((el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' | ')
    .slice(0, 2000);

  return {
    url,
    finalUrl: url,
    store: storeName,
    extractor: host.includes('amazon.') ? 'amazon' : jsonLdVariants.length > 0 || ldPrice !== null ? 'jsonld' : 'generic',
    status: 'ok',
    title,
    description:
      document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || title,
    specsText: genericSpecsText || undefined,
    basePrice: domPrice,
    currency: 'USD',
    shippingPrice: null,
    condition: ldCondition !== 'unknown' ? ldCondition : detectCondition(title),
    isAuction: false,
    inStock,
    variants: jsonLdVariants,
    extractedAt: now,
  };
}
