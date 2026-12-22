// ==UserScript==
// @name         CheapCheck iOS v1.0.16
// @namespace    https://local.cheapcheck.app/
// @version      1.0.16
// @description  Exposes bait-and-switch variant prices, accessories, sold items, and auctions on Google, AliExpress, eBay, Facebook Marketplace, and Mercari in iOS Safari.
// @author       CheapCheck
// @match        https://www.google.com/search*
// @match        https://google.com/search*
// @match        https://shopping.google.com/*
// @match        https://*.aliexpress.us/*
// @match        https://aliexpress.us/*
// @match        https://*.aliexpress.com/*
// @match        https://aliexpress.com/*
// @match        https://*.ebay.com/*
// @match        https://ebay.com/*
// @match        https://*.ebay.ca/*
// @match        https://*.ebay.co.uk/*
// @match        https://*.facebook.com/*
// @match        https://facebook.com/*
// @match        https://*.mercari.com/*
// @match        https://mercari.com/*
// @match        https://*.backmarket.com/*
// @match        https://*.amazon.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

"use strict";
(() => {
  // extension/src/dom-extractor.ts
  async function extractCurrentPageInBrowser() {
    const sleep2 = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const parsePrice = (input) => {
      if (typeof input === "number") {
        return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
      }
      if (typeof input !== "string") return null;
      const cleaned = input.replace(/\s+/g, " ").trim();
      if (!cleaned) return null;
      if (/^free(\s+(?:shipping|delivery))?$/i.test(cleaned)) return 0;
      const m = cleaned.match(
        /(?:US\s*\$|\$|USD\s*|€|£)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
      );
      if (!m) return null;
      const val = Number.parseFloat(m[1].replace(/,/g, ""));
      return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
    };
    const detectCondition = (text) => {
      const lower = text.toLowerCase();
      if (/\bfor\s+parts\b|\bnot\s+working\b|\bbroken\b|\bdefective\b|\bas[\s-]is\b/.test(lower)) {
        return "for_parts";
      }
      if (/\brefurbished\b|\brecertified\b|\brenewed\b/.test(lower)) return "refurbished";
      if (/\bused\b|\bpre-owned\b|\bpreowned\b|\bopen\s+box\b|\bpulled\b/.test(lower)) return "used";
      if (/\bbrand\s+new\b|\bnewcondition\b|\bnew\s+in\s+box\b|\bfactory\s+sealed\b/.test(lower)) {
        return "new";
      }
      return "unknown";
    };
    const url = window.location.href;
    const host = window.location.hostname.toLowerCase().replace(/^www\./, "");
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const storeName = (() => {
      if (host.includes("aliexpress.")) return "AliExpress";
      if (host.includes("ebay.")) return "eBay";
      if (host.includes("facebook.")) return "Facebook Marketplace";
      if (host.includes("mercari.")) return "Mercari";
      if (host.includes("amazon.")) return "Amazon";
      if (host.includes("newegg.")) return "Newegg";
      if (host.includes("walmart.")) return "Walmart";
      if (host.includes("bestbuy.")) return "Best Buy";
      const parts = host.split(".");
      const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      return base.charAt(0).toUpperCase() + base.slice(1);
    })();
    const lowerUrl = url.toLowerCase();
    const bodyText = (document.body?.innerText || "").slice(0, 12e3);
    const lowerBody = bodyText.toLowerCase();
    const pageTitle = document.title || "";
    const isVisibleChallengeEl = (el) => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") <= 0.05) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width >= 60 && rect.height >= 40;
    };
    const hasLiveProductContent = Boolean(
      document.querySelector("h1.x-item-title__mainTitle, h1#itemTitle") && document.querySelector('[data-testid="x-bin-price"], .x-price-primary, #prcIsum') || document.querySelector('[class*="priceWrap--"], [class*="skus--"]') || document.querySelector("#productTitle")
    );
    const blockReason = (() => {
      if (lowerUrl.includes("/punish") || lowerUrl.includes("login.aliexpress") || lowerUrl.includes("passport.aliexpress") || lowerUrl.includes("splashui/challenge") || lowerUrl.includes("validatecaptcha") || lowerUrl.includes("/captcha")) {
        return "Site redirected to a CAPTCHA or login verification page.";
      }
      if (/just a moment/i.test(pageTitle) && /verify you are human|cloudflare/i.test(lowerBody)) {
        return "Cloudflare verification check shown.";
      }
      if (/pardon our interruption/i.test(lowerBody) && !hasLiveProductContent) {
        return "eBay bot verification check shown.";
      }
      const visibleBaxia = Array.from(
        document.querySelectorAll('.baxia-dialog, #nc_1_n1z, iframe[src*="punish"]')
      ).some((el) => isVisibleChallengeEl(el));
      if (visibleBaxia) {
        return "Anti-bot verification check shown.";
      }
      if (!hasLiveProductContent) {
        const visibleCaptchaFrame = Array.from(
          document.querySelectorAll('iframe[src*="captcha"]')
        ).some((el) => isVisibleChallengeEl(el));
        if (visibleCaptchaFrame || /slide to verify|unusual traffic from your network|verify you are human|complete the captcha|security verification/i.test(
          `${pageTitle} ${lowerBody}`
        )) {
          return "Anti-bot verification check shown.";
        }
        if (/enter the characters you see below|type the characters you see/i.test(lowerBody)) {
          return "CAPTCHA image verification shown.";
        }
      }
      return null;
    })();
    if (blockReason) {
      return {
        url,
        finalUrl: url,
        store: storeName,
        extractor: host.includes("aliexpress.") ? "aliexpress" : host.includes("ebay.") ? "ebay" : host.includes("facebook.") ? "facebook" : host.includes("mercari.") ? "mercari" : "generic",
        status: "blocked",
        blockReason,
        title: pageTitle,
        description: "",
        basePrice: null,
        currency: "USD",
        shippingPrice: null,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: now
      };
    }
    if (host.includes("aliexpress.")) {
      for (let attempt = 0; attempt < 14; attempt++) {
        const hasMobileSkus = Boolean(document.querySelector('[class*="skus--"] > *'));
        const hasDesktopSkus = Boolean(
          document.querySelector('[class*="sku-item--text"], [class*="sku-item--image"], [data-sku-col]')
        );
        const hasPriceText = Boolean(
          parsePrice(
            document.querySelector(
              '[class*="priceWrap--"], [class*="price--currentPriceText"], [class*="product-price-value"], [data-pl="product-price"]'
            )?.textContent || ""
          )
        );
        const hasWinData = Boolean(
          window.runParams || window._d_c_?.DCData
        );
        if (hasWinData || hasPriceText && (hasMobileSkus || hasDesktopSkus) || attempt >= 8 && hasPriceText) {
          break;
        }
        await sleep2(350);
      }
      const metaTitle = document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || document.querySelector("h1")?.textContent?.trim() || (document.title || pageTitle).replace(/\s*-\s*AliExpress.*$/i, "").trim();
      const win = window;
      const unsafeWin = typeof globalThis.unsafeWindow !== "undefined" ? globalThis.unsafeWindow : null;
      const parseRunParamsFromScripts = () => {
        const scripts = Array.from(document.querySelectorAll("script"));
        for (const sc of scripts) {
          const src = sc.textContent || "";
          const m = /window\.runParams\s*=\s*\{/.exec(src);
          if (!m) continue;
          const startIdx = src.indexOf("{", m.index + m[0].length - 1);
          if (startIdx < 0) continue;
          let depth = 0;
          let inStr = false;
          let escChar = false;
          for (let i = startIdx; i < Math.min(src.length, startIdx + 7e5); i++) {
            const ch = src[i];
            if (inStr) {
              if (escChar) escChar = false;
              else if (ch === "\\") escChar = true;
              else if (ch === '"') inStr = false;
              continue;
            }
            if (ch === '"') inStr = true;
            else if (ch === "{") depth++;
            else if (ch === "}") {
              depth--;
              if (depth === 0) {
                try {
                  return JSON.parse(src.slice(startIdx, i + 1));
                } catch {
                  break;
                }
              }
            }
          }
        }
        return null;
      };
      const extractBalancedArrFromScripts = (keyName) => {
        const scripts = Array.from(document.querySelectorAll("script"));
        const re = new RegExp(`"${keyName}"\\s*:\\s*\\[`);
        for (const sc of scripts) {
          const src = sc.textContent || "";
          const m = re.exec(src);
          if (!m) continue;
          const startIdx = src.indexOf("[", m.index + m[0].length - 1);
          if (startIdx < 0) continue;
          let depth = 0;
          let inStr = false;
          let escChar = false;
          for (let i = startIdx; i < Math.min(src.length, startIdx + 6e5); i++) {
            const ch = src[i];
            if (inStr) {
              if (escChar) escChar = false;
              else if (ch === "\\") escChar = true;
              else if (ch === '"') inStr = false;
              continue;
            }
            if (ch === '"') inStr = true;
            else if (ch === "[") depth++;
            else if (ch === "]") {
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
      const dcData = win._d_c_?.DCData ?? null;
      const rawRunParams = win.runParams ?? dcData ?? win.__INIT_DATA__ ?? unsafeWin?.runParams ?? parseRunParamsFromScripts() ?? null;
      const data = rawRunParams && typeof rawRunParams.data === "object" && rawRunParams.data ? rawRunParams.data : rawRunParams;
      const directProps = extractBalancedArrFromScripts("productSKUPropertyList");
      const directPrices = extractBalancedArrFromScripts("skuPriceList");
      if (data || directPrices) {
        const productInfo = data?.productInfoComponent ?? data?.titleModule ?? {};
        const skuComp = data?.skuComponent ?? data?.skuModule ?? {};
        const priceComp = data?.priceComponent ?? data?.priceModule ?? {};
        const shipComp = data?.shippingComponent ?? data?.shippingModule ?? {};
        const title2 = typeof productInfo.subject === "string" && productInfo.subject.trim() || typeof data?.subject === "string" && data.subject.trim() || metaTitle;
        const propList = skuComp.productSKUPropertyList ?? directProps ?? [];
        const priceList = priceComp.skuPriceList ?? skuComp.skuPriceList ?? directPrices ?? [];
        const propMap = /* @__PURE__ */ new Map();
        for (const prop of propList) {
          const propName = prop.skuPropertyName?.trim() || "Option";
          for (const val of prop.skuPropertyValues ?? []) {
            const valueName = val.propertyValueDisplayName?.trim() || val.propertyValueName?.trim() || val.skuPropertyTips?.trim() || "";
            if (!valueName) continue;
            if (val.propertyValueId !== void 0) {
              propMap.set(String(val.propertyValueId), { propName, valueName });
            }
            if (val.propertyValueIdLong !== void 0) {
              propMap.set(String(val.propertyValueIdLong), { propName, valueName });
            }
            if (prop.skuPropertyId !== void 0 && val.propertyValueId !== void 0) {
              propMap.set(`${prop.skuPropertyId}:${val.propertyValueId}`, { propName, valueName });
            }
          }
        }
        let shippingPrice = null;
        let shippingNote;
        const shipJson = JSON.stringify(shipComp);
        if (/free\s+shipping/i.test(shipJson)) {
          shippingPrice = 0;
          shippingNote = "Free shipping";
        } else {
          const feeMatch = shipJson.match(/"(?:freightAmount|shippingFee|amount)"\s*:\s*\{[^}]*"value"\s*:\s*([0-9.]+)/i);
          if (feeMatch) shippingPrice = parsePrice(feeMatch[1]);
        }
        const variants = [];
        for (let i = 0; i < priceList.length; i++) {
          const entry = priceList[i];
          const skuVal = entry.skuVal;
          if (!skuVal) continue;
          const price = parsePrice(skuVal.skuActivityAmount?.value) ?? parsePrice(skuVal.actSkuCalPrice) ?? parsePrice(skuVal.skuActivityAmount?.formatedAmount) ?? parsePrice(skuVal.skuAmount?.value) ?? parsePrice(skuVal.skuCalPrice) ?? parsePrice(skuVal.skuAmount?.formatedAmount);
          const currency = skuVal.skuActivityAmount?.currency || skuVal.skuAmount?.currency || "USD";
          const qty = skuVal.availQuantity ?? skuVal.inventory;
          const inStock2 = entry.salable !== false && (typeof qty === "number" ? qty > 0 : true);
          const attrs = {};
          const labelParts = [];
          if (entry.skuAttr) {
            for (const seg of entry.skuAttr.split(";")) {
              const [pair, hashLabel] = seg.split("#");
              const mapped = propMap.get(pair) ?? propMap.get(pair.split(":")[1] || "");
              const cleanHash = hashLabel?.trim();
              if (mapped) {
                attrs[mapped.propName] = cleanHash || mapped.valueName;
                labelParts.push(`${mapped.propName}: ${cleanHash || mapped.valueName}`);
              } else if (cleanHash) {
                labelParts.push(cleanHash);
              }
            }
          } else if (entry.skuPropIds) {
            for (const idPart of entry.skuPropIds.split(",")) {
              const mapped = propMap.get(idPart.trim());
              if (mapped) {
                attrs[mapped.propName] = mapped.valueName;
                labelParts.push(`${mapped.propName}: ${mapped.valueName}`);
              }
            }
          }
          variants.push({
            id: String(entry.skuIdStr || entry.skuId || `ali-${i}`),
            label: labelParts.length > 0 ? labelParts.join(" | ") : `SKU ${i + 1}`,
            attributes: attrs,
            price,
            currency,
            shippingPrice,
            inStock: inStock2
          });
        }
        if (variants.length > 0) {
          const inStockPrices = variants.filter((v) => v.inStock && v.price !== null).map((v) => v.price);
          return {
            url,
            finalUrl: url,
            store: "AliExpress",
            extractor: "aliexpress",
            status: "ok",
            title: title2,
            description: title2,
            basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : null,
            currency: variants[0]?.currency || "USD",
            shippingPrice,
            shippingNote,
            condition: detectCondition(title2),
            isAuction: false,
            inStock: variants.some((v) => v.inStock),
            variants,
            extractedAt: now
          };
        }
      }
      const readAliPrice = () => {
        const sel = '[class*="priceWrap--"], [class*="price--currentPriceText"], [class*="product-price-value"], [data-pl="product-price"], [class*="price-default--current"]';
        const el = document.querySelector(sel);
        return parsePrice(el?.textContent || "");
      };
      const readAliShipping = () => {
        const txt = document.querySelector('[class*="dynamic-shipping"], [class*="shipping--"]')?.textContent || (document.body?.innerText || "").slice(0, 2500);
        if (/free\s+shipping/i.test(txt)) return { price: 0, note: "Free shipping" };
        const m = txt.match(/\+\s*\$\s?\d+(?:\.\d{1,2})?\s*shipping/i) || txt.match(/\$\s?\d+(?:\.\d{1,2})?/);
        return { price: m ? parsePrice(m[0]) : null, note: txt.trim().slice(0, 60) || void 0 };
      };
      const readSelectedSkuHeader = () => {
        const headers = Array.from(
          document.querySelectorAll(
            '[class*="skuValue--"], [class*="sku-item--title"], [class*="sku-header"], [class*="sku-property-text"]'
          )
        ).map((el) => (el.textContent || "").replace(/^[:\s]+/, "").replace(/\s+/g, " ").trim()).filter((t) => t.length > 0 && t.length < 120 && !/^ships?\s+from/i.test(t));
        return headers.join(" | ");
      };
      const mobileSkuEls = Array.from(
        document.querySelectorAll('[class*="skus--"] > *')
      ).filter((el) => {
        const txt = (el.textContent || "").trim();
        return txt.length > 0 || Boolean(el.querySelector("img"));
      });
      const desktopSkuEls = Array.from(
        document.querySelectorAll(
          '[class*="sku-item--text"], [class*="sku-item--image"], [data-sku-col]'
        )
      ).filter((el) => {
        const groupText = el.closest('[class*="sku-item--property"]')?.querySelector('[class*="sku-item--title"]')?.textContent || "";
        return !/^ships?\s+from|^plug\s+type/i.test(groupText.trim());
      });
      const skuEls = (mobileSkuEls.length > 0 ? mobileSkuEls : desktopSkuEls).slice(0, 18);
      const shipInfo = readAliShipping();
      const domVariants = [];
      for (let i = 0; i < skuEls.length; i++) {
        const el = skuEls[i];
        const cls = String(el.className || "");
        const disabled = /disabled|soldout/i.test(cls) || el.getAttribute("aria-disabled") === "true";
        if (!disabled) {
          el.click();
          await sleep2(300);
        }
        const rawLabel = el.getAttribute("title")?.trim() || el.querySelector("img")?.getAttribute("alt")?.trim() || (el.textContent || "").replace(/\s+/g, " ").trim() || "";
        const headerLabel = !disabled ? readSelectedSkuHeader() : "";
        const label = rawLabel.length >= 2 ? rawLabel : headerLabel || `Option ${i + 1}`;
        const price = readAliPrice();
        domVariants.push({
          id: `ali-dom-${i}`,
          label,
          attributes: {},
          price,
          currency: "USD",
          shippingPrice: shipInfo.price,
          inStock: !disabled
        });
      }
      const basePrice = domVariants.find((v) => v.inStock && v.price !== null)?.price ?? readAliPrice();
      return {
        url,
        finalUrl: url,
        store: "AliExpress",
        extractor: "aliexpress",
        status: basePrice !== null || domVariants.length > 0 ? "ok" : "error",
        blockReason: basePrice === null && domVariants.length === 0 ? "Could not detect AliExpress price or SKU options on page." : void 0,
        title: metaTitle,
        description: metaTitle,
        basePrice,
        currency: "USD",
        shippingPrice: shipInfo.price,
        shippingNote: shipInfo.note,
        condition: detectCondition(metaTitle),
        isAuction: false,
        inStock: domVariants.length > 0 ? domVariants.some((v) => v.inStock) : true,
        variants: domVariants,
        extractedAt: now
      };
    }
    if (host === "ebay.com" || host.endsWith(".ebay.com") || host.includes(".ebay.")) {
      const title2 = document.querySelector("h1.x-item-title__mainTitle span")?.textContent?.trim() || document.querySelector("h1.x-item-title__mainTitle")?.textContent?.trim() || document.querySelector("h1#itemTitle")?.textContent?.replace(/^Details about\s+/i, "").trim() || pageTitle.replace(/\s*\|\s*eBay$/i, "").trim();
      const condText = document.querySelector(".x-item-condition-text .ux-textspans")?.textContent?.trim() || document.querySelector('[data-testid="x-item-condition-text"]')?.textContent?.trim() || "";
      const condition = detectCondition(condText || title2);
      const hasBid = Boolean(document.querySelector('[data-testid="x-bid-action"], #bidBtn_btn')) || /\bPlace\s+bid\b/i.test(document.querySelector(".x-bid-action")?.textContent || "");
      const hasBin = Boolean(document.querySelector('[data-testid="x-bin-action"], #binBtn_btn')) || /\bBuy\s+It\s+Now\b/i.test(document.querySelector(".x-bin-action")?.textContent || "");
      const isAuction = hasBid && !hasBin;
      const readEbayPrice = () => {
        const txt = document.querySelector('[data-testid="x-bin-price"] .ux-textspans')?.textContent?.trim() || document.querySelector(".x-price-primary .ux-textspans")?.textContent?.trim() || document.querySelector("#prcIsum")?.textContent?.trim() || "";
        return parsePrice(txt);
      };
      const shipText = document.querySelector(".ux-labels-values--shipping .ux-labels-values__values")?.textContent?.replace(/\s+/g, " ").trim() || document.querySelector('[data-testid="x-shipping-cost"]')?.textContent?.trim() || "";
      let shippingPrice = null;
      let shippingNote;
      if (/\bfree\b/i.test(shipText)) {
        shippingPrice = 0;
        shippingNote = "Free shipping";
      } else if (shipText) {
        shippingPrice = parsePrice(shipText);
        shippingNote = shipText.slice(0, 70);
      }
      const endedOrOut = /\bthis listing has ended\b|\bout of stock\b|\bitem was sold\b/i.test(lowerBody);
      const variants = [];
      const extractBalanced = (source, markerRegex, openChar, closeChar) => {
        const m = markerRegex.exec(source);
        if (!m) return null;
        const startIdx = source.indexOf(openChar, m.index + m[0].length - 1);
        if (startIdx < 0) return null;
        let depth = 0;
        let inStr = false;
        let esc2 = false;
        let endIdx = -1;
        for (let i = startIdx; i < Math.min(source.length, startIdx + 8e5); i++) {
          const ch = source[i];
          if (inStr) {
            if (esc2) esc2 = false;
            else if (ch === "\\") esc2 = true;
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
      const extractEbayPriceNode = (node) => {
        if (node === null || node === void 0) return null;
        if (typeof node === "number" || typeof node === "string") return parsePrice(node);
        if (typeof node !== "object") return null;
        const rec = node;
        if (rec.value !== void 0) {
          const p = extractEbayPriceNode(rec.value);
          if (p !== null) return p;
        }
        if (Array.isArray(rec.textSpans)) {
          const joined = rec.textSpans.map((s) => s && typeof s === "object" ? String(s.text ?? "") : "").join(" ").trim();
          const p = parsePrice(joined);
          if (p !== null) return p;
        }
        for (const k of ["displayPrice", "convertedFromValue", "amount", "price", "rawValue"]) {
          if (rec[k] !== void 0) {
            const p = extractEbayPriceNode(rec[k]);
            if (p !== null) return p;
          }
        }
        return null;
      };
      const scriptTexts = Array.from(document.querySelectorAll("script")).map((s) => s.textContent || "").filter((t) => t.length > 30);
      let hasMskuScriptMarker = false;
      for (const st of scriptTexts) {
        if (!st.includes("variationsMap") && !st.includes("itemVariationsMap") && !st.includes("variationCombinations")) {
          continue;
        }
        hasMskuScriptMarker = true;
        const mskuObj = extractBalanced(
          st,
          /"(?:MSKU|msku|itmVarModel|itmVarModelV2)"\s*:\s*\{/,
          "{",
          "}"
        );
        const variationsMap = mskuObj?.variationsMap ?? mskuObj?.itemVariationsMap ?? extractBalanced(st, /"(?:variationsMap|itemVariationsMap)"\s*:\s*\{/, "{", "}");
        if (!variationsMap || Object.keys(variationsMap).length === 0) continue;
        const menuItemMap = mskuObj?.menuItemMap ?? extractBalanced(st, /"menuItemMap"\s*:\s*\{/, "{", "}") ?? {};
        const variationCombinations = mskuObj?.variationCombinations ?? extractBalanced(st, /"variationCombinations"\s*:\s*\{/, "{", "}") ?? {};
        const selectMenus = (Array.isArray(mskuObj?.selectMenus) ? mskuObj.selectMenus : null) ?? (Array.isArray(mskuObj?.menuModels) ? mskuObj.menuModels : null) ?? extractBalanced(st, /"(?:selectMenus|menuModels)"\s*:\s*\[/, "[", "]") ?? [];
        const menuNameByIdx = [];
        const menuNameByMenuId = /* @__PURE__ */ new Map();
        const menuNameByItemId = /* @__PURE__ */ new Map();
        selectMenus.forEach((rawMenu, idx) => {
          if (!rawMenu || typeof rawMenu !== "object") return;
          const m = rawMenu;
          const name = typeof m.displayLabel === "string" && m.displayLabel.trim() || typeof m.displayName === "string" && m.displayName.trim() || typeof m.name === "string" && m.name.trim() || typeof m.label === "string" && m.label.trim() || `Option ${idx + 1}`;
          menuNameByIdx[idx] = name;
          if (m.menuId !== void 0) menuNameByMenuId.set(String(m.menuId), name);
          if (Array.isArray(m.menuItemIds)) {
            for (const id of m.menuItemIds) menuNameByItemId.set(String(id), name);
          }
        });
        const itemLabelById = /* @__PURE__ */ new Map();
        const attrsByVarId = /* @__PURE__ */ new Map();
        const addVarAttr = (varId, key, val) => {
          if (!val.trim()) return;
          const cur = attrsByVarId.get(varId) ?? {};
          cur[key] = val.trim();
          attrsByVarId.set(varId, cur);
        };
        for (const [itemId, rawItem] of Object.entries(menuItemMap)) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const textSpans = rawItem.label?.textSpans;
          const spanText = Array.isArray(textSpans) ? textSpans.map(
            (s) => s && typeof s === "object" ? String(s.text ?? "") : ""
          ).join(" ").trim() : "";
          const displayName = typeof rawItem.displayName === "string" && rawItem.displayName.trim() || typeof rawItem.valueName === "string" && rawItem.valueName.trim() || typeof rawItem.name === "string" && rawItem.name.trim() || spanText || "";
          if (!displayName) continue;
          itemLabelById.set(itemId, displayName);
          const menuKey = menuNameByItemId.get(itemId) || (rawItem.menuId !== void 0 ? menuNameByMenuId.get(String(rawItem.menuId)) : void 0) || (itemId.includes("_") ? menuNameByMenuId.get(itemId.split("_")[0]) : void 0) || "Option";
          if (Array.isArray(rawItem.matchingVariationIds)) {
            for (const rawVid of rawItem.matchingVariationIds) {
              addVarAttr(String(rawVid), menuKey, displayName);
            }
          }
        }
        for (const [comboKey, rawVarId] of Object.entries(variationCombinations)) {
          const varId = String(rawVarId);
          let parts = comboKey.split(/[:;,]/).filter(Boolean);
          if (parts.length === 1 && comboKey.includes("_") && !itemLabelById.has(comboKey)) {
            parts = comboKey.split("_").filter(Boolean);
          }
          parts.forEach((partId, idx) => {
            const val = itemLabelById.get(partId);
            if (!val) return;
            const key = menuNameByItemId.get(partId) || (partId.includes("_") ? menuNameByMenuId.get(partId.split("_")[0]) : void 0) || menuNameByIdx[idx] || `Option ${idx + 1}`;
            addVarAttr(varId, key, val);
          });
        }
        for (const [varId, info] of Object.entries(variationsMap)) {
          if (!info || typeof info !== "object") continue;
          const attrs = { ...attrsByVarId.get(varId) ?? {} };
          const traits = info.traitValuesMap ?? {};
          for (const [k, rawVal] of Object.entries(traits)) {
            const strVal = String(rawVal);
            attrs[k] = itemLabelById.get(strVal) ?? strVal;
          }
          const binModel = info.binModel;
          const price = extractEbayPriceNode(binModel?.price) ?? extractEbayPriceNode(info.displayPrice) ?? extractEbayPriceNode(info.price) ?? extractEbayPriceNode(info.priceModel?.price) ?? extractEbayPriceNode(info.convertedFromValue) ?? extractEbayPriceNode(info.buyItNowPrice);
          const qtyNode = info.quantity;
          let inStock2 = true;
          if (info.outOfStock === true || info.inStock === false) inStock2 = false;
          if (/out_of_stock|sold_out/i.test(String(info.stockState ?? info.availabilityStatus ?? ""))) {
            inStock2 = false;
          }
          if (info.quantityAvailable !== void 0 && Number(info.quantityAvailable) <= 0) {
            inStock2 = false;
          }
          if (typeof qtyNode === "number" && qtyNode <= 0) {
            inStock2 = false;
          } else if (qtyNode && typeof qtyNode === "object") {
            if (qtyNode.outOfStock === true) inStock2 = false;
            if (qtyNode.available !== void 0 && Number(qtyNode.available) <= 0) inStock2 = false;
            if (Array.isArray(qtyNode.textSpans) && /out of stock|0 available|sold out/i.test(JSON.stringify(qtyNode.textSpans))) {
              inStock2 = false;
            }
          }
          const label = Object.entries(attrs).map(([k, v]) => `${k}: ${v}`).join(" | ");
          variants.push({
            id: varId,
            label: label || `Option ${varId}`,
            attributes: attrs,
            price,
            currency: "USD",
            shippingPrice,
            inStock: inStock2
          });
        }
        if (variants.length > 0) break;
      }
      const evoBoxes = Array.from(
        document.querySelectorAll(
          '[data-testid="x-msku-evo"] .x-msku__box-cont, .x-msku-evo .x-msku__box-cont, .vim.x-msku .x-msku__box-cont, .x-msku__box-cont'
        )
      ).filter(
        (box) => Boolean(box.querySelector('button.listbox-button__control, button[aria-haspopup="listbox"], [role="option"], .listbox__option'))
      );
      const legacySelects = Array.from(
        document.querySelectorAll('select.x-msku__select-box, select[id^="msku-sel-"]')
      );
      const hasMultiVariationUi = hasMskuScriptMarker || evoBoxes.length > 0 || legacySelects.length > 0 || Boolean(document.querySelector('[data-testid="x-msku-evo"], .x-msku-evo, .vim.x-msku'));
      const MAX_DOM_COMBOS = 28;
      const isPlaceholderOption = (txt) => !txt || /^(?:-\s*)?select(?:\s*-)?$/i.test(txt.trim());
      if (variants.length === 0 && evoBoxes.length > 0) {
        const getBoxName = (box, idx) => {
          const lbl = box.querySelector(".x-msku__label-text, .btn__label, label")?.textContent?.trim() || box.querySelector("button")?.getAttribute("aria-label")?.split(":")[0]?.trim() || `Option ${idx + 1}`;
          return lbl.replace(/[:\s]+$/, "") || `Option ${idx + 1}`;
        };
        const readBoxOptions = async (box) => {
          let opts = Array.from(
            box.querySelectorAll('[role="option"], .listbox__option')
          );
          const btn = box.querySelector(
            'button.listbox-button__control, button[aria-haspopup="listbox"]'
          );
          if (btn && (opts.length === 0 || btn.getAttribute("aria-expanded") !== "true")) {
            btn.click();
            await sleep2(160);
            opts = Array.from(
              box.querySelectorAll('[role="option"], .listbox__option')
            );
          }
          return opts.filter((o) => {
            const t = (o.getAttribute("data-sku-value-name") || o.textContent || "").replace(/\s+/g, " ").trim();
            return !isPlaceholderOption(t);
          });
        };
        let comboCount = 0;
        const walkEvoMenus = async (menuIdx, chosenAttrs) => {
          if (comboCount >= MAX_DOM_COMBOS || menuIdx >= evoBoxes.length) return;
          const box = evoBoxes[menuIdx];
          const menuName = getBoxName(box, menuIdx);
          const rawOpts = await readBoxOptions(box);
          const maxPerLevel = evoBoxes.length >= 3 ? 4 : evoBoxes.length === 2 ? 6 : 16;
          for (let i = 0; i < Math.min(rawOpts.length, maxPerLevel); i++) {
            if (comboCount >= MAX_DOM_COMBOS) break;
            const freshOpts = await readBoxOptions(box);
            const optEl = freshOpts[i];
            if (!optEl) continue;
            const rawText = (optEl.getAttribute("data-sku-value-name") || optEl.textContent || "").replace(/\s+/g, " ").trim();
            const oos = optEl.getAttribute("aria-disabled") === "true" || optEl.classList.contains("listbox__option--disabled") || /out of stock|sold out|not available/i.test(rawText);
            const cleanVal = rawText.replace(/\s*[\[(]?(?:out of stock|sold out|not available)[\])]?/gi, "").trim();
            if (!cleanVal) continue;
            const nextAttrs = { ...chosenAttrs, [menuName]: cleanVal };
            if (oos) {
              if (menuIdx === evoBoxes.length - 1) {
                comboCount++;
                variants.push({
                  id: `ebay-evo-${comboCount}`,
                  label: Object.entries(nextAttrs).map(([k, v]) => `${k}: ${v}`).join(" | "),
                  attributes: nextAttrs,
                  price: null,
                  currency: "USD",
                  shippingPrice,
                  inStock: false
                });
              }
              continue;
            }
            optEl.click();
            await sleep2(240);
            if (menuIdx === evoBoxes.length - 1) {
              comboCount++;
              variants.push({
                id: `ebay-evo-${comboCount}`,
                label: Object.entries(nextAttrs).map(([k, v]) => `${k}: ${v}`).join(" | "),
                attributes: nextAttrs,
                price: readEbayPrice(),
                currency: "USD",
                shippingPrice,
                inStock: true
              });
            } else {
              await walkEvoMenus(menuIdx + 1, nextAttrs);
            }
          }
        };
        await walkEvoMenus(0, {});
      } else if (variants.length === 0 && legacySelects.length > 0) {
        let comboCount = 0;
        const walkSelects = async (selIdx, chosenAttrs) => {
          if (comboCount >= MAX_DOM_COMBOS || selIdx >= legacySelects.length) return;
          const sel = legacySelects[selIdx];
          const menuName = document.querySelector(`label[for="${sel.id}"]`)?.textContent?.replace(/[:\s]+$/, "").trim() || sel.getAttribute("name") || `Option ${selIdx + 1}`;
          const maxPerLevel = legacySelects.length >= 3 ? 4 : legacySelects.length === 2 ? 6 : 16;
          const opts = Array.from(sel.options).filter((o) => o.value && o.value !== "-1" && !isPlaceholderOption(o.text)).slice(0, maxPerLevel);
          for (const opt of opts) {
            if (comboCount >= MAX_DOM_COMBOS) break;
            const oos = opt.disabled || /out of stock|sold out|not available/i.test(opt.text);
            const cleanVal = opt.text.replace(/\s*[\[(]?(?:out of stock|sold out|not available)[\])]?/gi, "").trim();
            const nextAttrs = { ...chosenAttrs, [menuName]: cleanVal };
            if (oos) {
              if (selIdx === legacySelects.length - 1) {
                comboCount++;
                variants.push({
                  id: `ebay-sel-${comboCount}`,
                  label: Object.entries(nextAttrs).map(([k, v]) => `${k}: ${v}`).join(" | "),
                  attributes: nextAttrs,
                  price: null,
                  currency: "USD",
                  shippingPrice,
                  inStock: false
                });
              }
              continue;
            }
            sel.value = opt.value;
            sel.dispatchEvent(new Event("change", { bubbles: true }));
            await sleep2(260);
            if (selIdx === legacySelects.length - 1) {
              comboCount++;
              variants.push({
                id: `ebay-sel-${comboCount}`,
                label: Object.entries(nextAttrs).map(([k, v]) => `${k}: ${v}`).join(" | "),
                attributes: nextAttrs,
                price: readEbayPrice(),
                currency: "USD",
                shippingPrice,
                inStock: true
              });
            } else {
              await walkSelects(selIdx + 1, nextAttrs);
            }
          }
        };
        await walkSelects(0, {});
      }
      const ebaySpecsText = Array.from(
        document.querySelectorAll(
          '.ux-layout-section-evo__item--table-view .ux-labels-values, #viTabs_0_is tr, [data-testid="ux-layout-section-evo"] .ux-labels-values'
        )
      ).map((el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ").slice(0, 2e3);
      if (hasMultiVariationUi && variants.length === 0) {
        return {
          url,
          finalUrl: url,
          store: "eBay",
          extractor: "ebay",
          status: "error",
          blockReason: "eBay multi-variation listing detected, but option pricing could not be read.",
          title: title2,
          description: document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || title2,
          specsText: ebaySpecsText || void 0,
          basePrice: null,
          currency: "USD",
          shippingPrice,
          shippingNote,
          condition,
          isAuction,
          inStock: !endedOrOut,
          variants: [],
          extractedAt: now
        };
      }
      const basePrice = readEbayPrice();
      return {
        url,
        finalUrl: url,
        store: "eBay",
        extractor: "ebay",
        status: "ok",
        title: title2,
        description: document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || title2,
        specsText: ebaySpecsText || void 0,
        basePrice,
        currency: "USD",
        shippingPrice,
        shippingNote,
        condition,
        isAuction,
        inStock: variants.length > 0 ? variants.some((v) => v.inStock) && !endedOrOut : !endedOrOut,
        variants,
        extractedAt: now
      };
    }
    if (host === "facebook.com" || host.endsWith(".facebook.com")) {
      const itemIdMatch = url.match(/\/marketplace\/item\/(\d+)/i);
      const currentItemId = itemIdMatch?.[1] || "";
      const isGenericFbHeading = (t) => !t || /^(?:marketplace|facebook|notifications|chats|messenger|filters|categories|browse all|today'?s picks|results|search results|buying|selling|menu|account|log in|sign up|create new listing)$/i.test(
        t.trim()
      );
      const readRelayListingData = () => {
        const scripts = Array.from(
          document.querySelectorAll('script[type="application/json"]')
        );
        let fallbackHit = null;
        const walk = (node, depth) => {
          if (!node || typeof node !== "object" || depth > 22) return null;
          if (Array.isArray(node)) {
            for (const item of node) {
              const found = walk(item, depth + 1);
              if (found) return found;
            }
            return null;
          }
          const rec = node;
          const rawTitle = rec.marketplace_listing_title;
          if (typeof rawTitle === "string" && rawTitle.trim()) {
            const recId = String(rec.id ?? rec.listing_id ?? "");
            const lp = rec.listing_price;
            const fp = rec.formatted_price;
            const rd = rec.redacted_description;
            const candidate = {
              title: rawTitle.trim(),
              price: parsePrice(lp?.amount) ?? parsePrice(lp?.formatted_amount) ?? parsePrice(fp?.text) ?? null,
              description: typeof rd?.text === "string" ? rd.text.trim() : void 0,
              isSold: rec.is_sold === true,
              isPending: rec.is_pending === true,
              condition: typeof rec.condition === "string" ? rec.condition : typeof rec.attribute_data === "string" ? rec.attribute_data : void 0
            };
            if (currentItemId && recId === currentItemId) {
              return candidate;
            }
            if (!fallbackHit) fallbackHit = candidate;
          }
          for (const val of Object.values(rec)) {
            if (val && typeof val === "object") {
              const found = walk(val, depth + 1);
              if (found) return found;
            }
          }
          return null;
        };
        for (const sc of scripts) {
          const txt = sc.textContent || "";
          if (!txt.includes("marketplace_listing_title")) continue;
          try {
            const parsed = JSON.parse(txt);
            const exact = walk(parsed, 0);
            if (exact) return exact;
          } catch {
          }
        }
        return fallbackHit;
      };
      let relayData = readRelayListingData();
      for (let attempt = 0; attempt < 12; attempt++) {
        const hasHeading = Array.from(document.querySelectorAll("h1")).some((el) => {
          const t = (el.textContent || "").replace(/\s+/g, " ").trim();
          return t.length >= 3 && !isGenericFbHeading(t);
        });
        const bodyNow = (document.body?.innerText || "").slice(0, 8e3);
        const hasPriceOrStatus = /(?:US\s*\$|\$)\s*\d|\bfree\b|\bsold\b|\bisn'?t available\b/i.test(bodyNow);
        if (hasHeading && hasPriceOrStatus || relayData?.title && relayData?.price !== null && relayData?.price !== void 0) {
          break;
        }
        await sleep2(350);
        if (!relayData) relayData = readRelayListingData();
      }
      const allRealH1s = Array.from(document.querySelectorAll("h1")).filter((el) => {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        return t.length >= 3 && !isGenericFbHeading(t);
      });
      const listingH1 = allRealH1s[0] || null;
      const h1Dialog = listingH1?.closest('[role="dialog"]') || null;
      const h1Main = listingH1?.closest('[role="main"]') || null;
      const main = h1Dialog || h1Main || document.querySelector('[role="main"]') || document.body;
      const seeMoreBtn = Array.from(main.querySelectorAll('div[role="button"], span')).find(
        (el) => /^see\s+more$/i.test((el.textContent || "").trim())
      );
      if (seeMoreBtn) {
        seeMoreBtn.click();
        await sleep2(250);
      }
      const mainText = (main.innerText || "").slice(0, 2e4);
      const lines = mainText.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
      const cleanPageTitle = (document.title || pageTitle).replace(/^\(\d+\)\s*/, "").replace(/^Marketplace\s*[-–—]\s*/i, "").replace(/\s*\|\s*Facebook$/i, "").trim();
      const ogTitle = (document.querySelector('meta[property="og:title"]')?.getAttribute("content") || "").replace(/^Marketplace\s*[-–—]\s*/i, "").replace(/\s*\|\s*Facebook$/i, "").trim();
      const h1Text = listingH1 ? (listingH1.textContent || "").replace(/\s+/g, " ").trim() : "";
      const title2 = relayData?.title || h1Text || (!isGenericFbHeading(ogTitle) ? ogTitle : "") || (!isGenericFbHeading(cleanPageTitle) ? cleanPageTitle : "") || lines.find(
        (l) => l.length >= 5 && !isGenericFbHeading(l) && !/^(?:US\s*)?\$[\d,]+/i.test(l) && !/^free$/i.test(l)
      ) || "";
      const titleLineIdx = title2 ? lines.findIndex((l) => l.toLowerCase().includes(title2.toLowerCase().slice(0, 24))) : -1;
      const priceSearchWindow = titleLineIdx >= 0 ? lines.slice(Math.max(0, titleLineIdx - 4), titleLineIdx + 20) : lines.slice(0, 60);
      let basePrice = relayData?.price !== void 0 ? relayData.price : null;
      if (basePrice === null) {
        for (const line of priceSearchWindow) {
          if (/^free$/i.test(line)) {
            basePrice = 0;
            break;
          }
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
        const h1BlockText = (listingH1?.parentElement?.parentElement?.innerText || mainText.slice(0, 4e3)).slice(0, 4e3);
        const m = h1BlockText.match(/(?:(?:US|CA|AU)\s*)?\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/i);
        if (m) basePrice = parsePrice(m[1]);
      }
      const detailsWindowText = titleLineIdx >= 0 ? lines.slice(titleLineIdx, titleLineIdx + 60).join("\n") : mainText.slice(0, 4e3);
      let shippingPrice = null;
      let shippingNote;
      if (/free\s+shipping/i.test(detailsWindowText)) {
        shippingPrice = 0;
        shippingNote = "Free shipping";
      } else {
        const shipMatch = detailsWindowText.match(
          /(?:\+|shipping[:\s]+)\$?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i
        );
        if (shipMatch) {
          shippingPrice = parsePrice(shipMatch[1]);
          shippingNote = `+$${shipMatch[1]} shipping`;
        } else if (/local\s+pickup|pickup\s+only|door\s+pickup/i.test(detailsWindowText)) {
          shippingPrice = 0;
          shippingNote = "Local pickup";
        }
      }
      let condLine = relayData?.condition || "";
      if (!condLine) {
        const condIdx = lines.findIndex((l) => /^condition$/i.test(l));
        if (condIdx >= 0 && lines[condIdx + 1]) {
          condLine = lines[condIdx + 1];
        }
      }
      const descStartIdx = lines.findIndex((l) => /^(?:details|description)$/i.test(l));
      const domDescription = descStartIdx >= 0 ? lines.slice(descStartIdx + 1, descStartIdx + 40).join(" ").slice(0, 2e3) : (titleLineIdx >= 0 ? lines.slice(titleLineIdx, titleLineIdx + 40) : lines.slice(0, 40)).join(" ").slice(0, 2e3);
      const description = relayData?.description ? `${relayData.description} ${domDescription}`.slice(0, 2200) : domDescription;
      const unavailable = Boolean(relayData?.isSold || relayData?.isPending) || /\bthis\s+listing\s+isn'?t\s+available\b|\bmarked\s+as\s+sold\b|\bout\s+of\s+stock\b/i.test(
        detailsWindowText
      ) || priceSearchWindow.some((l) => /^(?:sold|pending)$/i.test(l));
      return {
        url,
        finalUrl: url,
        store: "Facebook Marketplace",
        extractor: "facebook",
        status: "ok",
        title: title2,
        description,
        specsText: condLine ? `Condition: ${condLine}` : void 0,
        basePrice,
        currency: "USD",
        shippingPrice,
        shippingNote,
        condition: detectCondition(`${condLine} ${title2}`),
        isAuction: false,
        inStock: !unavailable,
        variants: [],
        extractedAt: now
      };
    }
    if (host === "mercari.com" || host.endsWith(".mercari.com")) {
      const title2 = document.querySelector('h1[data-testid="ItemName"], [data-testid="ItemName"]')?.textContent?.trim() || document.querySelector("h1")?.textContent?.trim() || document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.replace(/\s*\|\s*Mercari$/i, "").trim() || pageTitle.replace(/\s*\|\s*Mercari$/i, "").trim();
      const priceText = document.querySelector('[data-testid="ItemPrice"], [data-testid="ProductPrice"]')?.textContent?.trim() || document.querySelector('meta[property="product:price:amount"]')?.getAttribute("content") || "";
      let basePrice = parsePrice(priceText);
      if (basePrice === null) {
        const m = bodyText.slice(0, 1500).match(/\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/);
        if (m) basePrice = parsePrice(m[1]);
      }
      const shipText = document.querySelector('[data-testid="ItemShipping"], [data-testid="ShippingCost"], [class*="Shipping" i]')?.textContent?.replace(/\s+/g, " ").trim() || "";
      let shippingPrice = null;
      let shippingNote;
      if (/free/i.test(shipText) || /free\s+shipping/i.test(bodyText.slice(0, 2e3))) {
        shippingPrice = 0;
        shippingNote = "Free shipping";
      } else if (shipText) {
        shippingPrice = parsePrice(shipText);
        shippingNote = shipText.slice(0, 70);
      } else {
        const sm = bodyText.slice(0, 2e3).match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i);
        if (sm) {
          shippingPrice = parsePrice(sm[1]);
          shippingNote = `+$${sm[1]} shipping`;
        }
      }
      const condText = document.querySelector('[data-testid="ItemDetailsCondition"], [data-testid="ItemCondition"]')?.textContent?.trim() || "";
      let condition = detectCondition(condText);
      if (condition === "unknown") {
        if (/\blike\s+new\b|\bgood\b|\bfair\b/i.test(condText)) condition = "used";
        else if (/\bpoor\b/i.test(condText)) condition = "for_parts";
        else condition = detectCondition(title2);
      }
      const description = document.querySelector('[data-testid="ItemDescription"]')?.textContent?.replace(/\s+/g, " ").trim() || document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || title2;
      const specSelectors = [
        '[data-testid="ItemDetails"]',
        '[data-testid="ItemDetailsAttributes"]',
        '[data-testid="ItemAttributes"]',
        '[data-testid="ItemDetailsCategory"]',
        '[data-testid="ItemDetailsBrand"]',
        '[data-testid="ItemDetailsModel"]',
        '[data-testid="ItemSpecs"]',
        '[class*="ItemDetails" i]',
        '[class*="SpecTable" i]'
      ];
      const specParts = [];
      const seenSpecChunks = /* @__PURE__ */ new Set();
      for (const sel of specSelectors) {
        document.querySelectorAll(sel).forEach((el) => {
          const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
          if (txt && txt.length <= 1500 && !seenSpecChunks.has(txt)) {
            seenSpecChunks.add(txt);
            specParts.push(txt);
          }
        });
      }
      if (specParts.length === 0) {
        const detailsMatch = bodyText.match(
          /(?:Details|Specifications|Item\s+details|Overview)([\s\S]{10,2000}?)(?:Similar\s+items|More\s+from\s+this\s+seller|Reviews|Questions\s+about|$)/i
        );
        if (detailsMatch?.[1]) {
          specParts.push(detailsMatch[1].replace(/\s+/g, " ").trim());
        }
      }
      const specsText = specParts.join(" | ").slice(0, 2500);
      const isSold = Boolean(document.querySelector('[data-testid="SoldOutBadge"]')) || /\bthis\s+item\s+has\s+sold\b|\bitem\s+is\s+sold\b|\bsold\s+out\b/i.test(bodyText.slice(0, 2500));
      return {
        url,
        finalUrl: url,
        store: "Mercari",
        extractor: "mercari",
        status: "ok",
        title: title2,
        description: description.slice(0, 2e3),
        specsText: specsText || void 0,
        basePrice,
        currency: "USD",
        shippingPrice,
        shippingNote,
        condition,
        isAuction: false,
        inStock: !isSold,
        variants: [],
        extractedAt: now
      };
    }
    if (/\/products\/[^/?#]+/i.test(window.location.pathname)) {
      try {
        const res = await fetch(`${window.location.pathname.replace(/\/$/, "")}.json`, {
          headers: { Accept: "application/json" }
        });
        if (res.ok && (res.headers.get("content-type") || "").includes("json")) {
          const json = await res.json();
          if (json.product?.title) {
            const variants = (json.product.variants ?? []).map((v, idx) => ({
              id: String(v.id ?? `shop-${idx}`),
              label: v.title && v.title !== "Default Title" ? v.title : json.product?.title || `Option ${idx + 1}`,
              attributes: {},
              price: parsePrice(v.price),
              currency: "USD",
              shippingPrice: null,
              inStock: v.available !== false
            }));
            const inStockPrices = variants.filter((v) => v.inStock && v.price !== null).map((v) => v.price);
            return {
              url,
              finalUrl: url,
              store: storeName,
              extractor: "shopify",
              status: "ok",
              title: json.product.title.trim(),
              description: json.product.title.trim(),
              basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : variants[0]?.price ?? null,
              currency: "USD",
              shippingPrice: null,
              condition: detectCondition(json.product.title),
              isAuction: false,
              inStock: inStockPrices.length > 0 || variants.length === 0,
              variants: variants.length > 1 ? variants : [],
              extractedAt: now
            };
          }
        }
      } catch {
      }
    }
    const jsonLdVariants = [];
    let ldTitle = "";
    let ldPrice = null;
    let ldInStock = true;
    let ldCondition = "unknown";
    const ldScripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
    for (const sc of ldScripts) {
      try {
        const parsed = JSON.parse(sc.textContent || "");
        const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== "object") continue;
          if (Array.isArray(node["@graph"])) stack.push(...node["@graph"]);
          const t = node["@type"];
          const isProd = t === "Product" || t === "ProductGroup" || Array.isArray(t) && (t.includes("Product") || t.includes("ProductGroup"));
          if (!isProd) continue;
          if (typeof node.name === "string" && !ldTitle) ldTitle = node.name.trim();
          if (typeof node.itemCondition === "string") {
            const c = detectCondition(node.itemCondition);
            if (c !== "unknown") ldCondition = c;
          }
          if (Array.isArray(node.hasVariant)) {
            node.hasVariant.forEach((v, idx) => {
              const offer2 = Array.isArray(v.offers) ? v.offers[0] : v.offers;
              const p = parsePrice(offer2?.price ?? offer2?.lowPrice);
              const avail = String(offer2?.availability ?? "");
              jsonLdVariants.push({
                id: String(v.sku || `ld-${idx}`),
                label: String(v.name || v.model || `Variant ${idx + 1}`),
                attributes: {},
                price: p,
                currency: String(offer2?.priceCurrency || "USD"),
                shippingPrice: null,
                inStock: !/outofstock|soldout/i.test(avail)
              });
            });
          }
          const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
          if (offer && typeof offer === "object") {
            const p = parsePrice(offer.price ?? offer.lowPrice);
            if (p !== null && ldPrice === null) ldPrice = p;
            if (/outofstock|soldout/i.test(String(offer.availability ?? ""))) ldInStock = false;
          }
        }
      } catch {
      }
    }
    const title = (host.includes("amazon.") ? document.querySelector("#productTitle")?.textContent?.trim() : "") || ldTitle || document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || document.querySelector("h1")?.textContent?.trim() || pageTitle;
    const amazonPrice = host.includes("amazon.") ? parsePrice(
      document.querySelector(".a-price .a-offscreen, #priceblock_ourprice, #corePrice_feature_div .a-offscreen")?.textContent || ""
    ) : null;
    const readSafeGenericDomPrice = () => {
      const els = Array.from(
        document.querySelectorAll(
          '[data-qa="productpage-product-price"], [data-test="product-price"], [class*="product-price"], [class*="sale-price"], .price'
        )
      );
      for (const el of els) {
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!txt || /\/mo\b|per\s+month|monthly|payments?\s+of|affirm|klarna|afterpay/i.test(txt)) {
          continue;
        }
        const p = parsePrice(txt);
        if (p !== null && p > 0) return p;
      }
      return null;
    };
    const domPrice = amazonPrice ?? ldPrice ?? parsePrice(document.querySelector('meta[property="product:price:amount"]')?.getAttribute("content")) ?? parsePrice(document.querySelector('[itemprop="price"]')?.getAttribute("content") || document.querySelector('[itemprop="price"]')?.textContent) ?? readSafeGenericDomPrice();
    const availText = document.querySelector('#availability, [class*="availability"], [class*="stock"]')?.textContent || "";
    const inStock = ldInStock && !/\bout\s+of\s+stock\b|\bcurrently\s+unavailable\b|\bsold\s+out\b/i.test(availText);
    const genericSpecsText = Array.from(
      document.querySelectorAll(
        '#productOverview_feature_div, #feature-bullets, #productDetails_techSpec_section_1, [class*="spec" i] table, [class*="attribute" i] dl'
      )
    ).map((el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ").slice(0, 2e3);
    return {
      url,
      finalUrl: url,
      store: storeName,
      extractor: host.includes("amazon.") ? "amazon" : jsonLdVariants.length > 0 || ldPrice !== null ? "jsonld" : "generic",
      status: "ok",
      title,
      description: document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || title,
      specsText: genericSpecsText || void 0,
      basePrice: domPrice,
      currency: "USD",
      shippingPrice: null,
      condition: ldCondition !== "unknown" ? ldCondition : detectCondition(title),
      isAuction: false,
      inStock,
      variants: jsonLdVariants,
      extractedAt: now
    };
  }

  // extension/src/matcher.ts
  var TRACKING_PARAMS = /* @__PURE__ */ new Set([
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "gclid",
    "fbclid",
    "srsltid",
    "spm",
    "pdp_npi",
    "pdp_ext_f",
    "algo_pvid",
    "algo_exp_id",
    "curPageLogUid",
    "utparam-url",
    "sourceType",
    "gatewayAdapt",
    "mkevt",
    "mkcid",
    "mkrid",
    "campid",
    "toolid",
    "customid",
    "_trkparms",
    "_skw",
    "hash",
    "itmmeta",
    "itmprp",
    "epid"
  ]);
  var DEFAULT_BAIT_EXCLUSIONS = [
    "for parts",
    "not working",
    "broken",
    "box only",
    "empty box",
    "fan shroud",
    "fan shell",
    "heatsink only",
    "cooler only",
    "bracket only",
    "shroud"
  ];
  var CAPACITY_TIERS_GB = [4, 6, 8, 12, 16, 24, 32, 48, 64, 80, 96, 128, 256, 512];
  var ACCESSORY_PATTERNS = [
    /\bfan\s+shroud\b/i,
    /\bfan\s+shell\b/i,
    /\bshroud\s+(?:for|only)\b/i,
    /\b3d\s*printed\b/i,
    /\bheatsink\s+(?:only|for)\b/i,
    /\bcooler\s+(?:only|for)\b/i,
    /\bradiator\s+(?:only|for)\b/i,
    /\bbracket\s+(?:only|for)\b/i,
    /\bbackplate\s+(?:only|for)\b/i,
    /\bempty\s+box\b/i,
    /\bbox\s+only\b/i,
    /\bfor\s+parts\b/i,
    /\bnot\s+working\b/i,
    /\bdead\s+(?:card|gpu|board)\b/i,
    /\bno\s+gpu\b/i,
    /\bno\s+core\b/i,
    /\bcooling\s+duct\b/i,
    /\bwater\s*block\b/i,
    /\badapter\s+kit\s+for\b/i,
    /\bthermal\s+pad\s+for\b/i,
    /\breplacement\s+fan\s+for\b/i,
    /\bcable\s+(?:only|for)\b/i
  ];
  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function unwrapRedirectUrl(rawUrl) {
    let current = rawUrl;
    for (let hop = 0; hop < 3; hop++) {
      try {
        const u = new URL(current);
        const host = u.hostname.toLowerCase();
        const isGoogleRedirect = (host === "www.google.com" || host === "google.com" || host.endsWith(".google.com")) && (u.pathname === "/url" || u.pathname === "/aclk" || u.pathname.startsWith("/pagead/aclk")) || (host === "www.googleadservices.com" || host === "googleadservices.com") && u.pathname.includes("aclk");
        if (isGoogleRedirect) {
          const target = u.searchParams.get("adurl") || u.searchParams.get("q") || u.searchParams.get("url") || u.searchParams.get("ds_dest_url");
          if (target && (target.startsWith("http://") || target.startsWith("https://"))) {
            current = target;
            continue;
          }
        }
        return current;
      } catch {
        return current;
      }
    }
    return current;
  }
  function canonicalizeUrl(rawUrl) {
    const unwrapped = unwrapRedirectUrl(rawUrl.trim());
    try {
      const u = new URL(unwrapped);
      u.hash = "";
      const host = u.hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes("aliexpress.")) {
        const m = u.pathname.match(/\/item\/(\d+)\.html/i);
        if (m) return `https://www.aliexpress.us/item/${m[1]}.html`;
      }
      if (host === "ebay.com" || host.endsWith(".ebay.com")) {
        const m = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})/i);
        if (m) return `https://www.ebay.com/itm/${m[1]}`;
      }
      if (host === "amazon.com" || host.endsWith(".amazon.com")) {
        const m = u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
        if (m) return `https://www.amazon.com/dp/${m[1].toUpperCase()}`;
      }
      if (host === "facebook.com" || host.endsWith(".facebook.com")) {
        const m = u.pathname.match(/\/marketplace\/item\/(\d+)/i);
        if (m) return `https://www.facebook.com/marketplace/item/${m[1]}/`;
      }
      if (host === "mercari.com" || host.endsWith(".mercari.com")) {
        const m = u.pathname.match(/\/(?:us\/)?item\/([a-z0-9]+)/i);
        if (m) return `https://www.mercari.com/us/item/${m[1]}/`;
      }
      const kept = new URLSearchParams();
      for (const [k, v] of u.searchParams.entries()) {
        if (!TRACKING_PARAMS.has(k) && !k.startsWith("utm_")) {
          kept.append(k, v);
        }
      }
      kept.sort();
      const qs = kept.toString();
      const cleanPath = u.pathname.replace(/\/+$/, "") || "/";
      return `${u.protocol}//${u.hostname.toLowerCase()}${cleanPath}${qs ? `?${qs}` : ""}`;
    } catch {
      return unwrapped;
    }
  }
  function extractStoreName(rawUrl, fallback) {
    if (fallback && fallback.trim()) return fallback.trim();
    try {
      const host = new URL(unwrapRedirectUrl(rawUrl)).hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes("aliexpress.")) return "AliExpress";
      if (host.includes("ebay.")) return "eBay";
      if (host.includes("facebook.")) return "Facebook Marketplace";
      if (host.includes("mercari.")) return "Mercari";
      if (host.includes("amazon.")) return "Amazon";
      if (host.includes("newegg.")) return "Newegg";
      if (host.includes("walmart.")) return "Walmart";
      if (host.includes("bestbuy.")) return "Best Buy";
      if (host.includes("microcenter.")) return "Micro Center";
      const parts = host.split(".");
      const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      return base.charAt(0).toUpperCase() + base.slice(1);
    } catch {
      return "Store";
    }
  }
  function parsePriceNumber(input) {
    if (typeof input === "number") {
      return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) / 100 : null;
    }
    if (typeof input !== "string") return null;
    const cleaned = input.replace(/\s+/g, " ").trim();
    if (!cleaned) return null;
    if (/^free(\s+(?:shipping|delivery))?$/i.test(cleaned)) return 0;
    const match = cleaned.match(
      /(?:US\s*\$|\$|USD\s*|€|£)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
    );
    if (!match) return null;
    const val = Number.parseFloat(match[1].replace(/,/g, ""));
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : null;
  }
  function asStr(val) {
    return typeof val === "string" ? val : val == null ? "" : String(val);
  }
  function detectConditionFromText(text) {
    const lower = asStr(text).toLowerCase();
    if (/\bfor\s+parts\b|\bnot\s+working\b|\bbroken\b|\bdefective\b|\bas[\s-]is\b|\bdead\b/.test(lower)) {
      return "for_parts";
    }
    if (/\brefurbished\b|\brecertified\b|\brenewed\b/.test(lower)) return "refurbished";
    if (/\bused\b|\bpre-owned\b|\bpreowned\b|\bopen\s+box\b|\bpulled\b/.test(lower)) return "used";
    if (/\bbrand\s+new\b|\bnew\s+in\s+box\b|\bfactory\s+sealed\b|\bnewcondition\b/.test(lower)) {
      return "new";
    }
    return "unknown";
  }
  var MODEL_SUFFIX_WORDS = /* @__PURE__ */ new Set(["ti", "super", "xt", "xtx", "gre", "pro", "ultra", "max", "fe"]);
  var VERSION_PREFIX_WORDS = /* @__PURE__ */ new Set(["gen", "mark", "mk", "rev", "series", "ver", "version"]);
  function normalizeCompoundToken(raw) {
    const s = raw.replace(/\s+/g, " ").trim();
    const genMatch = s.match(/^gen(?:eration)?\s*-?\s*([1-9])$/i);
    if (genMatch) return `Gen ${genMatch[1]}`;
    const ordGenMatch = s.match(/^([1-9])(?:st|nd|rd|th)\s+gen(?:eration)?$/i);
    if (ordGenMatch) return `Gen ${ordGenMatch[1]}`;
    const appleJoined = s.match(/^(m[1-9])\s*-?\s*(pro|max|ultra)$/i);
    if (appleJoined) {
      const suf = appleJoined[2].charAt(0).toUpperCase() + appleJoined[2].slice(1).toLowerCase();
      return `${appleJoined[1].toUpperCase()} ${suf}`;
    }
    const capMatch = s.match(/^(\d+)\s*(gb|tb|mb)$/i);
    if (capMatch) return `${capMatch[1]}${capMatch[2].toUpperCase()}`;
    const tiMatch = s.match(/^(\d{3,4})\s*-?\s*(ti|super|xt|xtx|gre)$/i);
    if (tiMatch) {
      const suf = tiMatch[2].toLowerCase() === "ti" ? "Ti" : tiMatch[2].toUpperCase();
      return `${tiMatch[1]}${suf}`;
    }
    return s;
  }
  function parseQueryToSpec(rawQuery) {
    const cleaned = rawQuery.replace(/[“”]/g, '"').trim();
    const lower = cleaned.toLowerCase();
    let preferredCondition = "any";
    if (/\bbrand\s+new\b|\bnew\s+only\b|\bsealed\b/i.test(cleaned)) {
      preferredCondition = "new";
    } else if (/\bused\b|\brefurbished\b|\bpre-owned\b/i.test(cleaned)) {
      preferredCondition = "used";
    }
    const stopWords = /* @__PURE__ */ new Set([
      "new",
      "used",
      "buy",
      "cheap",
      "cheapest",
      "price",
      "for",
      "the",
      "and",
      "with",
      "only",
      "sale",
      "gpu",
      "card",
      "graphics",
      "video"
    ]);
    const userExclusions = [];
    const quotedPhrases = [];
    let remainder = cleaned.replace(/(?:^|\s)-"([^"]+)"/g, (_m, phrase) => {
      const norm = normalizeCompoundToken(phrase);
      if (norm.length >= 2) userExclusions.push(norm);
      return " ";
    });
    remainder = remainder.replace(/(?:^|\s)-([a-z0-9][a-z0-9-]*)/gi, (_m, word) => {
      const norm = normalizeCompoundToken(word);
      if (norm.length >= 2) userExclusions.push(norm);
      return " ";
    });
    remainder = remainder.replace(/"([^"]+)"/g, (_m, phrase) => {
      const norm = normalizeCompoundToken(phrase);
      if (norm.length >= 2 && !stopWords.has(norm.toLowerCase())) {
        quotedPhrases.push(norm);
      }
      return " ";
    });
    const rawTokens = remainder.replace(/["]/g, " ").split(/[\s,/]+/).map((t) => t.trim()).filter((t) => t.length >= 1 && !stopWords.has(t.toLowerCase()));
    const merged = [];
    for (let i = 0; i < rawTokens.length; i++) {
      const cur = rawTokens[i];
      const next = rawTokens[i + 1];
      if (next && VERSION_PREFIX_WORDS.has(cur.toLowerCase()) && /^[1-9]$/.test(next)) {
        if (cur.toLowerCase() === "gen") {
          merged.push(`Gen ${next}`);
        } else {
          const prefix = cur.charAt(0).toUpperCase() + cur.slice(1).toLowerCase();
          merged.push(`${prefix} ${next}`);
        }
        i++;
        continue;
      }
      if (next && /^([1-9])(?:st|nd|rd|th)$/i.test(cur) && /^gen(?:eration)?$/i.test(next)) {
        merged.push(`Gen ${cur[0]}`);
        i++;
        continue;
      }
      if (next && /^(?:\d{3,4}|m[1-9])$/i.test(cur) && MODEL_SUFFIX_WORDS.has(next.toLowerCase())) {
        const base = /^m[1-9]$/i.test(cur) ? cur.toUpperCase() : cur;
        const sufLower = next.toLowerCase();
        const suf = sufLower === "ti" ? "Ti" : sufLower === "pro" || sufLower === "max" || sufLower === "ultra" || sufLower === "super" ? sufLower.charAt(0).toUpperCase() + sufLower.slice(1) : next.toUpperCase();
        merged.push(/^m[1-9]$/i.test(cur) ? `${base} ${suf}` : `${base}${suf}`);
        i++;
        continue;
      }
      if (cur.length < 2) continue;
      merged.push(normalizeCompoundToken(cur));
    }
    const combinedMust = [...merged, ...quotedPhrases];
    const mustMatch = Array.from(new Set(combinedMust)).slice(0, 8);
    const excludeTerms = [...userExclusions, ...DEFAULT_BAIT_EXCLUSIONS];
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
      if (wantedTb >= 2) excludeTerms.unshift("1TB", "512GB");
      else if (wantedTb === 1) excludeTerms.unshift("512GB", "256GB");
    }
    return {
      rawQuery: cleaned,
      mustMatch: mustMatch.length > 0 ? mustMatch : cleaned ? [cleaned.replace(/"/g, "").trim()] : [],
      excludeTerms: Array.from(new Set(excludeTerms)),
      preferredCondition
    };
  }
  function textContainsTerm(haystack, term) {
    const safeHaystack = asStr(haystack);
    const cleanTerm = asStr(term).replace(/^["“”]+|["“”]+$/g, "").trim();
    if (!safeHaystack || !cleanTerm) return false;
    const genMatch = cleanTerm.match(/^gen(?:eration)?\s*-?\s*([1-9])$/i);
    if (genMatch) {
      const n = genMatch[1];
      const ord = n === "1" ? "1st" : n === "2" ? "2nd" : n === "3" ? "3rd" : `${n}th`;
      const re2 = new RegExp(
        `(?:^|[^a-z0-9])(?:gen(?:eration)?\\s*-?\\s*${n}|${ord}\\s+gen(?:eration)?|g${n})(?![a-z0-9])`,
        "i"
      );
      return re2.test(safeHaystack);
    }
    const capMatch = cleanTerm.match(/^(\d+)\s*(gb|tb|mb|w|v|mm|hz)$/i);
    if (capMatch) {
      const num = escapeRegex(capMatch[1]);
      const unit = capMatch[2].toLowerCase();
      if (unit === "gb") {
        const re3 = new RegExp(`(?:^|[^a-z0-9])${num}\\s*(?:gb|g)(?![a-z])`, "i");
        if (re3.test(safeHaystack)) return true;
        const comboRe = new RegExp(
          `(?:^|[^a-z0-9])${num}\\s*[+/]\\s*(?:\\d+\\s*(?:tb|t|gb|g))(?![a-z])`,
          "i"
        );
        return comboRe.test(safeHaystack);
      }
      if (unit === "tb") {
        const re3 = new RegExp(`(?:^|[^a-z0-9])${num}\\s*(?:tb|t)(?![a-z])`, "i");
        if (re3.test(safeHaystack)) return true;
        if (capMatch[1] === "1") {
          return /(?:^|[^a-z0-9])(?:1000|1024)\s*(?:gb|g)(?![a-z])/i.test(safeHaystack);
        }
        if (capMatch[1] === "2") {
          return /(?:^|[^a-z0-9])(?:2000|2048)\s*(?:gb|g)(?![a-z])/i.test(safeHaystack);
        }
        return false;
      }
      const re2 = new RegExp(`(?:^|[^a-z0-9])${num}\\s*${escapeRegex(unit)}(?![a-z])`, "i");
      return re2.test(safeHaystack);
    }
    const lowerTerm = cleanTerm.toLowerCase();
    if (lowerTerm === "apple" && /\b(?:apple|macbook|mac\s*studio|mac\s*mini|mac\s*pro|imac|ipad|iphone|airpods)\b/i.test(
      safeHaystack
    )) {
      return true;
    }
    if (lowerTerm === "nvidia" && /\b(?:nvidia|geforce|rtx|gtx|quadro|tesla)\b/i.test(safeHaystack)) {
      return true;
    }
    if (lowerTerm === "amd" && /\b(?:amd|radeon|ryzen|instinct|epyc)\b/i.test(safeHaystack)) {
      return true;
    }
    if (/^m[1-9]$/i.test(cleanTerm)) {
      const base = escapeRegex(cleanTerm);
      const re2 = new RegExp(
        `(?:^|[^a-z0-9])${base}(?:(?=\\s*-?(?:pro|max|ultra)\\b)|(?![a-z0-9]))`,
        "i"
      );
      return re2.test(safeHaystack);
    }
    const modelSuffixMatch = cleanTerm.match(
      /^([a-z]{0,4}\d{1,4})\s*-?\s*(ti|super|xt|xtx|gre|pro|ultra|max|fe)$/i
    );
    if (modelSuffixMatch) {
      const base = escapeRegex(modelSuffixMatch[1]);
      const suf = escapeRegex(modelSuffixMatch[2]);
      const re2 = new RegExp(`(?:^|[^a-z0-9])${base}\\s*-?\\s*${suf}(?![a-z0-9])`, "i");
      return re2.test(safeHaystack);
    }
    const prefixNumMatch = cleanTerm.match(/^([a-z]{2,4})\s*-?\s*(\d{2,4})$/i);
    if (prefixNumMatch) {
      const prefix = escapeRegex(prefixNumMatch[1]);
      const num = escapeRegex(prefixNumMatch[2]);
      const re2 = new RegExp(`(?:^|[^a-z0-9])${prefix}\\s*-?\\s*${num}(?![a-z0-9])`, "i");
      return re2.test(safeHaystack);
    }
    const parts = cleanTerm.split(/\s+/).map(escapeRegex);
    const re = new RegExp(`(?:^|[^a-z0-9])${parts.join("[\\s-]+")}(?![a-z0-9])`, "i");
    return re.test(safeHaystack);
  }
  function extractModelSignatures(text) {
    const safeText = asStr(text);
    if (!safeText) return [];
    const found = /* @__PURE__ */ new Set();
    const patterns = [
      // Branded GPU models: RTX 3080 Ti, GTX 1660 Super, RX 580, RX 6800 XT, RX580, MI50, MI100, Arc A770
      /(?:^|[^a-z0-9])(rtx|gtx|gt|rx|mi|arc)\s*-?\s*([a-z]?\d{2,4})(?:\s*-?\s*(ti\s*super|ti|super|xtx|xt|gre|m|s|d))?(?![a-z0-9])/gi,
      // Standalone 4-digit NVIDIA/AMD GPU model numbers with optional suffix (e.g., "3060Ti", "3080 Ti", "4070 Super", "6700XT")
      /(?:^|[^a-z0-9])((?:10|16|20|30|40|50|60|70|80|90)\d0)(?:\s*-?\s*(ti\s*super|ti|super|xtx|xt|gre|m))?(?![a-z0-9])/gi,
      // Apple Silicon chips: M1, M1 Pro, M1 Max, M1 Ultra, M2 Max, M3 Pro, M4 Max (spaced or joined like M1Max)
      /(?:^|[^a-z0-9])(m[1-9])(?:\s*-?\s*(pro|max|ultra))?(?![a-z0-9])/gi
    ];
    for (const m of safeText.matchAll(patterns[0])) {
      const series = m[1].toLowerCase();
      const num = m[2].toLowerCase();
      const suf = (m[3] || "").toLowerCase().replace(/\s+/g, "");
      found.add(`${series}${num}${suf}`);
    }
    for (const m of safeText.matchAll(patterns[1])) {
      const num = m[1].toLowerCase();
      const suf = (m[2] || "").toLowerCase().replace(/\s+/g, "");
      const sig = `${num}${suf}`;
      const alreadyPrefixed = Array.from(found).some((f) => f.endsWith(sig));
      if (!alreadyPrefixed) {
        found.add(sig);
      }
    }
    for (const m of safeText.matchAll(patterns[2])) {
      const chip = m[1].toLowerCase();
      const suf = (m[2] || "").toLowerCase();
      found.add(`${chip}${suf}`);
    }
    return Array.from(found);
  }
  function modelSignatureMatchesQuery(sig, spec) {
    const querySigs = extractModelSignatures(
      `${spec.rawQuery} ${spec.mustMatch.join(" ")}`
    );
    if (querySigs.length === 0) return true;
    for (const qs of querySigs) {
      if (sig === qs) return true;
      const stripBrand = (s) => s.replace(/^(rtx|gtx|gt|rx|mi|arc)/, "");
      const sigBrand = sig.match(/^(rtx|gtx|gt|rx|mi|arc)/)?.[1] || "";
      const qsBrand = qs.match(/^(rtx|gtx|gt|rx|mi|arc)/)?.[1] || "";
      if (sigBrand && qsBrand && sigBrand !== qsBrand) continue;
      if (stripBrand(sig) === stripBrand(qs)) return true;
    }
    return false;
  }
  function findConflictingModel(text, spec) {
    const querySigs = extractModelSignatures(`${spec.rawQuery} ${spec.mustMatch.join(" ")}`);
    if (querySigs.length === 0) return null;
    const textSigs = extractModelSignatures(text);
    if (textSigs.length === 0) return null;
    const hasRequested = textSigs.some((s) => modelSignatureMatchesQuery(s, spec));
    const conflicting = textSigs.find((s) => !modelSignatureMatchesQuery(s, spec));
    if (!hasRequested && conflicting) {
      return conflicting.toUpperCase();
    }
    return null;
  }
  function extractProductGenerations(text) {
    const safeText = asStr(text);
    if (!safeText) return [];
    const found = /* @__PURE__ */ new Set();
    for (const m of safeText.matchAll(/(?:^|[^a-z0-9])gen(?:eration)?\s*-?\s*([1-9])(?![a-z0-9])/gi)) {
      found.add(`gen ${m[1]}`);
    }
    for (const m of safeText.matchAll(
      /(?:^|[^a-z0-9])([1-9])(?:st|nd|rd|th)\s+gen(?:eration)?(?![a-z0-9])/gi
    )) {
      found.add(`gen ${m[1]}`);
    }
    return Array.from(found);
  }
  function findConflictingGeneration(text, spec) {
    const wantedGens = extractProductGenerations(spec.mustMatch.join(" "));
    if (wantedGens.length === 0) return null;
    const textGens = extractProductGenerations(text);
    if (textGens.length === 0) return null;
    const hasWanted = textGens.some((g2) => wantedGens.includes(g2));
    const conflicting = textGens.find((g2) => !wantedGens.includes(g2));
    if (!hasWanted && conflicting) {
      return conflicting.toUpperCase();
    }
    return null;
  }
  function getDistinguishingSpecTokens(spec) {
    return spec.mustMatch.filter((t) => /\d/.test(t));
  }
  function findAccessoryBaitHit(text) {
    const safeText = asStr(text);
    if (!safeText) return null;
    for (const rx of ACCESSORY_PATTERNS) {
      const m = safeText.match(rx);
      if (m) return m[0];
    }
    return null;
  }
  function stripComparisonSpam(text) {
    const safeText = asStr(text);
    if (!safeText) return "";
    return safeText.replace(
      /\b(?:compare(?:d)?\s+(?:to|with)|better\s+than|faster\s+than|similar\s+to|upgrade\s+from|alternative\s+to|not\s+(?:a|an)|instead\s+of)\b[^.;!\n]{0,90}/gi,
      " "
    );
  }
  function isGpuVramCapacityMention(text, capTerm) {
    const safeText = asStr(text);
    const m = asStr(capTerm).trim().match(/^(\d+)\s*(gb|g)$/i);
    if (!safeText || !m) return false;
    const num = escapeRegex(m[1]);
    const gpuCapRe = new RegExp(
      `(?:rtx|gtx|rx|geforce|radeon|quadro)\\s*[a-z]?\\d{3,4}(?:\\s*-?\\s*(?:ti|super|xt|xtx|m))?\\s*${num}\\s*(?:gb|g)(?![a-z0-9])`,
      "i"
    );
    if (!gpuCapRe.test(safeText)) return false;
    const stripped = safeText.replace(new RegExp(gpuCapRe.source, "gi"), " ");
    return !textContainsTerm(stripped, capTerm);
  }
  function triageSearchCard(card, spec) {
    if (card.isAuction) {
      return { status: "auction", reason: "Active auction (not Buy It Now)" };
    }
    if (card.conditionText && detectConditionFromText(card.conditionText) === "for_parts") {
      return { status: "likely_bait", reason: "For parts / not working" };
    }
    const baitHit = findAccessoryBaitHit(card.title);
    if (baitHit) {
      return { status: "likely_bait", reason: `Accessory / part ("${baitHit}")` };
    }
    const conflict = findConflictingModel(card.title, spec);
    if (conflict) {
      return { status: "likely_bait", reason: `Wrong model (${conflict})` };
    }
    const genConflict = findConflictingGeneration(card.title, spec);
    if (genConflict) {
      return { status: "likely_bait", reason: `Wrong generation (${genConflict})` };
    }
    const keyTokens = getDistinguishingSpecTokens(spec);
    for (const token of keyTokens) {
      const isCapacity = /^\d+(gb|tb|mb)$/i.test(token.replace(/\s+/g, ""));
      if (!isCapacity && !textContainsTerm(card.title, token)) {
        return { status: "likely_bait", reason: `Missing ${token}` };
      }
    }
    for (const ex of spec.excludeTerms) {
      if (!textContainsTerm(card.title, ex)) continue;
      const isCapacity = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ""));
      if (isCapacity) {
        if (isGpuVramCapacityMention(card.title, ex)) continue;
        const requestedCaps = spec.mustMatch.filter(
          (m) => /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ""))
        );
        const titleAlsoHasRequestedCap = requestedCaps.some(
          (cap) => textContainsTerm(card.title, cap)
        );
        if (!titleAlsoHasRequestedCap) {
          return { status: "likely_bait", reason: `Wrong tier (${ex})` };
        }
      } else {
        return { status: "likely_bait", reason: `Excluded term ("${ex}")` };
      }
    }
    return { status: "ok" };
  }
  var GENERIC_PLACEHOLDER_VARIANT = /^(?:option|sku|variant|color)\s*#?\d+$/i;
  function matchExtractedPage(rawPage, spec) {
    const page = {
      ...rawPage,
      title: asStr(rawPage?.title),
      description: asStr(rawPage?.description),
      specsText: rawPage?.specsText ? asStr(rawPage.specsText) : void 0,
      variants: Array.isArray(rawPage?.variants) ? rawPage.variants.map((v) => ({
        ...v,
        label: asStr(v?.label),
        attributes: v?.attributes && typeof v.attributes === "object" ? v.attributes : {}
      })) : []
    };
    const baseCond = page.condition;
    if (page.isAuction) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: "Rejected: active auction listing (Buy It Now required)."
      };
    }
    if (baseCond === "for_parts") {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: "for_parts",
        reason: "Rejected: For Parts / Not Working condition."
      };
    }
    if (spec.preferredCondition === "new" && (baseCond === "used" || baseCond === "refurbished")) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: condition is ${baseCond}, but New was requested.`
      };
    }
    const titleBait = findAccessoryBaitHit(page.title);
    if (titleBait) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: accessory or broken item ("${titleBait}").`
      };
    }
    const titleModelConflict = findConflictingModel(page.title, spec);
    if (titleModelConflict) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: listing is for ${titleModelConflict}, not ${spec.rawQuery}.`
      };
    }
    const titleGenConflict = findConflictingGeneration(page.title, spec);
    if (titleGenConflict) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: listing is ${titleGenConflict}, not ${spec.rawQuery}.`
      };
    }
    if (page.variants.length > 0) {
      const queryModelSigs = extractModelSignatures(`${spec.rawQuery} ${spec.mustMatch.join(" ")}`);
      const titleSigs = extractModelSignatures(page.title);
      const titleMentionsMultipleModels = titleSigs.length > 1 && titleSigs.some((s) => !modelSignatureMatchesQuery(s, spec));
      const variantsSpecifyModels = page.variants.some((v) => {
        const vt = `${v.label} ${Object.values(v.attributes).join(" ")}`;
        return extractModelSignatures(vt).length > 0;
      });
      const capacityMusts = spec.mustMatch.filter(
        (m) => /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ""))
      );
      const titleMentionsMultipleCaps = capacityMusts.length > 0 && spec.excludeTerms.some(
        (ex) => /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, "")) && textContainsTerm(page.title, ex)
      );
      const variantsSpecifyCaps = capacityMusts.length > 0 && page.variants.some((v) => /\b\d+\s*(?:gb|g|tb)\b/i.test(`${v.label} ${Object.values(v.attributes).join(" ")}`));
      const requireModelOnVariant = queryModelSigs.length > 0 && (titleMentionsMultipleModels || variantsSpecifyModels);
      const requireCapOnVariant = capacityMusts.length > 0 && (titleMentionsMultipleCaps || variantsSpecifyCaps);
      const modelTokens = getDistinguishingSpecTokens(spec).filter(
        (t) => !/^\d+(gb|tb|mb)$/i.test(t.replace(/\s+/g, ""))
      );
      const allVariantTexts = page.variants.map(
        (v) => `${v.label} ${Object.entries(v.attributes).map(([k, val]) => `${k} ${val}`).join(" ")}`.trim()
      );
      const variantRequiredTokens = spec.mustMatch.filter((tok) => {
        const someHas = allVariantTexts.some((vt) => textContainsTerm(vt, tok));
        const someLacks = allVariantTexts.some((vt) => !textContainsTerm(vt, tok));
        return someHas && someLacks;
      });
      const wantsRtx = spec.mustMatch.some((m) => /^rtx$/i.test(m.trim())) || /\brtx\b/i.test(spec.rawQuery);
      const gpuAttrKeyRe = /\b(?:gpu|graphics|video\s*card|vga|display\s*adapter)\b/i;
      const nonRtxGpuRe = /\b(?:intel\s+(?:uhd|hd|iris|arc|integrated)|integrated\s+graphics|amd\s+radeon|radeon\s+(?:graphics|rx|pro|vega)|gtx\s*\d{3,4}|quadro\b|geforce\s+mx\d{3}|mx\d{3}\b|no\s+(?:dedicated\s+)?gpu|without\s+gpu|no\s+rtx)\b/i;
      const variantsHaveGpuDimension = page.variants.some((v, idx) => {
        const hasGpuAttr = Object.keys(v.attributes).some((k) => gpuAttrKeyRe.test(k));
        return hasGpuAttr || /\brtx\b/i.test(allVariantTexts[idx]) || nonRtxGpuRe.test(allVariantTexts[idx]);
      });
      const evaluated = page.variants.map((v, idx) => {
        const variantText = allVariantTexts[idx];
        const combined = `${page.title} ${variantText}`;
        let excludedBy = findAccessoryBaitHit(variantText);
        if (!excludedBy) {
          const varConflict = findConflictingModel(variantText, spec);
          if (varConflict) {
            excludedBy = `wrong model ${varConflict}`;
          }
        }
        if (!excludedBy) {
          const varGenConflict = findConflictingGeneration(variantText, spec);
          if (varGenConflict) {
            excludedBy = `wrong generation ${varGenConflict}`;
          }
        }
        if (!excludedBy && wantsRtx && !/\brtx\b/i.test(variantText)) {
          if (nonRtxGpuRe.test(variantText) || variantsHaveGpuDimension) {
            excludedBy = "variant does not include RTX GPU";
          }
        }
        const variantHasAllCaps = capacityMusts.length > 0 && capacityMusts.every((cap) => textContainsTerm(variantText, cap));
        if (!excludedBy) {
          for (const ex of spec.excludeTerms) {
            if (textContainsTerm(variantText, ex)) {
              const isCapEx = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ""));
              if (isCapEx && variantHasAllCaps) continue;
              excludedBy = ex;
              break;
            }
          }
        }
        const isUnnamedPlaceholder = GENERIC_PLACEHOLDER_VARIANT.test(v.label.trim()) && Object.keys(v.attributes).length === 0;
        if (!excludedBy && isUnnamedPlaceholder && (requireModelOnVariant || requireCapOnVariant)) {
          excludedBy = "unverified generic SKU label";
        }
        const missingMust = spec.mustMatch.filter((m) => !textContainsTerm(combined, m));
        const missingModelOnVariant = requireModelOnVariant && modelTokens.some((tok) => !textContainsTerm(variantText, tok));
        const missingCapOnVariant = requireCapOnVariant && capacityMusts.some((cap) => !textContainsTerm(variantText, cap));
        const missingVariantRequiredToken = variantRequiredTokens.some(
          (tok) => !textContainsTerm(variantText, tok)
        );
        const matchedAll = missingMust.length === 0 && !missingModelOnVariant && !missingCapOnVariant && !missingVariantRequiredToken && !excludedBy;
        const itemPrice = v.price ?? page.basePrice ?? Number.POSITIVE_INFINITY;
        const ship = v.shippingPrice ?? page.shippingPrice ?? 0;
        return {
          v,
          totalPrice: itemPrice + ship,
          matchedAll,
          excludedBy
        };
      });
      const inStockMatches = evaluated.filter((x) => x.matchedAll && x.v.inStock && x.v.price !== null).sort((a, b) => a.totalPrice - b.totalPrice);
      if (inStockMatches.length > 0) {
        const best = inStockMatches[0];
        const cheaperSkipped = evaluated.filter((x) => !x.matchedAll && x.v.price !== null && x.v.price < (best.v.price ?? Infinity)).sort((a, b) => (a.v.price ?? Infinity) - (b.v.price ?? Infinity))[0];
        const skipNote = cheaperSkipped ? `; skipped cheaper option "${cheaperSkipped.v.label}" ($${cheaperSkipped.v.price?.toFixed(2)})` : "";
        return {
          matches: true,
          confidence: "high",
          selectedVariantId: best.v.id,
          selectedVariantLabel: best.v.label,
          verifiedItemPrice: best.v.price,
          shippingPrice: best.v.shippingPrice ?? page.shippingPrice,
          condition: baseCond,
          reason: `Matched "${best.v.label}" ($${best.v.price?.toFixed(2)})${skipNote}.`
        };
      }
      const oosMatch = evaluated.find((x) => x.matchedAll && !x.v.inStock);
      if (oosMatch) {
        return {
          matches: false,
          confidence: "high",
          selectedVariantId: oosMatch.v.id,
          selectedVariantLabel: oosMatch.v.label,
          verifiedItemPrice: oosMatch.v.price,
          shippingPrice: oosMatch.v.shippingPrice ?? page.shippingPrice,
          condition: baseCond,
          reason: `Rejected: matching variant "${oosMatch.v.label}" is out of stock.`
        };
      }
      const sample = page.variants.slice(0, 3).map((v) => v.label).join(", ");
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: no variant matched (${spec.mustMatch.join(", ")}). Options found: ${sample}.`
      };
    }
    if (!page.inStock) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: "Rejected: out of stock."
      };
    }
    const singleTitleSigs = extractModelSignatures(page.title);
    if (singleTitleSigs.length > 1 && singleTitleSigs.some((s) => !modelSignatureMatchesQuery(s, spec))) {
      return {
        matches: false,
        confidence: "ambiguous",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: title lists multiple models (${singleTitleSigs.join(", ").toUpperCase()}) without verified per-variant pricing.`
      };
    }
    const sanitizedDetails = [page.specsText || "", stripComparisonSpam(page.description || "")].filter(Boolean).join(" ");
    const fullListingText = `${page.title} ${sanitizedDetails}`.trim();
    const requestedCaps = spec.mustMatch.filter(
      (m) => /^\d+(gb|tb|mb)$/i.test(m.replace(/\s+/g, ""))
    );
    const allRequestedCapsConfirmed = requestedCaps.length > 0 && requestedCaps.every((cap) => textContainsTerm(fullListingText, cap));
    if (requestedCaps.length > 0 && /\b(?:up\s+to\s+\d+\s*(?:gb|tb)|\d+\s*(?:gb|tb)\s*[/|]\s*\d+\s*(?:gb|tb)|\d+\s*(?:gb|tb)\s*-\s*\d+\s*(?:gb|tb))\b/i.test(
      page.title
    )) {
      return {
        matches: false,
        confidence: "ambiguous",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: "Rejected: title advertises configurable capacity tiers without verified per-variant pricing."
      };
    }
    for (const ex of spec.excludeTerms) {
      if (textContainsTerm(page.title, ex)) {
        const isCap = /^\d+(gb|tb|mb)$/i.test(ex.replace(/\s+/g, ""));
        if (isCap) {
          const isSlashedMultiTierTitle = /\b\d+\s*(?:gb|tb)\s*[/|-]\s*\d+\s*(?:gb|tb)\b/i.test(
            page.title
          );
          if (!isSlashedMultiTierTitle && (isGpuVramCapacityMention(page.title, ex) || allRequestedCapsConfirmed)) {
            continue;
          }
          return {
            matches: false,
            confidence: "ambiguous",
            selectedVariantId: null,
            selectedVariantLabel: null,
            verifiedItemPrice: page.basePrice,
            shippingPrice: page.shippingPrice,
            condition: baseCond,
            reason: `Rejected: title mentions excluded tier "${ex}" without verified variant breakdown.`
          };
        }
        return {
          matches: false,
          confidence: "high",
          selectedVariantId: null,
          selectedVariantLabel: null,
          verifiedItemPrice: page.basePrice,
          shippingPrice: page.shippingPrice,
          condition: baseCond,
          reason: `Rejected: title contains excluded term "${ex}".`
        };
      }
    }
    if (page.extractor === "facebook" && page.basePrice !== null && page.basePrice <= 1 && page.variants.length === 0) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: "Rejected: placeholder price ($0 / $1) on Facebook Marketplace."
      };
    }
    if (page.extractor === "facebook" || page.extractor === "mercari") {
      const descBait = findAccessoryBaitHit(page.description);
      if (descBait) {
        return {
          matches: false,
          confidence: "high",
          selectedVariantId: null,
          selectedVariantLabel: null,
          verifiedItemPrice: page.basePrice,
          shippingPrice: page.shippingPrice,
          condition: baseCond,
          reason: `Rejected: description discloses accessory or defect ("${descBait}").`
        };
      }
      if (/\bno\s+display\b|\bartifacting\b|\bdoes\s+not\s+work\b|\bdoesn'?t\s+work\b|\bneeds\s+repair\b|\bbroken\s+fan\b|\bno\s+video\s+output\b/i.test(page.description)) {
        return {
          matches: false,
          confidence: "high",
          selectedVariantId: null,
          selectedVariantLabel: null,
          verifiedItemPrice: page.basePrice,
          shippingPrice: page.shippingPrice,
          condition: "for_parts",
          reason: "Rejected: description indicates card is defective / not working."
        };
      }
    }
    if (singleTitleSigs.length === 0) {
      const detailsConflict = findConflictingModel(sanitizedDetails, spec);
      if (detailsConflict) {
        return {
          matches: false,
          confidence: "high",
          selectedVariantId: null,
          selectedVariantLabel: null,
          verifiedItemPrice: page.basePrice,
          shippingPrice: page.shippingPrice,
          condition: baseCond,
          reason: `Rejected: page specs indicate ${detailsConflict}, not ${spec.rawQuery}.`
        };
      }
    }
    const missingFromTitle = spec.mustMatch.filter((m) => !textContainsTerm(page.title, m));
    const missingEverywhere = missingFromTitle.filter((m) => !textContainsTerm(fullListingText, m));
    if (missingEverywhere.length > 0) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: page.basePrice,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: `Rejected: listing title and page specs missing required spec(s): ${missingEverywhere.join(", ")}.`
      };
    }
    if (page.basePrice === null) {
      return {
        matches: false,
        confidence: "high",
        selectedVariantId: null,
        selectedVariantLabel: null,
        verifiedItemPrice: null,
        shippingPrice: page.shippingPrice,
        condition: baseCond,
        reason: "Rejected: no valid price detected on page."
      };
    }
    const confirmedInSpecs = missingFromTitle.filter((m) => textContainsTerm(sanitizedDetails, m));
    const specsNote = confirmedInSpecs.length > 0 ? ` (confirmed via page specs/details: ${confirmedInSpecs.join(", ")})` : "";
    return {
      matches: true,
      confidence: "high",
      selectedVariantId: null,
      selectedVariantLabel: "Standard listing",
      verifiedItemPrice: page.basePrice,
      shippingPrice: page.shippingPrice,
      condition: baseCond,
      reason: `Verified match for ${spec.mustMatch.join(", ")}${specsNote}.`
    };
  }

  // extension/src/search-parsers.ts
  var NON_RETAIL_HOSTS = /* @__PURE__ */ new Set([
    "google.com",
    "reddit.com",
    "youtube.com",
    "youtu.be",
    "wikipedia.org",
    "techpowerup.com",
    "tomshardware.com",
    "videocardz.com",
    "github.com",
    "medium.com",
    "quora.com",
    "facebook.com",
    "instagram.com",
    "x.com",
    "twitter.com",
    "tiktok.com",
    "pinterest.com",
    "amd.com",
    "nvidia.com",
    "intel.com",
    "blogspot.com",
    "wordpress.com",
    "substack.com"
  ]);
  var KNOWN_SHOPPING_HOST_PATTERNS = [
    /aliexpress\./i,
    /ebay\./i,
    /amazon\./i,
    /newegg\./i,
    /walmart\./i,
    /bestbuy\./i,
    /microcenter\./i,
    /bhphotovideo\./i,
    /serversupply\./i,
    /alibaba\./i,
    /dhgate\./i,
    /rakuten\./i,
    /mercari\./i,
    /target\./i,
    /cdw\./i,
    /provantage\./i
  ];
  function extractSearchQueryFromUrl(urlStr, doc) {
    try {
      const u = new URL(urlStr);
      const host = u.hostname.toLowerCase();
      if (host.includes("google.")) {
        return (u.searchParams.get("q") || "").trim();
      }
      if (host.includes("ebay.")) {
        const param = (u.searchParams.get("_nkw") || u.searchParams.get("q") || "").trim();
        if (param) return param;
        const shopMatch = u.pathname.match(/\/shop\/([^/?#]+)/i);
        if (shopMatch) {
          return decodeURIComponent(shopMatch[1]).replace(/[-+]+/g, " ").trim();
        }
        if (doc) {
          const inputVal = doc.querySelector('#gh-ac, input[name="_nkw"]')?.value?.trim();
          if (inputVal) return inputVal;
          const headingBold = doc.querySelector(".srp-controls__count-heading .BOLD:last-child, h1.b-pageheader")?.textContent?.trim();
          if (headingBold) return headingBold;
        }
        return "";
      }
      if (host.includes("aliexpress.")) {
        const st = u.searchParams.get("SearchText") || u.searchParams.get("q");
        if (st) return st.trim();
        const m = u.pathname.match(/\/w\/wholesale-([^/.]+)\.html/i);
        if (m) return decodeURIComponent(m[1]).replace(/[-+]+/g, " ").trim();
      }
      if (host.includes("facebook.")) {
        if (!/\/marketplace(?:\/[^/]+)?\/search/i.test(u.pathname)) return "";
        return (u.searchParams.get("query") || u.searchParams.get("q") || "").trim();
      }
      if (host.includes("mercari.")) {
        if (!/\/(?:us\/)?search/i.test(u.pathname)) return "";
        return (u.searchParams.get("keyword") || u.searchParams.get("q") || "").trim();
      }
      return "";
    } catch {
      return "";
    }
  }
  function isNonRetailUrl(rawUrl) {
    try {
      const u = new URL(unwrapRedirectUrl(rawUrl));
      if (u.protocol !== "http:" && u.protocol !== "https:") return true;
      const host = u.hostname.toLowerCase().replace(/^www\./, "");
      if ((host === "facebook.com" || host.endsWith(".facebook.com")) && /\/marketplace\/item\/\d+/i.test(u.pathname)) {
        return false;
      }
      for (const bad of NON_RETAIL_HOSTS) {
        if (host === bad || host.endsWith(`.${bad}`)) return true;
      }
      if ((host === "ebay.com" || host.endsWith(".ebay.com")) && (/^\/(?:shop|sch|b)\//i.test(u.pathname) || u.pathname === "/")) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }
  function isKnownProductUrl(rawUrl) {
    try {
      const u = new URL(unwrapRedirectUrl(rawUrl));
      const host = u.hostname.toLowerCase();
      if (host.includes("aliexpress.") && /\/item\/\d+\.html/i.test(u.pathname)) return true;
      if (host.includes("ebay.") && /\/itm\//i.test(u.pathname)) return true;
      if (host.includes("facebook.") && /\/marketplace\/item\/\d+/i.test(u.pathname)) return true;
      if (host.includes("mercari.") && /\/(?:us\/)?item\/[a-z0-9]+/i.test(u.pathname)) return true;
      if (host.includes("amazon.") && /\/(?:dp|gp\/product)\//i.test(u.pathname)) return true;
      if (/\/products?\/[^/?#]+/i.test(u.pathname)) return true;
      return KNOWN_SHOPPING_HOST_PATTERNS.some((rx) => rx.test(host));
    } catch {
      return false;
    }
  }
  function extractFirstDollarPrice(text) {
    const rangeMatch = text.match(/\$\s?[\d,]+(?:\.\d{2})?\s*(?:to|-|–)\s*\$\s?[\d,]+(?:\.\d{2})?/i);
    const priceMatch = text.match(/(?:US\s*\$|\$)\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/);
    return {
      price: priceMatch ? parsePriceNumber(priceMatch[1]) : null,
      isRange: Boolean(rangeMatch)
    };
  }
  function scanSearchPage(doc, pageUrl, spec) {
    let host = "";
    try {
      host = new URL(pageUrl).hostname.toLowerCase();
    } catch {
      return [];
    }
    if (host.includes("aliexpress.")) {
      return scanAliExpressSearch(doc, spec);
    }
    if (host.includes("ebay.")) {
      return scanEbaySearch(doc, spec);
    }
    if (host.includes("facebook.")) {
      return scanFacebookMarketplaceSearch(doc, spec);
    }
    if (host.includes("mercari.")) {
      return scanMercariSearch(doc, spec);
    }
    if (host.includes("google.")) {
      return scanGoogleSearch(doc, spec, pageUrl);
    }
    return [];
  }
  function extractFacebookListingUrlFromTile(tile) {
    const origin = typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" ? window.location.origin : "https://www.facebook.com";
    const normalizeItemUrl = (raw) => {
      const m = raw.match(/\/(?:marketplace\/item|commerce\/listing)\/(\d{8,20})/i);
      if (m) return `${origin}/marketplace/item/${m[1]}/`;
      return null;
    };
    const link = tile.querySelector(
      'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
    ) || tile.closest('a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]');
    if (link?.href) {
      const norm = normalizeItemUrl(link.href);
      if (norm) return norm;
    }
    const attrNodes = [tile, ...Array.from(tile.querySelectorAll("[href], [data-href], [data-url], [data-lynx-uri]")).slice(0, 6)];
    for (const el of attrNodes) {
      for (const attr of Array.from(el.attributes || [])) {
        if (attr.value && attr.value.includes("marketplace/item/")) {
          const norm = normalizeItemUrl(attr.value);
          if (norm) return norm;
        }
      }
    }
    const seenObjs = /* @__PURE__ */ new Set();
    const findIdInObject = (obj, depth) => {
      if (!obj || typeof obj !== "object" || depth > 5 || seenObjs.has(obj)) return null;
      seenObjs.add(obj);
      if (Array.isArray(obj)) {
        for (const item of obj.slice(0, 12)) {
          const hit = findIdInObject(item, depth + 1);
          if (hit) return hit;
        }
        return null;
      }
      const rec = obj;
      for (const k of ["href", "url", "uri", "link", "targetUrl"]) {
        if (typeof rec[k] === "string") {
          const norm = normalizeItemUrl(rec[k]);
          if (norm) return norm;
        }
      }
      for (const k of ["listing_id", "listingId", "marketplace_listing_id", "item_id", "target_id"]) {
        const v = rec[k];
        if ((typeof v === "string" || typeof v === "number") && /^\d{10,20}$/.test(String(v))) {
          return `${origin}/marketplace/item/${String(v)}/`;
        }
      }
      const keys = Object.keys(rec).slice(0, 24);
      for (const k of keys) {
        if (k === "children" || k === "return" || k === "sibling" || k === "child" || k === "stateNode") {
          continue;
        }
        const val = rec[k];
        if (val && typeof val === "object") {
          const hit = findIdInObject(val, depth + 1);
          if (hit) return hit;
        }
      }
      return null;
    };
    const candidates = [
      tile,
      ...tile.parentElement ? [tile.parentElement] : [],
      ...Array.from(tile.querySelectorAll('a, img, [role="button"]')).slice(0, 5)
    ];
    for (const el of candidates) {
      const reactKeys = Object.keys(el).filter(
        (k) => k.startsWith("__reactProps$") || k.startsWith("__reactFiber$")
      );
      for (const rk of reactKeys) {
        const val = el[rk];
        const propsToCheck = rk.startsWith("__reactFiber$") && val && typeof val === "object" ? val.memoizedProps : val;
        const hit = findIdInObject(propsToCheck, 0);
        if (hit) return hit;
      }
    }
    return null;
  }
  function makeDeterministicFbTileKey(title, price, seen) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
    const base = `fb-tile://${slug}-${price !== null ? Math.round(price * 100) : "na"}`;
    if (!seen.has(base)) return base;
    let n = 2;
    while (seen.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
  }
  function scanFacebookMarketplaceSearch(doc, spec) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const isMetaOrPriceLine = (line) => {
      if (/^free$/i.test(line)) return true;
      if (/^(?:(?:US|CA|AU)\s*)?\$[\d,]+(?:\.\d{2})?(?:\s+(?:(?:US|CA|AU)\s*)?\$[\d,]+(?:\.\d{2})?)*$/i.test(
        line
      )) {
        return true;
      }
      if (/^(?:sold|pending|just listed|sponsored|ships to you|local pickup|free shipping|price drop(?:ped)?|save \$[\d,]+|\d+%\s*off|new|used|deal|top pick|saved|save)$/i.test(
        line
      )) {
        return true;
      }
      if (/^(?:\+?\s*\$[\d,.]+\s*(?:shipping|delivery)|ships?\s+to\s+you\b|listed\s+|\d+(?:\.\d+)?\s*(?:mi|km|miles?)\b)/i.test(
        line
      )) {
        return true;
      }
      if (/^[A-Za-z .'-]+,\s*[A-Z]{2}(?:\s*·.*)?$/.test(line)) return true;
      return false;
    };
    const getCleanTileLines = (el) => {
      const lines = [];
      const blockTags = /* @__PURE__ */ new Set(["DIV", "P", "LI", "BR", "H1", "H2", "H3", "H4", "ARTICLE", "SECTION"]);
      let buf = "";
      const flush = () => {
        const cleaned = buf.replace(/\s+/g, " ").trim();
        if (cleaned) lines.push(cleaned);
        buf = "";
      };
      const walk = (node) => {
        if (node.nodeType === 3) {
          buf += node.textContent || "";
          return;
        }
        if (node.nodeType !== 1) return;
        const elem = node;
        if (elem.id === "cheapcheck-ios-root" || elem.id === "cheapcheck-ext-root" || elem.hasAttribute("data-cc-ios-badge") || elem.hasAttribute("data-cheapcheck-badge")) {
          return;
        }
        const isBlock = blockTags.has(elem.tagName);
        if (isBlock) flush();
        for (const child of Array.from(elem.childNodes)) {
          walk(child);
        }
        if (isBlock) flush();
      };
      walk(el);
      flush();
      return lines;
    };
    const getCleanTileText = (el) => getCleanTileLines(el).join("\n");
    const parseCardContent = (container, rawHref, canon) => {
      const rawLines = getCleanTileLines(container);
      const joinedText = rawLines.join(" ");
      const isSoldOrPending = /\b(?:sold|pending)\b/i.test(
        rawLines.filter((l) => l.length < 24).join(" ")
      );
      let price = null;
      let isFree = false;
      const titleCandidates = [];
      for (const line of rawLines) {
        if (price === null && /^free$/i.test(line)) {
          price = 0;
          isFree = true;
          continue;
        }
        if (price === null && /^(?:(?:US|CA|AU)\s*)?\$[\d,]+/i.test(line)) {
          price = parsePriceNumber(line);
          continue;
        }
        if (isMetaOrPriceLine(line)) continue;
        if (line.length >= 3) titleCandidates.push(line);
      }
      const imgAlt = (container.querySelector("img")?.getAttribute("alt")?.trim() || "").replace(/\s+in\s+[A-Za-z .'-]+,\s*[A-Z]{2}$/i, "").trim();
      const longestCandidate = titleCandidates.sort((x, y) => y.length - x.length)[0] || "";
      const title = longestCandidate.length >= imgAlt.length ? longestCandidate : imgAlt;
      if (!title || title.length < 3) return null;
      let triage = triageSearchCard({ title, isAuction: false }, spec);
      if (isSoldOrPending) {
        triage = { status: "likely_bait", reason: "Sold / Pending" };
      } else if (triage.status === "ok" && (isFree || price !== null && price <= 1)) {
        triage = { status: "likely_bait", reason: "Placeholder $0/$1 price" };
      }
      return {
        element: container,
        candidate: {
          id: canon,
          url: rawHref,
          canonicalUrl: canon,
          title: title.slice(0, 180),
          store: "Facebook Marketplace",
          advertisedPrice: price,
          shippingPrice: /free\s+shipping/i.test(joinedText) ? 0 : null,
          shippingText: /ships?\s+to\s+you/i.test(joinedText) ? "Shipping available" : void 0,
          isAuction: false,
          isPriceRange: false,
          triageStatus: triage.status,
          triageReason: triage.reason
        }
      };
    };
    const anchors = Array.from(
      doc.querySelectorAll(
        'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
      )
    );
    for (const a of anchors) {
      const rawHref = a.href;
      if (!rawHref || !/\/(?:marketplace\/item|commerce\/listing)\/\d+/i.test(rawHref)) continue;
      const canon = canonicalizeUrl(rawHref);
      if (seen.has(canon)) continue;
      const cardEl = a.parentElement || a;
      const parsed = parseCardContent(a, rawHref, canon);
      if (!parsed) continue;
      parsed.element = cardEl;
      seen.add(canon);
      out.push(parsed);
    }
    if (out.length === 0) {
      const tiles = Array.from(
        doc.querySelectorAll(
          'div[role="button"], [data-action-id], [data-tracking-duration-id], article'
        )
      );
      for (const tile of tiles) {
        if (tile.id === "cheapcheck-ios-root" || tile.closest("#cheapcheck-ios-root")) continue;
        if (tile.closest("[data-cc-ios-badge], [data-cheapcheck-badge]")) continue;
        if (tile.querySelectorAll("img").length === 0 || tile.querySelectorAll("img").length > 3) {
          continue;
        }
        const txt = getCleanTileText(tile);
        if (txt.length < 6 || txt.length > 320) continue;
        if (!/(?:(?:US|CA|AU)\s*)?\$\s*[\d,]+|\bfree\b/i.test(txt)) continue;
        if (out.some((existing) => existing.element.contains(tile) || tile.contains(existing.element))) {
          continue;
        }
        const realUrl = extractFacebookListingUrlFromTile(tile);
        if (realUrl) {
          const canon = canonicalizeUrl(realUrl);
          if (seen.has(canon)) continue;
          const parsed2 = parseCardContent(tile, realUrl, canon);
          if (!parsed2 || parsed2.candidate.advertisedPrice === null) continue;
          tile.setAttribute("data-cc-tile-id", canon);
          seen.add(canon);
          out.push(parsed2);
          continue;
        }
        const tempKey = tile.getAttribute("data-cc-tile-id") || "fb-tile://pending";
        const parsed = parseCardContent(tile, tempKey, tempKey);
        if (!parsed || parsed.candidate.advertisedPrice === null) continue;
        let stableKey = tile.getAttribute("data-cc-tile-id");
        if (!stableKey || !stableKey.startsWith("fb-tile://")) {
          stableKey = makeDeterministicFbTileKey(
            parsed.candidate.title,
            parsed.candidate.advertisedPrice,
            seen
          );
          tile.setAttribute("data-cc-tile-id", stableKey);
        }
        if (seen.has(stableKey)) continue;
        parsed.candidate.id = stableKey;
        parsed.candidate.url = stableKey;
        parsed.candidate.canonicalUrl = stableKey;
        seen.add(stableKey);
        out.push(parsed);
      }
    }
    return out;
  }
  function scanMercariSearch(doc, spec) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const anchors = Array.from(
      doc.querySelectorAll('a[href*="/us/item/"], a[href*="/item/"]')
    );
    for (const a of anchors) {
      const rawHref = a.href;
      if (!rawHref || !/\/(?:us\/)?item\/[a-z0-9]+/i.test(rawHref)) continue;
      const canon = canonicalizeUrl(rawHref);
      if (seen.has(canon)) continue;
      const card = a.closest('[data-testid="ItemContainer"], [data-testid="SearchResultItem"], li') || a;
      const cardText = (card.innerText || card.textContent || "").replace(/\s+/g, " ").trim();
      const isSold = Boolean(card.querySelector('[data-testid="SoldOutBadge"], [class*="SoldOut" i]')) || /\bSOLD\b/.test(cardText);
      const priceEl = card.querySelector('[data-testid="ProductPrice"], [data-testid="ItemPrice"]');
      const priceSource = priceEl?.textContent || cardText;
      const { price, isRange } = extractFirstDollarPrice(priceSource);
      const title = card.querySelector('[data-testid="ItemName"], [data-testid="ProductName"], p')?.textContent?.trim() || card.querySelector("img")?.getAttribute("alt")?.trim() || (a.innerText || "").split(/\n+/).map((l) => l.trim()).find((l) => l.length >= 4 && !/^\$|^\+\$|^free|^sold$/i.test(l)) || "";
      if (!title || title.length < 3) continue;
      let shippingPrice = null;
      let shippingText;
      if (/free\s+(?:shipping|delivery)/i.test(cardText)) {
        shippingPrice = 0;
        shippingText = "Free shipping";
      } else {
        const shipMatch = cardText.match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)?/i);
        if (shipMatch) {
          shippingPrice = parsePriceNumber(shipMatch[1]);
          shippingText = `+$${shipMatch[1]} shipping`;
        }
      }
      let triage = triageSearchCard({ title, isAuction: false }, spec);
      if (isSold) {
        triage = { status: "likely_bait", reason: "Sold out" };
      }
      seen.add(canon);
      out.push({
        element: card,
        candidate: {
          id: canon,
          url: rawHref,
          canonicalUrl: canon,
          title: title.slice(0, 180),
          store: "Mercari",
          advertisedPrice: price,
          shippingPrice,
          shippingText,
          isAuction: false,
          isPriceRange: isRange,
          triageStatus: triage.status,
          triageReason: triage.reason
        }
      });
    }
    return out;
  }
  function scanAliExpressSearch(doc, spec) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const anchors = Array.from(doc.querySelectorAll('a[href*="/item/"]'));
    for (const a of anchors) {
      const rawHref = a.href;
      if (!rawHref || !/\/item\/\d+\.html/i.test(rawHref)) continue;
      const canon = canonicalizeUrl(rawHref);
      if (seen.has(canon)) continue;
      const card = a.closest(
        '[class*="search-item-card"], [class*="card-out-wrapper"], [class*="product-card"], [class*="list--gallery"], [class*="multi--container"], article, li'
      ) || a;
      const rawCardLines = (card.innerText || card.textContent || "").split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length >= 4 && !/^(?:US\s*)?\$[\d,.]+$|^\d+\+?\s*sold$|^free\s+shipping$/i.test(l));
      const title = card.querySelector('h1, h2, h3, [class*="title" i]')?.textContent?.trim() || a.getAttribute("title")?.trim() || card.querySelector("img")?.getAttribute("alt")?.trim() || rawCardLines.sort((x, y) => y.length - x.length)[0] || a.textContent?.trim().slice(0, 140) || "";
      if (!title || title.length < 4) continue;
      const cardText = (card.textContent || "").replace(/\s+/g, " ");
      const { price, isRange } = extractFirstDollarPrice(cardText);
      const freeShip = /free\s+shipping/i.test(cardText);
      const triage = triageSearchCard({ title, isAuction: false }, spec);
      seen.add(canon);
      out.push({
        element: card,
        candidate: {
          id: canon,
          url: rawHref,
          canonicalUrl: canon,
          title: title.slice(0, 180),
          store: "AliExpress",
          advertisedPrice: price,
          shippingPrice: freeShip ? 0 : null,
          shippingText: freeShip ? "Free shipping" : void 0,
          isAuction: false,
          isPriceRange: isRange,
          triageStatus: triage.status,
          triageReason: triage.reason
        }
      });
    }
    return out;
  }
  function scanEbaySearch(doc, spec) {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const scope = doc.querySelector(
      "#srp-river-results, ul.srp-results, .srp-results, .b-list__items_nofooter, main"
    ) || doc;
    const anchors = Array.from(scope.querySelectorAll('a[href*="/itm/"]'));
    for (const linkEl of anchors) {
      const rawHref = linkEl.href;
      if (!rawHref || !/\/itm\//i.test(rawHref)) continue;
      const canon = canonicalizeUrl(rawHref);
      if (seen.has(canon)) continue;
      const item = linkEl.closest(
        "li.s-item, li.s-card, div.s-card, .s-card, [data-listingid], .brwrvr__item-card, .srp-results > li, li"
      ) || linkEl.parentElement;
      if (!item) continue;
      const rawTitle = item.querySelector(
        '.s-card__title, .s-item__title, [role="heading"], h3, a.s-card__link, a.s-item__link'
      )?.textContent?.replace(/^New Listing/i, "").replace(/Opens in a new window or tab$/i, "").replace(/\s+/g, " ").trim() || linkEl.textContent?.replace(/^New Listing/i, "").replace(/Opens in a new window or tab$/i, "").replace(/\s+/g, " ").trim() || item.querySelector("img")?.getAttribute("alt")?.trim() || "";
      if (!rawTitle || rawTitle.length < 3 || /^shop on ebay$/i.test(rawTitle)) continue;
      const fullText = (item.innerText || item.textContent || "").replace(/\s+/g, " ").trim();
      const priceText = item.querySelector(".s-card__price, .s-item__price")?.textContent?.trim() || fullText;
      const { price, isRange } = extractFirstDollarPrice(priceText);
      const shipElText = item.querySelector(
        '.s-item__shipping, .s-item__logisticsCost, [class*="delivery" i], [class*="shipping" i]'
      )?.textContent?.trim() || "";
      let shippingPrice = null;
      let shippingText = shipElText || void 0;
      if (/free\s+(?:shipping|delivery)/i.test(shipElText || fullText)) {
        shippingPrice = 0;
        shippingText = "Free shipping";
      } else if (shipElText) {
        shippingPrice = parsePriceNumber(shipElText);
      } else {
        const sm = fullText.match(/\+\s*\$\s?(\d+(?:\.\d{2})?)\s*(?:shipping|delivery)/i);
        if (sm) {
          shippingPrice = parsePriceNumber(sm[1]);
          shippingText = `+$${sm[1]} shipping`;
        }
      }
      const conditionText = item.querySelector('.SECONDARY_INFO, .s-item__subtitle, .s-card__subtitle, [class*="condition" i]')?.textContent?.trim() || "";
      const hasBids = /\b\d+\s+bids?\b/i.test(fullText);
      const hasBin = /\bbuy\s+it\s+now\b/i.test(fullText);
      const isAuction = hasBids && !hasBin;
      const triage = triageSearchCard({ title: rawTitle, isAuction, conditionText }, spec);
      seen.add(canon);
      out.push({
        element: item,
        candidate: {
          id: canon,
          url: rawHref,
          canonicalUrl: canon,
          title: rawTitle.slice(0, 180),
          store: "eBay",
          advertisedPrice: price,
          shippingPrice,
          shippingText,
          conditionText: conditionText || void 0,
          isAuction,
          isPriceRange: isRange,
          triageStatus: triage.status,
          triageReason: triage.reason
        }
      });
    }
    return out;
  }
  function scanGoogleSearch(doc, spec, pageUrl = "") {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    const isShoppingTab = /[?&](?:udm=28|tbm=shop)\b/i.test(pageUrl);
    const getCleanGoogleLines = (el) => {
      const lines = [];
      const blockTags = /* @__PURE__ */ new Set(["DIV", "P", "LI", "BR", "H1", "H2", "H3", "H4", "ARTICLE", "SECTION"]);
      let buf = "";
      const flush = () => {
        const cleaned = buf.replace(/\s+/g, " ").trim();
        if (cleaned) lines.push(cleaned);
        buf = "";
      };
      const walk = (node) => {
        if (node.nodeType === 3) {
          buf += node.textContent || "";
          return;
        }
        if (node.nodeType !== 1) return;
        const elem = node;
        if (elem.id === "cheapcheck-ios-root" || elem.id === "cheapcheck-ext-root" || elem.hasAttribute("data-cc-ios-badge") || elem.hasAttribute("data-cheapcheck-badge")) {
          return;
        }
        const isBlock = blockTags.has(elem.tagName);
        if (isBlock) flush();
        for (const child of Array.from(elem.childNodes)) walk(child);
        if (isBlock) flush();
      };
      walk(el);
      flush();
      return lines;
    };
    const anchors = Array.from(doc.querySelectorAll("a[href]"));
    for (const a of anchors) {
      if (a.closest("#cheapcheck-ext-root, #cheapcheck-ios-root")) continue;
      const rawHref = unwrapRedirectUrl(a.href);
      if (!rawHref || isNonRetailUrl(rawHref)) continue;
      const container = a.closest(
        '[data-cid], [data-oid], [class*="sh-dgr__content"], [class*="sh-dgr__grid-result"], .sh-dgr__content, .sh-dlr__list-result, .sh-np__click-target, .pla-unit, .cu-container, .mnr-c, .MjjYud, div.g, [data-docid], [data-hveid], div[role="listitem"]'
      ) || a.parentElement;
      if (!container) continue;
      const containerText = getCleanGoogleLines(container).join(" ");
      const { price, isRange } = extractFirstDollarPrice(containerText);
      const knownRetail = isKnownProductUrl(rawHref);
      if (!knownRetail && price === null) continue;
      const canon = canonicalizeUrl(rawHref);
      if (seen.has(canon)) continue;
      const title = container.querySelector('h3, h4, .tAxDx, .Xjkr3b, .sh-np__product-title, [role="heading"]')?.textContent?.trim() || a.getAttribute("aria-label")?.trim() || a.textContent?.trim() || container.querySelector("img")?.getAttribute("alt")?.trim() || "";
      if (!title || title.length < 4) continue;
      const triage = triageSearchCard({ title, isAuction: false }, spec);
      seen.add(canon);
      out.push({
        element: container,
        candidate: {
          id: canon,
          url: rawHref,
          canonicalUrl: canon,
          title: title.slice(0, 180),
          store: extractStoreName(rawHref),
          advertisedPrice: price,
          shippingPrice: /free\s+(?:shipping|delivery)/i.test(containerText) ? 0 : null,
          isAuction: false,
          isPriceRange: isRange,
          triageStatus: triage.status,
          triageReason: triage.reason
        }
      });
    }
    const hasShoppingGridMarkers = isShoppingTab || Boolean(doc.querySelector('[data-cid], [data-oid], [class*="sh-dgr"], .sh-np__click-target'));
    if (hasShoppingGridMarkers) {
      const explicitCards = Array.from(
        doc.querySelectorAll(
          '[data-cid], [data-oid], [data-docid], [class*="sh-dgr__content"], [class*="sh-dgr__grid-result"], .sh-np__click-target, .pla-unit'
        )
      );
      const fallbackCards = explicitCards.length < 3 && isShoppingTab ? Array.from(
        doc.querySelectorAll(
          'div[role="button"], a[href*="/shopping/"], [role="listitem"], [jsaction*="click"]'
        )
      ) : [];
      const candidateEls = [...explicitCards, ...fallbackCards];
      for (const card of candidateEls) {
        if (card.id === "cheapcheck-ext-root" || card.closest("#cheapcheck-ext-root, #cheapcheck-ios-root")) {
          continue;
        }
        if (card.closest("[data-cheapcheck-badge], [data-cc-ios-badge]")) continue;
        if (out.some((existing) => existing.element === card || existing.element.contains(card) || card.contains(existing.element))) {
          continue;
        }
        const imgs = card.querySelectorAll("img");
        if (imgs.length === 0 || imgs.length > 4) continue;
        const lines = getCleanGoogleLines(card);
        const joined = lines.join(" ");
        if (joined.length < 8 || joined.length > 500) continue;
        const { price, isRange } = extractFirstDollarPrice(joined);
        if (price === null) continue;
        let externalUrl = null;
        for (const a of Array.from(card.querySelectorAll("a[href]"))) {
          const unwrapped = unwrapRedirectUrl(a.href);
          if (unwrapped && !isNonRetailUrl(unwrapped)) {
            externalUrl = unwrapped;
            break;
          }
        }
        const isPriceOrMeta = (l) => /^(?:US\s*)?\$[\d,]+(?:\.\d{2})?(?:\s*[-–+].*)?$/i.test(l) || /^(?:free\s+(?:shipping|delivery)|used|refurbished|pre-owned|new|sponsored|ad|nearby|in\s+stock|compare\s+prices?|shop\s+now|save\s+\$[\d,]+|\d+(?:\.\d+)?\s*(?:★|\(\d+\)|reviews?)|(?:\+\$?[\d,.]+\s*(?:shipping|delivery|tax)))$/i.test(
          l
        );
        const headingTitle = card.querySelector(
          'h3, h4, [role="heading"], .tAxDx, .Xjkr3b, .sh-np__product-title, [class*="title" i]'
        )?.textContent?.replace(/\s+/g, " ").trim() || "";
        const imgAlt = (imgs[0]?.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
        const nonMetaLines = lines.filter((l) => l.length >= 6 && !isPriceOrMeta(l));
        const longestLine = [...nonMetaLines].sort((a, b) => b.length - a.length)[0] || "";
        const title = headingTitle.length >= 6 ? headingTitle : longestLine.length >= imgAlt.length ? longestLine : imgAlt;
        if (!title || title.length < 4) continue;
        const storeLabel = card.querySelector('.aULzU, .E5ocAb, .IuHnof, .sh-np__seller-container, [class*="merchant" i]')?.textContent?.replace(/\s+/g, " ").trim() || (externalUrl ? extractStoreName(externalUrl) : "Google Shopping");
        let url;
        let canon;
        if (externalUrl) {
          url = externalUrl;
          canon = canonicalizeUrl(externalUrl);
        } else {
          const existingId = card.getAttribute("data-cc-tile-id");
          if (existingId && existingId.startsWith("gshop-card://")) {
            canon = existingId;
          } else {
            const cid = card.getAttribute("data-cid") || card.getAttribute("data-oid") || card.getAttribute("data-docid");
            const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 44) || "item";
            const baseKey = cid ? `gshop-card://${cid}` : `gshop-card://${slug}-${Math.round(price * 100)}`;
            let uniqueKey = baseKey;
            let n = 2;
            while (seen.has(uniqueKey)) {
              uniqueKey = `${baseKey}-${n++}`;
            }
            canon = uniqueKey;
            card.setAttribute("data-cc-tile-id", canon);
          }
          url = canon;
        }
        if (seen.has(canon)) continue;
        seen.add(canon);
        const condText = /\b(?:refurbished|renewed)\b/i.test(joined) ? "Refurbished" : /\b(?:used|pre-owned)\b/i.test(joined) ? "Used" : void 0;
        const triage = triageSearchCard({ title, isAuction: false, conditionText: condText }, spec);
        out.push({
          element: card,
          candidate: {
            id: canon,
            url,
            canonicalUrl: canon,
            title: title.slice(0, 180),
            store: storeLabel.slice(0, 40),
            advertisedPrice: price,
            shippingPrice: /free\s+(?:shipping|delivery)/i.test(joined) ? 0 : null,
            shippingText: /free\s+(?:shipping|delivery)/i.test(joined) ? "Free shipping" : void 0,
            conditionText: condText,
            isAuction: false,
            isPriceRange: isRange,
            triageStatus: triage.status,
            triageReason: triage.reason
          }
        });
      }
    }
    return out;
  }

  // extension/src/ios/gm.ts
  var DEFAULT_IOS_SETTINGS = {
    maxVerifyCount: 20,
    cacheTtlHours: 6
  };
  var g = globalThis;
  function getGmApi() {
    const gmObj = typeof GM !== "undefined" ? GM : g.GM;
    const xhr = gmObj && typeof gmObj.xmlHttpRequest === "function" ? gmObj.xmlHttpRequest.bind(gmObj) : typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : g.GM_xmlhttpRequest;
    const getVal = gmObj && typeof gmObj.getValue === "function" ? gmObj.getValue.bind(gmObj) : typeof GM_getValue === "function" ? GM_getValue : g.GM_getValue;
    const setVal = gmObj && typeof gmObj.setValue === "function" ? gmObj.setValue.bind(gmObj) : typeof GM_setValue === "function" ? GM_setValue : g.GM_setValue;
    const delVal = gmObj && typeof gmObj.deleteValue === "function" ? gmObj.deleteValue.bind(gmObj) : typeof GM_deleteValue === "function" ? GM_deleteValue : g.GM_deleteValue;
    const addStyle = gmObj && typeof gmObj.addStyle === "function" ? gmObj.addStyle.bind(gmObj) : void 0;
    return { gmObj, xhr, getVal, setVal, delVal, addStyle };
  }
  function gmAddStyle(css) {
    try {
      const { addStyle } = getGmApi();
      if (addStyle) {
        addStyle(css);
        return;
      }
    } catch {
    }
  }
  function withTimeout(promise, ms, fallback) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(fallback);
        }
      }, ms);
      Promise.resolve(promise).then((val) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(val);
        }
      }).catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
    });
  }
  var SETTINGS_KEY = "cheapcheck_ios_settings";
  var CACHE_KEY = "cheapcheck_ios_cache";
  var LAST_SPEC_KEY = "cheapcheck_ios_last_spec";
  var QUEUE_KEY = "cheapcheck_ios_scan_queue";
  var RETURN_DRAWER_KEY = "cheapcheck_ios_open_drawer_on_return";
  var MAX_CACHE_ENTRIES = 200;
  var QUEUE_MAX_AGE_MS = 20 * 60 * 1e3;
  async function gmGet(key, fallback) {
    const { getVal } = getGmApi();
    try {
      if (getVal) {
        const val = await withTimeout(Promise.resolve(getVal(key, void 0)), 1200, void 0);
        if (val !== void 0 && val !== null) {
          return typeof val === "string" ? JSON.parse(val) : val;
        }
      }
    } catch {
    }
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch {
    }
    return fallback;
  }
  async function gmSet(key, value) {
    const serialized = JSON.stringify(value);
    try {
      window.localStorage.setItem(key, serialized);
    } catch {
    }
    const { setVal } = getGmApi();
    try {
      if (setVal) {
        await withTimeout(Promise.resolve(setVal(key, serialized)), 1200, void 0);
      }
    } catch {
    }
  }
  async function gmDelete(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
    }
    const { delVal } = getGmApi();
    try {
      if (delVal) {
        await withTimeout(Promise.resolve(delVal(key)), 1200, void 0);
      }
    } catch {
    }
  }
  async function loadIosSettings() {
    const saved = await gmGet(SETTINGS_KEY, {});
    return {
      maxVerifyCount: Math.max(
        1,
        Math.min(50, Math.round(saved.maxVerifyCount ?? DEFAULT_IOS_SETTINGS.maxVerifyCount))
      ),
      cacheTtlHours: Math.max(
        0,
        Math.min(168, Math.round(saved.cacheTtlHours ?? DEFAULT_IOS_SETTINGS.cacheTtlHours))
      )
    };
  }
  async function saveIosSettings(patch) {
    const cur = await loadIosSettings();
    const next = {
      maxVerifyCount: Math.max(
        1,
        Math.min(50, Math.round(patch.maxVerifyCount ?? cur.maxVerifyCount))
      ),
      cacheTtlHours: Math.max(
        0,
        Math.min(168, Math.round(patch.cacheTtlHours ?? cur.cacheTtlHours))
      )
    };
    await gmSet(SETTINGS_KEY, next);
    return next;
  }
  async function saveLastSearchSpec(spec) {
    await gmSet(LAST_SPEC_KEY, { spec, savedAt: Date.now() });
  }
  async function loadLastSearchSpec(maxAgeMinutes = 60) {
    const stored = await gmGet(LAST_SPEC_KEY, null);
    if (!stored?.spec || !stored.savedAt) return null;
    if (Date.now() - stored.savedAt > maxAgeMinutes * 60 * 1e3) return null;
    return stored.spec;
  }
  async function getIosCachedPage(canonicalUrl, ttlHours) {
    const map = await gmGet(CACHE_KEY, {});
    const entry = map[canonicalUrl];
    if (!entry) return null;
    if (ttlHours > 0 && Date.now() - entry.cachedAt > ttlHours * 3600 * 1e3) {
      return null;
    }
    const p = entry.page;
    if (!p || p.status !== "ok" || !p.title || p.basePrice === null && p.variants.length === 0) {
      return null;
    }
    return p;
  }
  async function getIosCachedPageAnyAge(canonicalUrl) {
    const map = await gmGet(CACHE_KEY, {});
    return map[canonicalUrl]?.page ?? null;
  }
  async function saveIosCachedPage(canonicalUrl, page) {
    if (page.status !== "ok" || !page.title || page.basePrice === null && page.variants.length === 0) {
      return;
    }
    const map = await gmGet(CACHE_KEY, {});
    map[canonicalUrl] = { canonicalUrl, page, cachedAt: Date.now() };
    const keys = Object.keys(map);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => map[a].cachedAt - map[b].cachedAt).slice(0, keys.length - MAX_CACHE_ENTRIES).forEach((k) => {
        delete map[k];
      });
    }
    await gmSet(CACHE_KEY, map);
  }
  async function getIosCacheCount() {
    const map = await gmGet(CACHE_KEY, {});
    return Object.keys(map).length;
  }
  async function clearIosCache() {
    await gmDelete(CACHE_KEY);
  }
  function loadScanQueue() {
    try {
      const raw = window.localStorage.getItem(QUEUE_KEY);
      if (!raw) return null;
      const q = JSON.parse(raw);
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
  function saveScanQueue(queue) {
    try {
      window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
    }
  }
  function clearScanQueue() {
    try {
      window.localStorage.removeItem(QUEUE_KEY);
    } catch {
    }
  }
  function setReturnDrawerFlag(returnUrl) {
    try {
      window.localStorage.setItem(
        RETURN_DRAWER_KEY,
        JSON.stringify({ returnUrl, savedAt: Date.now() })
      );
    } catch {
    }
  }
  function consumeReturnDrawerFlag(currentUrl) {
    try {
      const raw = window.localStorage.getItem(RETURN_DRAWER_KEY);
      if (!raw) return false;
      window.localStorage.removeItem(RETURN_DRAWER_KEY);
      const parsed = JSON.parse(raw);
      if (!parsed.savedAt || Date.now() - parsed.savedAt > 5 * 60 * 1e3) return false;
      return Boolean(parsed.returnUrl && currentUrl.includes(new URL(parsed.returnUrl).pathname));
    } catch {
      return false;
    }
  }
  function isSameOrigin(targetUrl) {
    try {
      return new URL(targetUrl, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  function normalizeSameSiteOrigin(targetUrl) {
    try {
      const target = new URL(targetUrl, window.location.href);
      const cur = new URL(window.location.href);
      if (target.origin === cur.origin) return target.href;
      const stripSub = (h) => h.toLowerCase().replace(/^(?:www|m|mobile)\./, "");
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
  async function fetchPageText(url, timeoutMs = 13e3, accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8") {
    const fetchUrl = normalizeSameSiteOrigin(url);
    if (isSameOrigin(fetchUrl)) {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(fetchUrl, {
          method: "GET",
          credentials: "include",
          headers: { Accept: accept },
          signal: controller.signal
        });
        window.clearTimeout(timer);
        const text = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          finalUrl: res.url || fetchUrl,
          text
        };
      } catch (err) {
        return {
          ok: false,
          status: 0,
          finalUrl: fetchUrl,
          text: "",
          error: err.message || "Fetch failed"
        };
      }
    }
    const xhrFn = getGmApi().xhr;
    if (!xhrFn) {
      return {
        ok: false,
        status: 0,
        finalUrl: url,
        text: "",
        error: "Cross-origin fetch unavailable (tap link to verify directly on the product page)."
      };
    }
    return new Promise((resolve) => {
      try {
        xhrFn({
          method: "GET",
          url,
          headers: { Accept: accept },
          timeout: timeoutMs,
          onload: (resp) => {
            resolve({
              ok: resp.status >= 200 && resp.status < 300,
              status: resp.status,
              finalUrl: resp.finalUrl || url,
              text: resp.responseText || ""
            });
          },
          onerror: () => {
            resolve({
              ok: false,
              status: 0,
              finalUrl: url,
              text: "",
              error: "Network blocked or unavailable (tap link to check)."
            });
          },
          ontimeout: () => {
            resolve({
              ok: false,
              status: 0,
              finalUrl: url,
              text: "",
              error: "Request timed out (tap link to check)."
            });
          }
        });
      } catch (err) {
        resolve({
          ok: false,
          status: 0,
          finalUrl: url,
          text: "",
          error: err.message || "GM request failed"
        });
      }
    });
  }

  // extension/src/ios/html-parser.ts
  function detectHtmlBlockOrCaptcha(html, finalUrl, statusCode = 200) {
    const lowerUrl = finalUrl.toLowerCase();
    const sample = html.slice(0, 6e4).toLowerCase();
    if (statusCode === 403 || statusCode === 429) {
      return { blocked: true, reason: `Site limited automated fetch (HTTP ${statusCode}) \u2014 tap to check.` };
    }
    if (lowerUrl.includes("/punish") || lowerUrl.includes("login.aliexpress") || lowerUrl.includes("passport.aliexpress") || lowerUrl.includes("splashui/challenge") || lowerUrl.includes("validatecaptcha") || lowerUrl.includes("/captcha")) {
      return { blocked: true, reason: "Site requires verification or login \u2014 tap to check." };
    }
    const hasProductSchema = sample.includes('"@type":"product"') || sample.includes('"@type": "product"') || html.includes("x-item-title__mainTitle") && html.includes("x-price-primary");
    const markers = [
      [/just a moment\.\.\.|cf-browser-verification|challenge-platform/i, "Cloudflare check shown \u2014 tap to check."],
      [/pardon our interruption/i, "eBay verification check \u2014 tap to check."],
      [/baxia-dialog|nc_1_n1z|slide to verify|unusual traffic from your network/i, "Anti-bot check shown \u2014 tap to check."],
      [/enter the characters you see below|type the characters you see/i, "CAPTCHA shown \u2014 tap to check."],
      [/g-recaptcha|h-captcha|cf-turnstile/i, "CAPTCHA gate shown \u2014 tap to check."]
    ];
    for (const [rx, reason] of markers) {
      if (rx.test(sample)) {
        if (reason.includes("CAPTCHA gate") && hasProductSchema && html.length > 35e3) {
          continue;
        }
        return { blocked: true, reason };
      }
    }
    return { blocked: false };
  }
  function extractBalancedJson(source, markerRegex) {
    const match = markerRegex.exec(source);
    if (!match) return null;
    const startIdx = source.indexOf("{", match.index + match[0].length - 1);
    if (startIdx < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    for (let i = startIdx; i < Math.min(source.length, startIdx + 8e5); i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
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
  }
  function extractBalancedJsonArray(source, markerRegex) {
    const match = markerRegex.exec(source);
    if (!match) return null;
    const startIdx = source.indexOf("[", match.index + match[0].length - 1);
    if (startIdx < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    for (let i = startIdx; i < Math.min(source.length, startIdx + 4e5); i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx < 0) return null;
    try {
      const parsed = JSON.parse(source.slice(startIdx, endIdx + 1));
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  function stripTags(htmlFragment) {
    return htmlFragment.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  }
  function extractMetaContent(html, attrName, attrVal) {
    const re1 = new RegExp(
      `<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']+)["']`,
      "i"
    );
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${attrVal}["']`,
      "i"
    );
    return (html.match(re1)?.[1] || html.match(re2)?.[1] || "").trim();
  }
  function extractTitleTag(html) {
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return m ? stripTags(m[1]) : "";
  }
  function extractScriptBlocksByType(html, mimeType) {
    const out = [];
    const re = new RegExp(
      `<script[^>]+type=["']${mimeType}["'][^>]*>([\\s\\S]*?)<\\/script>`,
      "gi"
    );
    let m;
    while ((m = re.exec(html)) !== null) {
      if (m[1]?.trim()) out.push(m[1].trim());
    }
    return out;
  }
  function parseDocIfBrowser(html) {
    if (typeof DOMParser === "undefined") return null;
    try {
      return new DOMParser().parseFromString(html, "text/html");
    } catch {
      return null;
    }
  }
  function extractBalancedArrayByKey(source, keyName) {
    const re = new RegExp(`"${keyName}"\\s*:\\s*\\[`);
    const match = re.exec(source);
    if (!match) return null;
    const startIdx = source.indexOf("[", match.index + match[0].length - 1);
    if (startIdx < 0) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = startIdx; i < Math.min(source.length, startIdx + 6e5); i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(source.slice(startIdx, i + 1));
            return Array.isArray(parsed) ? parsed : null;
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }
  function parseAliExpressFetchedHtml(html, url) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const doc = parseDocIfBrowser(html);
    const metaTitle = extractMetaContent(html, "property", "og:title") || doc?.querySelector("h1")?.textContent?.trim() || extractTitleTag(html).replace(/\s*-\s*AliExpress.*$/i, "").trim();
    const rawRunParams = extractBalancedJson(html, /window\.runParams\s*=\s*\{/) ?? extractBalancedJson(html, /DCData\s*=\s*\{/) ?? extractBalancedJson(html, /__INIT_DATA__\s*=\s*\{/) ?? extractBalancedJson(
      html,
      /data\s*:\s*\{\s*"(?:productInfoComponent|skuComponent|priceComponent|actionModule)"/
    );
    const dataObj = rawRunParams && rawRunParams.data && typeof rawRunParams.data === "object" ? rawRunParams.data : rawRunParams;
    const productInfo = dataObj?.productInfoComponent ?? dataObj?.titleModule ?? {};
    const skuComp = dataObj?.skuComponent ?? dataObj?.skuModule ?? {};
    const priceComp = dataObj?.priceComponent ?? dataObj?.priceModule ?? {};
    const shipComp = dataObj?.shippingComponent ?? dataObj?.shippingModule ?? {};
    const propList = skuComp.productSKUPropertyList ?? extractBalancedArrayByKey(html, "productSKUPropertyList") ?? [];
    const priceList = priceComp.skuPriceList ?? skuComp.skuPriceList ?? extractBalancedArrayByKey(html, "skuPriceList") ?? [];
    if (priceList.length > 0) {
      const title = typeof productInfo.subject === "string" && productInfo.subject.trim() || typeof dataObj?.subject === "string" && dataObj.subject.trim() || metaTitle;
      const propMap = /* @__PURE__ */ new Map();
      for (const prop of propList) {
        const propName = prop.skuPropertyName?.trim() || "Option";
        for (const val of prop.skuPropertyValues ?? []) {
          const valueName = val.propertyValueDisplayName?.trim() || val.propertyValueName?.trim() || val.skuPropertyTips?.trim() || "";
          if (!valueName) continue;
          if (val.propertyValueId !== void 0) {
            propMap.set(String(val.propertyValueId), { propName, valueName });
          }
          if (val.propertyValueIdLong !== void 0) {
            propMap.set(String(val.propertyValueIdLong), { propName, valueName });
          }
          if (prop.skuPropertyId !== void 0 && val.propertyValueId !== void 0) {
            propMap.set(`${prop.skuPropertyId}:${val.propertyValueId}`, { propName, valueName });
          }
        }
      }
      let shippingPrice = null;
      let shippingNote;
      const shipJson = JSON.stringify(shipComp);
      if (/free\s+shipping/i.test(shipJson)) {
        shippingPrice = 0;
        shippingNote = "Free shipping";
      } else {
        const feeMatch = shipJson.match(
          /"(?:freightAmount|shippingFee|amount)"\s*:\s*\{[^}]*"value"\s*:\s*([0-9.]+)/i
        );
        if (feeMatch) shippingPrice = parsePriceNumber(feeMatch[1]);
      }
      const variants = [];
      for (let i = 0; i < priceList.length; i++) {
        const entry = priceList[i];
        const skuVal = entry.skuVal;
        if (!skuVal) continue;
        const price = parsePriceNumber(skuVal.skuActivityAmount?.value) ?? parsePriceNumber(skuVal.actSkuCalPrice) ?? parsePriceNumber(skuVal.skuActivityAmount?.formatedAmount) ?? parsePriceNumber(skuVal.skuAmount?.value) ?? parsePriceNumber(skuVal.skuCalPrice) ?? parsePriceNumber(skuVal.skuAmount?.formatedAmount);
        const currency = skuVal.skuActivityAmount?.currency || skuVal.skuAmount?.currency || "USD";
        const qty = skuVal.availQuantity ?? skuVal.inventory;
        const inStock = entry.salable !== false && (typeof qty === "number" ? qty > 0 : true);
        const attrs = {};
        const labelParts = [];
        if (entry.skuAttr) {
          for (const seg of entry.skuAttr.split(";")) {
            const [pair, hashLabel] = seg.split("#");
            const mapped = propMap.get(pair) ?? propMap.get(pair.split(":")[1] || "");
            const cleanHash = hashLabel?.trim();
            if (mapped) {
              attrs[mapped.propName] = cleanHash || mapped.valueName;
              labelParts.push(`${mapped.propName}: ${cleanHash || mapped.valueName}`);
            } else if (cleanHash) {
              labelParts.push(cleanHash);
            }
          }
        } else if (entry.skuPropIds) {
          for (const idPart of entry.skuPropIds.split(",")) {
            const mapped = propMap.get(idPart.trim());
            if (mapped) {
              attrs[mapped.propName] = mapped.valueName;
              labelParts.push(`${mapped.propName}: ${mapped.valueName}`);
            }
          }
        }
        variants.push({
          id: String(entry.skuIdStr || entry.skuId || `ali-${i}`),
          label: labelParts.length > 0 ? labelParts.join(" | ") : `SKU ${i + 1}`,
          attributes: attrs,
          price,
          currency,
          shippingPrice,
          inStock
        });
      }
      if (variants.length > 0) {
        const inStockPrices = variants.filter((v) => v.inStock && v.price !== null).map((v) => v.price);
        return {
          url,
          finalUrl: url,
          store: "AliExpress",
          extractor: "aliexpress",
          status: "ok",
          title,
          description: title,
          basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : null,
          currency: variants[0]?.currency || "USD",
          shippingPrice,
          shippingNote,
          condition: detectConditionFromText(title),
          isAuction: false,
          inStock: variants.some((v) => v.inStock),
          variants,
          extractedAt: now
        };
      }
    }
    return null;
  }
  function parseFacebookFetchedHtml(html, url) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const itemId = url.match(/\/marketplace\/item\/(\d+)/i)?.[1] || "";
    const scripts = extractScriptBlocksByType(html, "application/json");
    let relayHit = null;
    const walk = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 22) return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = walk(item, depth + 1);
          if (found) return found;
        }
        return null;
      }
      const rec = node;
      if (typeof rec.marketplace_listing_title === "string" && rec.marketplace_listing_title.trim()) {
        const recId = String(rec.id ?? rec.listing_id ?? "");
        const lp = rec.listing_price;
        const fp = rec.formatted_price;
        const rd = rec.redacted_description;
        const cand = {
          title: rec.marketplace_listing_title.trim(),
          price: parsePriceNumber(lp?.amount) ?? parsePriceNumber(lp?.formatted_amount) ?? parsePriceNumber(fp?.text) ?? null,
          description: typeof rd?.text === "string" ? rd.text.trim() : void 0,
          isSold: rec.is_sold === true,
          isPending: rec.is_pending === true,
          condition: typeof rec.condition === "string" ? rec.condition : void 0
        };
        if (itemId && recId === itemId) return cand;
        if (!relayHit) relayHit = cand;
      }
      for (const val of Object.values(rec)) {
        if (val && typeof val === "object") {
          const found = walk(val, depth + 1);
          if (found) return found;
        }
      }
      return null;
    };
    for (const raw of scripts) {
      if (!raw.includes("marketplace_listing_title")) continue;
      try {
        const exact = walk(JSON.parse(raw), 0);
        if (exact) {
          relayHit = exact;
          break;
        }
      } catch {
      }
    }
    if (!relayHit?.title) return null;
    return {
      url,
      finalUrl: url,
      store: "Facebook Marketplace",
      extractor: "facebook",
      status: "ok",
      title: relayHit.title,
      description: relayHit.description || relayHit.title,
      specsText: relayHit.condition ? `Condition: ${relayHit.condition}` : void 0,
      basePrice: relayHit.price ?? null,
      currency: "USD",
      shippingPrice: null,
      condition: detectConditionFromText(`${relayHit.condition || ""} ${relayHit.title}`),
      isAuction: false,
      inStock: !(relayHit.isSold || relayHit.isPending),
      variants: [],
      extractedAt: now
    };
  }
  function parseJsonLdFromHtml(html) {
    const variants = [];
    let title = "";
    let description = "";
    let price = null;
    let currency = "USD";
    let inStock = true;
    let condition = "unknown";
    const scripts = extractScriptBlocksByType(html, "application/ld\\+json");
    for (const raw of scripts) {
      try {
        const parsed = JSON.parse(raw);
        const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== "object") continue;
          if (Array.isArray(node["@graph"])) stack.push(...node["@graph"]);
          const t = node["@type"];
          const isProd = t === "Product" || t === "ProductGroup" || Array.isArray(t) && (t.includes("Product") || t.includes("ProductGroup"));
          if (!isProd) continue;
          if (typeof node.name === "string" && !title) title = node.name.trim();
          if (typeof node.description === "string" && !description) {
            description = node.description.trim();
          }
          if (typeof node.itemCondition === "string") {
            const c = detectConditionFromText(node.itemCondition);
            if (c !== "unknown") condition = c;
          }
          if (Array.isArray(node.hasVariant)) {
            node.hasVariant.forEach((v, idx) => {
              const offer2 = Array.isArray(v.offers) ? v.offers[0] : v.offers;
              const p = parsePriceNumber(offer2?.price ?? offer2?.lowPrice);
              const avail = String(offer2?.availability ?? "");
              variants.push({
                id: String(v.sku || `ld-${idx}`),
                label: String(v.name || v.model || `Variant ${idx + 1}`),
                attributes: {},
                price: p,
                currency: String(offer2?.priceCurrency || "USD"),
                shippingPrice: null,
                inStock: !/outofstock|soldout/i.test(avail)
              });
            });
          }
          const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
          if (offer && typeof offer === "object") {
            const p = parsePriceNumber(offer.price ?? offer.lowPrice);
            if (p !== null && price === null) price = p;
            if (typeof offer.priceCurrency === "string") currency = offer.priceCurrency;
            if (/outofstock|soldout/i.test(String(offer.availability ?? ""))) inStock = false;
            if (typeof offer.itemCondition === "string" && condition === "unknown") {
              condition = detectConditionFromText(offer.itemCondition);
            }
          }
        }
      } catch {
      }
    }
    return { title, description, price, currency, inStock, condition, variants };
  }
  function extractEbayPriceFromNode(node) {
    if (node === null || node === void 0) return null;
    if (typeof node === "number" || typeof node === "string") return parsePriceNumber(node);
    if (typeof node !== "object") return null;
    const rec = node;
    if (rec.value !== void 0) {
      const p = extractEbayPriceFromNode(rec.value);
      if (p !== null) return p;
    }
    if (Array.isArray(rec.textSpans)) {
      const joined = rec.textSpans.map((s) => s && typeof s === "object" ? String(s.text ?? "") : "").join(" ").trim();
      const p = parsePriceNumber(joined);
      if (p !== null) return p;
    }
    for (const key of ["displayPrice", "convertedFromValue", "amount", "price", "rawValue"]) {
      if (rec[key] !== void 0) {
        const p = extractEbayPriceFromNode(rec[key]);
        if (p !== null) return p;
      }
    }
    return null;
  }
  function extractEbayCurrencyFromNode(node) {
    if (!node || typeof node !== "object") return "USD";
    const rec = node;
    if (typeof rec.currency === "string" && rec.currency.trim()) return rec.currency.trim();
    if (rec.value && typeof rec.value === "object") {
      const inner = rec.value.currency;
      if (typeof inner === "string" && inner.trim()) return inner.trim();
    }
    return "USD";
  }
  function parseEbayMskuFromHtml(html, shippingPrice) {
    const mskuObj = extractBalancedJson(html, /"(?:MSKU|msku|itmVarModel|itmVarModelV2)"\s*:\s*\{/) ?? null;
    const variationsMap = mskuObj?.variationsMap ?? mskuObj?.itemVariationsMap ?? extractBalancedJson(html, /"(?:variationsMap|itemVariationsMap)"\s*:\s*\{/);
    if (!variationsMap || Object.keys(variationsMap).length === 0) return [];
    const menuItemMap = mskuObj?.menuItemMap ?? extractBalancedJson(html, /"menuItemMap"\s*:\s*\{/) ?? {};
    const variationCombinations = mskuObj?.variationCombinations ?? extractBalancedJson(html, /"variationCombinations"\s*:\s*\{/) ?? {};
    const selectMenus = (Array.isArray(mskuObj?.selectMenus) ? mskuObj.selectMenus : null) ?? (Array.isArray(mskuObj?.menuModels) ? mskuObj.menuModels : null) ?? extractBalancedJsonArray(html, /"(?:selectMenus|menuModels)"\s*:\s*\[/) ?? [];
    const menuNameByIdx = [];
    const menuNameByMenuId = /* @__PURE__ */ new Map();
    const menuNameByItemId = /* @__PURE__ */ new Map();
    selectMenus.forEach((rawMenu, idx) => {
      if (!rawMenu || typeof rawMenu !== "object") return;
      const m = rawMenu;
      const name = typeof m.displayLabel === "string" && m.displayLabel.trim() || typeof m.displayName === "string" && m.displayName.trim() || typeof m.name === "string" && m.name.trim() || typeof m.label === "string" && m.label.trim() || `Option ${idx + 1}`;
      menuNameByIdx[idx] = name;
      if (m.menuId !== void 0) menuNameByMenuId.set(String(m.menuId), name);
      if (Array.isArray(m.menuItemIds)) {
        for (const id of m.menuItemIds) {
          menuNameByItemId.set(String(id), name);
        }
      }
    });
    const itemLabelById = /* @__PURE__ */ new Map();
    const attrsByVarId = /* @__PURE__ */ new Map();
    const addVarAttr = (varId, key, val) => {
      if (!val.trim()) return;
      const cur = attrsByVarId.get(varId) ?? {};
      cur[key] = val.trim();
      attrsByVarId.set(varId, cur);
    };
    for (const [itemId, rawItem] of Object.entries(menuItemMap)) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const textSpans = rawItem.label?.textSpans;
      const spanText = Array.isArray(textSpans) ? textSpans.map((s) => s && typeof s === "object" ? String(s.text ?? "") : "").join(" ").trim() : "";
      const displayName = typeof rawItem.displayName === "string" && rawItem.displayName.trim() || typeof rawItem.valueName === "string" && rawItem.valueName.trim() || typeof rawItem.name === "string" && rawItem.name.trim() || spanText || "";
      if (!displayName) continue;
      itemLabelById.set(itemId, displayName);
      const menuKey = menuNameByItemId.get(itemId) || (rawItem.menuId !== void 0 ? menuNameByMenuId.get(String(rawItem.menuId)) : void 0) || (itemId.includes("_") ? menuNameByMenuId.get(itemId.split("_")[0]) : void 0) || `Option`;
      if (Array.isArray(rawItem.matchingVariationIds)) {
        for (const rawVid of rawItem.matchingVariationIds) {
          addVarAttr(String(rawVid), menuKey, displayName);
        }
      }
    }
    for (const [comboKey, rawVarId] of Object.entries(variationCombinations)) {
      const varId = String(rawVarId);
      let parts = comboKey.split(/[:;,]/).filter(Boolean);
      if (parts.length === 1 && comboKey.includes("_") && !itemLabelById.has(comboKey)) {
        parts = comboKey.split("_").filter(Boolean);
      }
      parts.forEach((partId, idx) => {
        const val = itemLabelById.get(partId);
        if (!val) return;
        const key = menuNameByItemId.get(partId) || (partId.includes("_") ? menuNameByMenuId.get(partId.split("_")[0]) : void 0) || menuNameByIdx[idx] || `Option ${idx + 1}`;
        addVarAttr(varId, key, val);
      });
    }
    const variants = [];
    for (const [varId, info] of Object.entries(variationsMap)) {
      if (!info || typeof info !== "object") continue;
      const attrs = { ...attrsByVarId.get(varId) ?? {} };
      const traits = info.traitValuesMap ?? {};
      for (const [k, rawVal] of Object.entries(traits)) {
        const strVal = String(rawVal);
        attrs[k] = itemLabelById.get(strVal) ?? strVal;
      }
      const binModel = info.binModel;
      const price = extractEbayPriceFromNode(binModel?.price) ?? extractEbayPriceFromNode(info.displayPrice) ?? extractEbayPriceFromNode(info.price) ?? extractEbayPriceFromNode(info.priceModel?.price) ?? extractEbayPriceFromNode(info.convertedFromValue) ?? extractEbayPriceFromNode(info.buyItNowPrice);
      const currency = extractEbayCurrencyFromNode(binModel?.price) || extractEbayCurrencyFromNode(info.price) || "USD";
      const qtyNode = info.quantity;
      let inStock = true;
      if (info.outOfStock === true || info.inStock === false) inStock = false;
      if (/out_of_stock|sold_out/i.test(String(info.stockState ?? info.availabilityStatus ?? ""))) {
        inStock = false;
      }
      if (info.quantityAvailable !== void 0 && Number(info.quantityAvailable) <= 0) {
        inStock = false;
      }
      if (typeof qtyNode === "number" && qtyNode <= 0) {
        inStock = false;
      } else if (qtyNode && typeof qtyNode === "object") {
        if (qtyNode.outOfStock === true) inStock = false;
        if (qtyNode.available !== void 0 && Number(qtyNode.available) <= 0) inStock = false;
        if (Array.isArray(qtyNode.textSpans) && /out of stock|0 available|sold out/i.test(JSON.stringify(qtyNode.textSpans))) {
          inStock = false;
        }
      }
      const label = Object.entries(attrs).map(([k, v]) => `${k}: ${v}`).join(" | ");
      variants.push({
        id: varId,
        label: label || `Option ${varId}`,
        attributes: attrs,
        price,
        currency,
        shippingPrice,
        inStock
      });
    }
    return variants;
  }
  function parseEbayFetchedHtml(html, url) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const doc = parseDocIfBrowser(html);
    const ld = parseJsonLdFromHtml(html);
    const title = doc?.querySelector("h1.x-item-title__mainTitle span, h1.x-item-title__mainTitle")?.textContent?.trim() || ld.title || extractMetaContent(html, "property", "og:title").replace(/\s*\|\s*eBay$/i, "").trim() || extractTitleTag(html).replace(/\s*\|\s*eBay$/i, "").trim();
    const bodyText = doc ? (doc.body?.textContent || "").replace(/\s+/g, " ").slice(0, 12e3) : stripTags(html.slice(0, 8e4)).slice(0, 12e3);
    const condText = doc?.querySelector('.x-item-condition-text .ux-textspans, [data-testid="x-item-condition-text"]')?.textContent?.trim() || "";
    const condition = detectConditionFromText(condText) !== "unknown" ? detectConditionFromText(condText) : ld.condition !== "unknown" ? ld.condition : detectConditionFromText(title);
    const hasBid = Boolean(doc?.querySelector('[data-testid="x-bid-action"], #bidBtn_btn')) || /data-testid="x-bid-action"|id="bidBtn_btn"/i.test(html);
    const hasBin = Boolean(doc?.querySelector('[data-testid="x-bin-action"], #binBtn_btn')) || /data-testid="x-bin-action"|id="binBtn_btn"|Buy It Now/i.test(html);
    const isAuction = hasBid && !hasBin;
    const binPriceText = doc?.querySelector('[data-testid="x-bin-price"] .ux-textspans, .x-price-primary .ux-textspans')?.textContent?.trim() || "";
    const basePrice = parsePriceNumber(binPriceText) ?? ld.price;
    const shipText = doc?.querySelector('.ux-labels-values--shipping .ux-labels-values__values, [data-testid="x-shipping-cost"]')?.textContent?.replace(/\s+/g, " ").trim() || "";
    let shippingPrice = null;
    let shippingNote;
    if (/\bfree\b/i.test(shipText)) {
      shippingPrice = 0;
      shippingNote = "Free shipping";
    } else if (shipText) {
      shippingPrice = parsePriceNumber(shipText);
      shippingNote = shipText.slice(0, 70);
    }
    const specsText = doc ? Array.from(
      doc.querySelectorAll(
        ".ux-layout-section-evo__item--table-view .ux-labels-values, #viTabs_0_is tr"
      )
    ).map((el) => (el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ").slice(0, 2e3) : "";
    const mskuVariants = parseEbayMskuFromHtml(html, shippingPrice);
    const finalVariants = mskuVariants.length > 0 ? mskuVariants : ld.variants;
    const hasMultiVariationMarkers = Boolean(
      doc?.querySelector(
        '[data-testid="x-msku-evo"], .x-msku-evo, .x-msku__box-cont, select.x-msku__select-box, select[id^="msku-sel-"]'
      )
    ) || /x-msku-evo|x-msku__box-cont|x-msku__select-box|msku-sel-|"variationsMap"|"variationCombinations"|"itemVariationsMap"/i.test(
      html
    );
    if (hasMultiVariationMarkers && finalVariants.length === 0) {
      return {
        url,
        finalUrl: url,
        store: "eBay",
        extractor: "ebay",
        status: "error",
        blockReason: "eBay multi-variation listing detected, but option pricing could not be parsed (tap to check live).",
        title,
        description: extractMetaContent(html, "name", "description") || ld.description || title,
        specsText: specsText || void 0,
        basePrice: null,
        currency: ld.currency || "USD",
        shippingPrice,
        shippingNote,
        condition,
        isAuction,
        inStock: true,
        variants: [],
        extractedAt: now
      };
    }
    const ended = /\bthis listing has ended\b|\bout of stock\b|\bitem was sold\b/i.test(bodyText) || !ld.inStock;
    return {
      url,
      finalUrl: url,
      store: "eBay",
      extractor: "ebay",
      status: "ok",
      title,
      description: extractMetaContent(html, "name", "description") || ld.description || title,
      specsText: specsText || void 0,
      basePrice,
      currency: ld.currency || "USD",
      shippingPrice,
      shippingNote,
      condition,
      isAuction,
      inStock: finalVariants.length > 0 ? finalVariants.some((v) => v.inStock) && !ended : !ended,
      variants: finalVariants,
      extractedAt: now
    };
  }
  function parseFetchedProductHtml(html, url, statusCode = 200) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const store = extractStoreName(url);
    const block = detectHtmlBlockOrCaptcha(html, url, statusCode);
    if (block.blocked) {
      return {
        url,
        finalUrl: url,
        store,
        extractor: "generic",
        status: "blocked",
        blockReason: block.reason,
        title: "",
        description: "",
        basePrice: null,
        currency: "USD",
        shippingPrice: null,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: now
      };
    }
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = "";
    }
    if (host.includes("aliexpress.")) {
      const ali = parseAliExpressFetchedHtml(html, url);
      if (ali) return ali;
      return {
        url,
        finalUrl: url,
        store: "AliExpress",
        extractor: "aliexpress",
        status: "blocked",
        blockReason: "SKU pricing loads dynamically \u2014 tap to scan variants live on the page.",
        title: extractMetaContent(html, "property", "og:title") || extractTitleTag(html),
        description: "",
        basePrice: null,
        currency: "USD",
        shippingPrice: null,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: now
      };
    }
    if (host.includes("ebay.")) {
      return parseEbayFetchedHtml(html, url);
    }
    if (host.includes("facebook.")) {
      const fb = parseFacebookFetchedHtml(html, url);
      if (fb) return fb;
      return {
        url,
        finalUrl: url,
        store: "Facebook Marketplace",
        extractor: "facebook",
        status: "blocked",
        blockReason: "Listing loads dynamically \u2014 tap to verify live on Facebook Marketplace.",
        title: extractMetaContent(html, "property", "og:title") || extractTitleTag(html),
        description: "",
        basePrice: null,
        currency: "USD",
        shippingPrice: null,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: now
      };
    }
    const doc = parseDocIfBrowser(html);
    const ld = parseJsonLdFromHtml(html);
    const title = (host.includes("mercari.") ? doc?.querySelector('h1[data-testid="ItemName"], [data-testid="ItemName"]')?.textContent?.trim() : "") || (host.includes("amazon.") ? doc?.querySelector("#productTitle")?.textContent?.trim() : "") || ld.title || extractMetaContent(html, "property", "og:title").replace(/\s*\|\s*Mercari$/i, "").trim() || doc?.querySelector("h1")?.textContent?.trim() || extractTitleTag(html);
    const description = (host.includes("mercari.") ? doc?.querySelector('[data-testid="ItemDescription"]')?.textContent?.replace(/\s+/g, " ").trim() : "") || ld.description || extractMetaContent(html, "name", "description") || title;
    let specsText = "";
    if (doc) {
      const specSel = host.includes("mercari.") ? '[data-testid="ItemDetails"], [data-testid="ItemDetailsAttributes"], [data-testid="ItemAttributes"], [data-testid="ItemSpecs"]' : '#productOverview_feature_div, #feature-bullets, #productDetails_techSpec_section_1, [class*="spec" i] table';
      specsText = Array.from(doc.querySelectorAll(specSel)).map((el) => (el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" | ").slice(0, 2e3);
    }
    let domPrice = ld.price;
    if (domPrice === null) {
      domPrice = parsePriceNumber(extractMetaContent(html, "property", "product:price:amount"));
    }
    if (domPrice === null && doc) {
      const priceEls = Array.from(
        doc.querySelectorAll(
          '[data-testid="ItemPrice"], [data-qa="productpage-product-price"], [data-test="product-price"], .a-price .a-offscreen, [itemprop="price"], [class*="product-price"], [class*="sale-price"], .price'
        )
      );
      for (const el of priceEls) {
        const txt = (el.getAttribute("content") || el.textContent || "").replace(/\s+/g, " ").trim();
        if (!txt || /\/mo\b|per\s+month|monthly|payments?\s+of|affirm|klarna|afterpay/i.test(txt)) {
          continue;
        }
        const p = parsePriceNumber(txt);
        if (p !== null && p > 0) {
          domPrice = p;
          break;
        }
      }
    }
    const bodySample = doc ? (doc.body?.textContent || "").replace(/\s+/g, " ").slice(0, 3e3) : stripTags(html.slice(0, 2e4)).slice(0, 3e3);
    const isSold = !ld.inStock || Boolean(doc?.querySelector('[data-testid="SoldOutBadge"]')) || /\bthis\s+item\s+has\s+sold\b|\bitem\s+is\s+sold\b/i.test(bodySample);
    return {
      url,
      finalUrl: url,
      store,
      extractor: host.includes("mercari.") ? "mercari" : host.includes("amazon.") ? "amazon" : ld.price !== null || ld.variants.length > 0 ? "jsonld" : "generic",
      status: domPrice !== null || ld.variants.length > 0 || isSold ? "ok" : "blocked",
      blockReason: domPrice === null && ld.variants.length === 0 && !isSold ? "Price loads via JS \u2014 tap link to scan live on page." : void 0,
      title,
      description: description.slice(0, 2e3),
      specsText: specsText || void 0,
      basePrice: domPrice,
      currency: ld.currency || "USD",
      shippingPrice: /free\s+shipping/i.test(bodySample) ? 0 : null,
      condition: ld.condition !== "unknown" ? ld.condition : detectConditionFromText(title),
      isAuction: false,
      inStock: !isSold,
      variants: ld.variants,
      extractedAt: now
    };
  }
  async function fetchAndExtractProduct(url) {
    try {
      const u = new URL(url);
      if (/\/products\/[^/?#]+/i.test(u.pathname)) {
        const jsonRes = await fetchPageText(
          `${u.origin}${u.pathname.replace(/\/$/, "")}.json`,
          8e3,
          "application/json"
        );
        if (jsonRes.ok && jsonRes.text.trim().startsWith("{")) {
          const parsed = JSON.parse(jsonRes.text);
          if (parsed.product?.title) {
            const variants = (parsed.product.variants ?? []).map((v, idx) => ({
              id: String(v.id ?? `shop-${idx}`),
              label: v.title && v.title !== "Default Title" ? v.title : parsed.product?.title || `Option ${idx + 1}`,
              attributes: {},
              price: parsePriceNumber(v.price),
              currency: "USD",
              shippingPrice: null,
              inStock: v.available !== false
            }));
            const inStockPrices = variants.filter((v) => v.inStock && v.price !== null).map((v) => v.price);
            return {
              url,
              finalUrl: url,
              store: extractStoreName(url),
              extractor: "shopify",
              status: "ok",
              title: parsed.product.title.trim(),
              description: parsed.product.title.trim(),
              basePrice: inStockPrices.length > 0 ? Math.min(...inStockPrices) : variants[0]?.price ?? null,
              currency: "USD",
              shippingPrice: null,
              condition: detectConditionFromText(parsed.product.title),
              isAuction: false,
              inStock: inStockPrices.length > 0 || variants.length === 0,
              variants: variants.length > 1 ? variants : [],
              extractedAt: (/* @__PURE__ */ new Date()).toISOString()
            };
          }
        }
      }
    } catch {
    }
    const resp = await fetchPageText(url, 13e3);
    if (!resp.text) {
      return {
        url,
        finalUrl: resp.finalUrl || url,
        store: extractStoreName(url),
        extractor: "generic",
        status: "blocked",
        blockReason: resp.error || "Could not fetch page \u2014 tap to check directly.",
        title: "",
        description: "",
        basePrice: null,
        currency: "USD",
        shippingPrice: null,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        variants: [],
        extractedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    return parseFetchedProductHtml(resp.text, resp.finalUrl || url, resp.status);
  }

  // extension/src/ios/mobile-parsers.ts
  var GENERIC_FB_SEARCH_LABELS = /^(?:search|search\s+marketplace|search\s+facebook|filters?|sort(?:\s+by)?|local|shipping|clear|back|close|marketplace|today'?s\s+picks|categories|sell|inbox|profile|your\s+listings|saved|notifications?|menu|home|cancel|done)$/i;
  var FB_TYPED_QUERY_STORAGE_KEY = "cheapcheck_ios_fb_typed_query";
  function sanitizeExtractedQuery(raw) {
    if (!raw) return "";
    const cleaned = raw.replace(/[\uE000-\uF8FF\uFFFD\u0000-\u001F\u007F-\u009F\u200B-\u200F\uFEFF]/g, "").replace(/[\u{F0000}-\u{10FFFF}]/gu, "").replace(/\s+/g, " ").trim();
    if (cleaned.length < 2 || cleaned.length > 90) return "";
    if (!/[a-z0-9]/i.test(cleaned)) return "";
    if (GENERIC_FB_SEARCH_LABELS.test(cleaned)) return "";
    if (/^(?:US\s*)?\$[\d,]+(?:\.\d{2})?$/i.test(cleaned)) return "";
    if (/^[A-Za-z .'-]+,\s*[A-Z]{2}(?:\s*·.*)?$/.test(cleaned)) return "";
    return cleaned;
  }
  function saveTypedFacebookQuery(query) {
    const clean = sanitizeExtractedQuery(query);
    if (!clean) return;
    try {
      window.sessionStorage.setItem(
        FB_TYPED_QUERY_STORAGE_KEY,
        JSON.stringify({ query: clean, savedAt: Date.now() })
      );
    } catch {
    }
  }
  function loadTypedFacebookQuery(maxAgeMinutes = 45) {
    try {
      const raw = window.sessionStorage.getItem(FB_TYPED_QUERY_STORAGE_KEY);
      if (!raw) return "";
      const parsed = JSON.parse(raw);
      if (!parsed.query || !parsed.savedAt) return "";
      if (Date.now() - parsed.savedAt > maxAgeMinutes * 60 * 1e3) return "";
      return sanitizeExtractedQuery(parsed.query);
    } catch {
      return "";
    }
  }
  function isFacebookMarketplaceActiveInDom(doc) {
    if (!doc) return false;
    if (/\bmarketplace\b/i.test(doc.title || "")) return true;
    if (doc.querySelector(
      'input[placeholder*="Search Marketplace" i], input[aria-label*="Search Marketplace" i], [role="button"][aria-label*="Search Marketplace" i]'
    )) {
      return true;
    }
    if (doc.querySelector(
      '[aria-label*="Marketplace" i][aria-current="page"], [aria-label*="Marketplace" i][aria-selected="true"]'
    )) {
      return true;
    }
    const itemLinks = doc.querySelectorAll(
      'a[href*="/marketplace/item/"], a[href*="/commerce/listing/"]'
    );
    if (itemLinks.length >= 2) return true;
    const headings = Array.from(doc.querySelectorAll('h1, h2, [role="heading"]'));
    const hasMarketplaceHeading = headings.some(
      (el) => /^(?:marketplace|today'?s\s+picks|marketplace\s+search)$/i.test((el.textContent || "").trim())
    );
    if (hasMarketplaceHeading) return true;
    return false;
  }
  function detectPageMode(urlStr, doc) {
    try {
      const u = new URL(urlStr);
      const host = u.hostname.toLowerCase();
      const path = u.pathname.toLowerCase();
      if (host.includes("aliexpress.") && /\/item\/\d+\.html/i.test(path)) return "product";
      if (host.includes("ebay.") && /\/itm\//i.test(path)) return "product";
      if (host.includes("facebook.") && /\/marketplace\/item\/\d+/i.test(path)) return "product";
      if (host.includes("mercari.") && /\/(?:us\/)?item\/[a-z0-9]+/i.test(path)) return "product";
      if (host.includes("amazon.") && /\/(?:dp|gp\/product)\/[a-z0-9]{10}/i.test(path)) return "product";
      if (host.includes("backmarket.") && /\/p\//i.test(path)) return "product";
      if (/\/products\/[^/?#]+/i.test(path)) return "product";
      const query = extractMobileSearchQuery(urlStr, doc);
      if (query) return "search";
      if (host.includes("facebook.") && (/\/marketplace/i.test(path) || isFacebookMarketplaceActiveInDom(doc))) {
        return "search";
      }
      return "other";
    } catch {
      return "other";
    }
  }
  function extractMobileSearchQuery(urlStr, doc) {
    const base = extractSearchQueryFromUrl(urlStr, doc);
    if (base) return base;
    try {
      const u = new URL(urlStr);
      const host = u.hostname.toLowerCase();
      if (host.includes("aliexpress.")) {
        const kw = u.searchParams.get("keywords") || u.searchParams.get("keyword");
        if (kw) return kw.trim();
      }
      if (host.includes("facebook.") && doc && (/\/marketplace/i.test(u.pathname) || isFacebookMarketplaceActiveInDom(doc))) {
        const explicitInputs = Array.from(
          doc.querySelectorAll(
            'input[placeholder*="Search Marketplace" i], input[aria-label*="Search Marketplace" i], input[type="search"], input[role="searchbox"]'
          )
        );
        for (const inp of explicitInputs) {
          if (inp.closest("#cheapcheck-ios-root, #cheapcheck-ext-root")) continue;
          const val = sanitizeExtractedQuery(inp.value || "");
          if (val) return val;
        }
        const allInputs = Array.from(
          doc.querySelectorAll('input[type="text"], input:not([type])')
        );
        for (const inp of allInputs) {
          if (inp.closest("#cheapcheck-ios-root, #cheapcheck-ext-root")) continue;
          const rect = typeof inp.getBoundingClientRect === "function" ? inp.getBoundingClientRect() : null;
          if (rect && (rect.width < 40 || rect.top < -10 || rect.top > 220)) continue;
          const val = sanitizeExtractedQuery(inp.value || "");
          if (val) return val;
        }
        const titleMatch = (doc.title || "").match(/^(?:\(\d+\)\s*)?(.+?)\s*[-–|]\s*Marketplace\b/i) || (doc.title || "").match(/Search(?: results)? for\s+["“']?([^"”'|]+)["”']?/i);
        if (titleMatch?.[1]) {
          const cleaned = sanitizeExtractedQuery(titleMatch[1]);
          if (cleaned) return cleaned;
        }
        const searchButtons = Array.from(
          doc.querySelectorAll(
            '[role="search"] [role="button"], [aria-label*="Search Marketplace" i]'
          )
        );
        for (const btn of searchButtons) {
          if (btn.closest("#cheapcheck-ios-root, #cheapcheck-ext-root")) continue;
          const txt = sanitizeExtractedQuery(btn.textContent || "");
          if (txt) return txt;
        }
        const remembered = loadTypedFacebookQuery(45);
        if (remembered) return remembered;
      }
      return "";
    } catch {
      return "";
    }
  }
  function scanMobileSearchPage(doc, pageUrl, spec) {
    return scanSearchPage(doc, pageUrl, spec);
  }

  // extension/src/ios/userscript.ts
  var HOST_ROOT_ID = "cheapcheck-ios-root";
  var BADGE_ATTR = "data-cc-ios-badge";
  var pageMode = "other";
  var settings = { ...DEFAULT_IOS_SETTINGS };
  var cacheCount = 0;
  var currentQuery = "";
  var currentSpec = parseQueryToSpec("");
  var scannedCards = [];
  var resultsByCanon = /* @__PURE__ */ new Map();
  var activeRunToken = null;
  var progressText = "";
  var progressDone = 0;
  var progressTotal = 0;
  var drawerOpen = false;
  var minimized = false;
  var condFilter = "all";
  var sortMode = "price";
  var showRejected = false;
  var expandedIds = /* @__PURE__ */ new Set();
  var liveProductPage = null;
  var liveProductSpec = null;
  var liveProductVerdict = null;
  var productScanning = false;
  var activeQueue = null;
  var queueAdvanceTimer = null;
  var queuePauseReason = "";
  var QUEUE_POST_SCAN_DELAY_MS = 2200;
  var lastUrl = window.location.href;
  var S = {
    root: "position:fixed !important;bottom:80px !important;left:10px !important;right:10px !important;z-index:2147483647 !important;pointer-events:none !important;display:flex !important;justify-content:flex-end !important;font-family:-apple-system,BlinkMacSystemFont,sans-serif !important;font-size:13px !important;line-height:1.35 !important;color:#e2e8f0 !important;text-align:left !important;",
    pill: "pointer-events:auto !important;display:inline-flex !important;align-items:center !important;gap:6px !important;background:#0f172a !important;color:#f8fafc !important;border:1px solid #334155 !important;border-radius:999px !important;padding:8px 11px !important;max-width:100% !important;box-shadow:0 8px 26px rgba(0,0,0,0.5) !important;font-size:12px !important;",
    dot: "width:8px;height:8px;border-radius:50%;flex-shrink:0;display:inline-block;",
    pillText: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#f8fafc;",
    btn: "border:1px solid #334155;background:#1e293b;color:#f8fafc;padding:5px 9px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;",
    btnPrimary: "border:1px solid #2563eb;background:#2563eb;color:#ffffff;padding:5px 10px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;",
    btnDanger: "border:1px solid #ef4444;background:#7f1d1d;color:#fecaca;padding:5px 9px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0;margin:0;line-height:1.2;",
    sheet: "pointer-events:auto !important;width:100%;max-width:520px;max-height:74vh;display:flex;flex-direction:column;background:#0b1120;color:#e2e8f0;border:1px solid #334155;border-radius:16px;box-shadow:0 18px 50px rgba(0,0,0,0.65);overflow:hidden;font-size:13px;",
    sheetHead: "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:#111827;border-bottom:1px solid #1f2937;",
    sheetBody: "padding:10px 12px;overflow-y:auto;flex:1;-webkit-overflow-scrolling:touch;background:#0b1120;",
    sheetFoot: "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#111827;border-top:1px solid #1f2937;font-size:11px;",
    card: "background:#111827;border:1px solid #1f2937;border-radius:10px;padding:9px 10px;margin-bottom:7px;cursor:pointer;",
    cardBest: "background:#111827;border:1px solid #1f2937;border-left:3px solid #22c55e;border-radius:10px;padding:9px 10px;margin-bottom:7px;cursor:pointer;",
    openLink: "color:#60a5fa;text-decoration:none;font-weight:700;font-size:12px;padding:4px 8px;background:rgba(59,130,246,0.16);border-radius:8px;white-space:nowrap;",
    chipMust: "display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;font-size:11px;font-weight:600;background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(59,130,246,0.4);",
    chipEx: "display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;font-size:11px;font-weight:600;background:rgba(239,68,68,0.18);color:#fca5a5;border:1px solid rgba(239,68,68,0.35);",
    chipInput: "background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:999px;padding:4px 8px;font-size:12px;width:96px;margin:0;",
    subToggle: "width:100%;display:flex;align-items:center;justify-content:space-between;background:#111827;border:1px solid #1f2937;color:#e2e8f0;border-radius:10px;padding:8px 10px;margin-top:8px;font-size:12px;font-weight:600;cursor:pointer;"
  };
  function roundMoney(n) {
    return Math.round(n * 100) / 100;
  }
  function formatMoney(v, currency = "USD") {
    if (v === null) return "\u2014";
    const sym = currency === "EUR" ? "\u20AC" : currency === "GBP" ? "\xA3" : "$";
    return `${sym}${v.toFixed(2)}`;
  }
  function conditionLabel(c) {
    if (c === "new") return "New";
    if (c === "used") return "Used";
    if (c === "refurbished") return "Refurb";
    if (c === "for_parts") return "For Parts";
    return "";
  }
  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  function applyCssom(el, cssText) {
    for (const part of cssText.split(";")) {
      const idx = part.indexOf(":");
      if (idx < 0) continue;
      const prop = part.slice(0, idx).trim();
      const rawVal = part.slice(idx + 1).trim();
      if (!prop || !rawVal) continue;
      const important = /\s*!important\s*$/i.test(rawVal);
      const val = rawVal.replace(/\s*!important\s*$/i, "").trim();
      el.style.setProperty(prop, val, important ? "important" : "");
    }
  }
  function promoteInlineStylesToCssom(container) {
    container.querySelectorAll("[style]").forEach((el) => {
      const cssText = el.getAttribute("style");
      if (cssText) applyCssom(el, cssText);
    });
  }
  var gmStylesInjected = false;
  function ensureRoot() {
    if (!gmStylesInjected) {
      gmStylesInjected = true;
      gmAddStyle(
        `#${HOST_ROOT_ID} { position: fixed !important; bottom: 80px !important; left: 10px !important; right: 10px !important; z-index: 2147483647 !important; pointer-events: none !important; display: flex !important; justify-content: flex-end !important; }`
      );
    }
    let root = document.getElementById(HOST_ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = HOST_ROOT_ID;
      applyCssom(root, S.root);
      (document.body || document.documentElement).appendChild(root);
    }
    return root;
  }
  function removeRoot() {
    const existing = document.getElementById(HOST_ROOT_ID);
    if (existing) existing.remove();
  }
  function showFatalErrorPill(err) {
    try {
      const root = ensureRoot();
      const msg = err instanceof Error ? err.message : String(err);
      root.innerHTML = `<div style="${S.pill}"><span style="${S.dot}background:#ef4444;"></span><span style="${S.pillText}">CheapCheck err: ${esc(msg.slice(0, 60))}</span></div>`;
    } catch {
    }
  }
  function clearInlineBadges() {
    document.querySelectorAll(`[${BADGE_ATTR}]`).forEach((el) => el.remove());
  }
  function evaluateCandidateWithPage(candidate, page, spec, fromCache) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (page.status === "blocked" || page.status === "error") {
      return {
        id: candidate.id,
        url: page.finalUrl || candidate.url,
        canonicalUrl: candidate.canonicalUrl,
        store: page.store || candidate.store,
        title: page.title || candidate.title,
        bucket: "unverified",
        advertisedPrice: candidate.advertisedPrice,
        verifiedItemPrice: null,
        shippingPrice: null,
        verifiedTotalPrice: null,
        priceDelta: null,
        currency: "USD",
        selectedVariant: null,
        availableVariantsCount: 0,
        condition: "unknown",
        isAuction: false,
        inStock: false,
        reason: page.blockReason || "Tap link to verify live on the product page.",
        extractor: page.extractor,
        fromCache,
        usedLlm: false,
        verifiedAt: now
      };
    }
    const effectivePage = (page.extractor === "facebook" || page.extractor === "mercari") && page.variants.length === 0 ? {
      ...page,
      title: page.title && page.title.length >= 4 ? page.title : candidate.title,
      basePrice: page.basePrice !== null ? page.basePrice : candidate.advertisedPrice !== null && candidate.advertisedPrice > 1 ? candidate.advertisedPrice : null
    } : page;
    const decision = matchExtractedPage(effectivePage, spec);
    const itemPrice = decision.verifiedItemPrice;
    const shipPrice = decision.shippingPrice ?? candidate.shippingPrice;
    const totalPrice = itemPrice !== null ? roundMoney(itemPrice + (shipPrice ?? 0)) : null;
    const priceDelta = totalPrice !== null && candidate.advertisedPrice !== null ? roundMoney(totalPrice - candidate.advertisedPrice) : null;
    return {
      id: candidate.id,
      url: effectivePage.finalUrl || candidate.url,
      canonicalUrl: candidate.canonicalUrl,
      store: effectivePage.store || candidate.store,
      title: effectivePage.title || candidate.title,
      bucket: decision.matches ? "verified" : "rejected",
      advertisedPrice: candidate.advertisedPrice,
      verifiedItemPrice: itemPrice,
      shippingPrice: shipPrice,
      shippingNote: effectivePage.shippingNote ?? candidate.shippingText,
      verifiedTotalPrice: totalPrice,
      priceDelta,
      currency: effectivePage.currency || "USD",
      selectedVariant: decision.selectedVariantLabel,
      availableVariantsCount: effectivePage.variants.length,
      condition: decision.condition,
      isAuction: effectivePage.isAuction,
      inStock: effectivePage.inStock,
      reason: decision.reason,
      extractor: effectivePage.extractor,
      fromCache,
      usedLlm: false,
      verifiedAt: now
    };
  }
  function buildInstantRejected(candidate) {
    return {
      id: candidate.id,
      url: candidate.url,
      canonicalUrl: candidate.canonicalUrl,
      store: candidate.store,
      title: candidate.title,
      bucket: "rejected",
      advertisedPrice: candidate.advertisedPrice,
      verifiedItemPrice: candidate.advertisedPrice,
      shippingPrice: candidate.shippingPrice,
      shippingNote: candidate.shippingText,
      verifiedTotalPrice: candidate.advertisedPrice !== null ? roundMoney(candidate.advertisedPrice + (candidate.shippingPrice ?? 0)) : null,
      priceDelta: 0,
      currency: "USD",
      selectedVariant: null,
      availableVariantsCount: 0,
      condition: candidate.conditionText ? detectConditionFromText(candidate.conditionText) : "unknown",
      isAuction: candidate.isAuction,
      inStock: true,
      reason: `Instant triage: ${candidate.triageReason || "does not match requirements"}.`,
      extractor: "search-card",
      fromCache: false,
      usedLlm: false,
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  function updateInlineCardBadge(card) {
    const { element, candidate } = card;
    const canon = candidate.canonicalUrl;
    const existing = element.querySelector(`:scope > [${BADGE_ATTR}], [${BADGE_ATTR}]`);
    const wrap = existing || document.createElement("div");
    wrap.setAttribute(BADGE_ATTR, canon);
    if (!existing) {
      applyCssom(
        wrap,
        "display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:3px 0;max-width:100%;font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:10px;line-height:1.2;position:relative;z-index:5;"
      );
      element.insertBefore(wrap, element.firstChild);
    }
    wrap.innerHTML = "";
    const verified = resultsByCanon.get(canon);
    const mkPill = (bg, fg, border, text, title) => {
      const span = document.createElement("span");
      applyCssom(
        span,
        `display:inline-flex;align-items:center;padding:2px 6px;border-radius:999px;font-weight:700;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:${bg};color:${fg};border:1px solid ${border};`
      );
      span.textContent = text;
      if (title) span.title = title;
      return span;
    };
    if (verified) {
      if (verified.bucket === "verified") {
        const jumped = verified.priceDelta !== null && verified.priceDelta > 1;
        const delta = jumped ? ` +${formatMoney(verified.priceDelta, verified.currency)}` : "";
        wrap.appendChild(
          mkPill(
            jumped ? "#fef3c7" : "#dcfce7",
            jumped ? "#92400e" : "#166534",
            jumped ? "#f59e0b" : "#22c55e",
            `${jumped ? "\u26A0" : "\u2713"} ${formatMoney(verified.verifiedTotalPrice, verified.currency)}${delta}`,
            verified.reason
          )
        );
      } else if (verified.bucket === "rejected") {
        wrap.appendChild(mkPill("#fee2e2", "#991b1b", "#ef4444", "\u2715 Bait", verified.reason));
      } else {
        wrap.appendChild(mkPill("#ffedd5", "#9a3412", "#fb923c", "Tap to check", verified.reason));
      }
      return;
    }
    if (candidate.triageStatus !== "ok") {
      wrap.appendChild(
        mkPill(
          "#fee2e2",
          "#991b1b",
          "#f87171",
          candidate.triageStatus === "auction" ? "\u2715 Auction" : `\u2715 ${(candidate.triageReason || "Bait").slice(0, 22)}`,
          candidate.triageReason
        )
      );
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Check";
    applyCssom(
      btn,
      "padding:2px 7px;border-radius:999px;border:1px solid #3b82f6;background:#eff6ff;color:#1d4ed8;font-size:10px;font-weight:700;cursor:pointer;margin:0;"
    );
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void runVerification([candidate], false);
    });
    wrap.appendChild(btn);
  }
  function updateAllInlineBadges() {
    for (const c of scannedCards) {
      updateInlineCardBadge(c);
    }
  }
  async function startAliExpressScanQueue(candidates, forceRefresh) {
    const toVisit = [];
    for (const cand of candidates) {
      if (candidates.length > 1 && cand.triageStatus !== "ok") {
        resultsByCanon.set(cand.canonicalUrl, buildInstantRejected(cand));
        continue;
      }
      if (!forceRefresh) {
        const cached = await getIosCachedPage(cand.canonicalUrl, settings.cacheTtlHours);
        if (cached) {
          resultsByCanon.set(
            cand.canonicalUrl,
            evaluateCandidateWithPage(cand, cached, currentSpec, true)
          );
          continue;
        }
      }
      toVisit.push(normalizeSameSiteOrigin(cand.url));
    }
    updateAllInlineBadges();
    if (toVisit.length === 0) {
      drawerOpen = true;
      minimized = false;
      renderUi();
      return;
    }
    await saveLastSearchSpec(currentSpec);
    const queue = {
      returnUrl: window.location.href,
      spec: currentSpec,
      urls: toVisit,
      currentIndex: 0,
      startedAt: Date.now(),
      paused: false,
      completedCount: 0,
      matchedCount: 0
    };
    saveScanQueue(queue);
    window.location.href = toVisit[0];
  }
  async function runVerification(candidates, forceRefresh) {
    if (candidates.length === 0) return;
    const isAliHost = window.location.hostname.toLowerCase().includes("aliexpress.");
    if (isAliHost) {
      await startAliExpressScanQueue(candidates, forceRefresh);
      return;
    }
    const token = Date.now();
    activeRunToken = token;
    progressDone = 0;
    progressTotal = candidates.length;
    progressText = `Verifying 1/${candidates.length}...`;
    drawerOpen = true;
    minimized = false;
    renderUi();
    for (let i = 0; i < candidates.length; i++) {
      if (activeRunToken !== token) return;
      const cand = candidates[i];
      progressText = `Checking ${cand.store} (${i + 1}/${candidates.length})...`;
      renderUi();
      if (candidates.length > 1 && cand.triageStatus !== "ok") {
        const rej = buildInstantRejected(cand);
        resultsByCanon.set(cand.canonicalUrl, rej);
        progressDone++;
        const card2 = scannedCards.find((s) => s.candidate.canonicalUrl === cand.canonicalUrl);
        if (card2) updateInlineCardBadge(card2);
        renderUi();
        continue;
      }
      let page = null;
      let fromCache = false;
      if (!forceRefresh) {
        page = await getIosCachedPage(cand.canonicalUrl, settings.cacheTtlHours);
        if (page) fromCache = true;
      }
      if (!page) {
        if (cand.url.startsWith("fb-tile://") || cand.url.startsWith("gshop-card://")) {
          page = {
            url: window.location.href,
            finalUrl: window.location.href,
            store: cand.store,
            extractor: cand.url.startsWith("fb-tile://") ? "facebook" : "generic",
            status: "ok",
            title: cand.title,
            description: cand.title,
            basePrice: cand.advertisedPrice,
            currency: "USD",
            shippingPrice: cand.shippingPrice,
            shippingNote: cand.shippingText,
            condition: detectConditionFromText(cand.conditionText || cand.title),
            isAuction: false,
            inStock: true,
            variants: [],
            extractedAt: (/* @__PURE__ */ new Date()).toISOString()
          };
          await saveIosCachedPage(cand.canonicalUrl, page);
        } else {
          page = await fetchAndExtractProduct(cand.url);
          if (page.status === "ok") {
            await saveIosCachedPage(cand.canonicalUrl, page);
          }
        }
      }
      if (activeRunToken !== token) return;
      const result = evaluateCandidateWithPage(cand, page, currentSpec, fromCache);
      resultsByCanon.set(cand.canonicalUrl, result);
      progressDone++;
      const card = scannedCards.find((s) => s.candidate.canonicalUrl === cand.canonicalUrl);
      if (card) updateInlineCardBadge(card);
      renderUi();
      if (!fromCache && i < candidates.length - 1 && activeRunToken === token) {
        await sleep(300);
      }
    }
    if (activeRunToken === token) {
      activeRunToken = null;
      progressText = "";
      cacheCount = await getIosCacheCount();
      renderUi();
    }
  }
  async function refilterWithUpdatedSpec() {
    await saveLastSearchSpec(currentSpec);
    for (const sc of scannedCards) {
      const t = triageSearchCard(sc.candidate, currentSpec);
      sc.candidate.triageStatus = t.status;
      sc.candidate.triageReason = t.reason;
    }
    const nextMap = /* @__PURE__ */ new Map();
    for (const sc of scannedCards) {
      const cached = await getIosCachedPageAnyAge(sc.candidate.canonicalUrl);
      if (cached && cached.status === "ok") {
        nextMap.set(
          sc.candidate.canonicalUrl,
          evaluateCandidateWithPage(sc.candidate, cached, currentSpec, true)
        );
      } else if (sc.candidate.triageStatus !== "ok") {
        nextMap.set(sc.candidate.canonicalUrl, buildInstantRejected(sc.candidate));
      }
    }
    resultsByCanon = nextMap;
    updateAllInlineBadges();
    renderUi();
  }
  function cancelQueueAdvanceTimer() {
    if (queueAdvanceTimer !== null) {
      window.clearTimeout(queueAdvanceTimer);
      queueAdvanceTimer = null;
    }
  }
  function advanceScanQueueNow() {
    cancelQueueAdvanceTimer();
    if (!activeQueue) return;
    const nextIdx = activeQueue.currentIndex + 1;
    if (nextIdx >= activeQueue.urls.length) {
      const returnUrl = activeQueue.returnUrl;
      clearScanQueue();
      activeQueue = null;
      setReturnDrawerFlag(returnUrl);
      window.location.href = returnUrl;
      return;
    }
    activeQueue = { ...activeQueue, currentIndex: nextIdx, paused: false };
    saveScanQueue(activeQueue);
    window.location.href = activeQueue.urls[nextIdx];
  }
  function finishQueueAndReturn() {
    cancelQueueAdvanceTimer();
    const returnUrl = activeQueue?.returnUrl;
    clearScanQueue();
    activeQueue = null;
    if (returnUrl) {
      setReturnDrawerFlag(returnUrl);
      window.location.href = returnUrl;
    } else {
      renderUi();
    }
  }
  function renderProductPageUi() {
    if (!liveProductPage && !productScanning && !activeQueue) {
      removeRoot();
      return;
    }
    const root = ensureRoot();
    if (activeQueue && !drawerOpen) {
      const q = activeQueue;
      const pos = `${q.currentIndex + 1}/${q.urls.length}`;
      const p2 = liveProductPage;
      const v2 = liveProductVerdict;
      let statusTxt = `Queue ${pos} \xB7 Scanning SKUs...`;
      let dotColor = "#3b82f6";
      if (q.paused) {
        dotColor = "#f59e0b";
        statusTxt = queuePauseReason ? `Queue ${pos} paused (${queuePauseReason})` : `Queue ${pos} paused (${q.matchedCount} found)`;
      } else if (!productScanning && p2) {
        if (v2?.matches) {
          dotColor = "#22c55e";
          const total = v2.verifiedItemPrice !== null ? roundMoney(v2.verifiedItemPrice + (v2.shippingPrice ?? 0)) : null;
          statusTxt = `Queue ${pos} \xB7 \u2713 ${formatMoney(total, p2.currency)} \xB7 Next...`;
        } else {
          dotColor = "#94a3b8";
          statusTxt = `Queue ${pos} \xB7 Skipped \xB7 Next...`;
        }
      }
      root.innerHTML = `
      <div style="${S.pill}">
        <span style="${S.dot}background:${dotColor};"></span>
        <span style="${S.pillText}">${esc(statusTxt)}</span>
        ${q.paused ? `<button style="${S.btnPrimary}" id="cc-q-resume">Next \u2192</button>` : `<button style="${S.btn}" id="cc-q-pause">Pause</button>`}
        <button style="${S.btnDanger}" id="cc-q-finish">Finish</button>
      </div>
    `;
      root.querySelector("#cc-q-pause")?.addEventListener("click", () => {
        cancelQueueAdvanceTimer();
        if (activeQueue) {
          activeQueue = { ...activeQueue, paused: true };
          saveScanQueue(activeQueue);
        }
        renderUi();
      });
      root.querySelector("#cc-q-resume")?.addEventListener("click", () => {
        queuePauseReason = "";
        advanceScanQueueNow();
      });
      root.querySelector("#cc-q-finish")?.addEventListener("click", () => {
        finishQueueAndReturn();
      });
      return;
    }
    if (minimized) {
      root.innerHTML = `<div style="${S.pill}"><span style="${S.dot}background:#22c55e;"></span><button style="${S.btn}" id="cc-unmin">CheapCheck</button></div>`;
      root.querySelector("#cc-unmin")?.addEventListener("click", () => {
        minimized = false;
        renderUi();
      });
      return;
    }
    const p = liveProductPage;
    const v = liveProductVerdict;
    if (!drawerOpen) {
      let label = "Scanning page...";
      let dotColor = "#3b82f6";
      if (p && !productScanning) {
        if (p.status !== "ok") {
          label = "Could not read variants";
          dotColor = "#f59e0b";
        } else if (v && liveProductSpec) {
          if (v.matches) {
            dotColor = "#22c55e";
            const total = v.verifiedItemPrice !== null ? roundMoney(v.verifiedItemPrice + (v.shippingPrice ?? 0)) : null;
            label = `\u2713 ${formatMoney(total, p.currency)}${v.selectedVariantLabel && v.selectedVariantLabel !== "Standard listing" ? ` \xB7 ${v.selectedVariantLabel.slice(0, 22)}` : ""}`;
          } else {
            dotColor = "#ef4444";
            label = `\u2715 ${v.reason.replace(/^Rejected:\s*/i, "").slice(0, 32)}`;
          }
        } else if (p.variants.length > 0) {
          const prices = p.variants.filter((o) => o.inStock && o.price !== null).map((o) => o.price);
          const range = prices.length > 0 ? `${formatMoney(Math.min(...prices))}\u2013${formatMoney(Math.max(...prices))}` : "";
          label = `${p.variants.length} SKUs ${range}`;
          dotColor = "#22c55e";
        } else {
          label = `${p.store}: ${formatMoney(p.basePrice, p.currency)}`;
          dotColor = "#22c55e";
        }
      }
      root.innerHTML = `
      <div style="${S.pill}">
        <span style="${S.dot}background:${dotColor};"></span>
        <span style="${S.pillText}">${esc(label)}</span>
        <button style="${S.btnPrimary}" id="cc-open-prod">Details</button>
        <button style="${S.btn}" id="cc-min">\u2212</button>
      </div>
    `;
      root.querySelector("#cc-open-prod")?.addEventListener("click", () => {
        drawerOpen = true;
        renderUi();
      });
      root.querySelector("#cc-min")?.addEventListener("click", () => {
        minimized = true;
        renderUi();
      });
      return;
    }
    const variantsSorted = [...p?.variants ?? []].sort(
      (a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY)
    );
    root.innerHTML = `
    <div style="${S.sheet}">
      <div style="${S.sheetHead}">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="${S.dot}background:#22c55e;"></span>
          <strong style="color:#f8fafc;white-space:nowrap;">CheapCheck</strong>
          <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p?.store || "")}</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button style="${S.btn}" id="cc-rescan">${productScanning ? "..." : "Re-scan"}</button>
          <button style="${S.btn}" id="cc-close">\u2715</button>
        </div>
      </div>
      <div style="${S.sheetBody}">
        ${productScanning ? '<div style="padding:14px;text-align:center;color:#94a3b8;">Scanning live page variants...</div>' : !p ? '<div style="padding:14px;color:#94a3b8;">No product data found.</div>' : `
                <div style="font-weight:700;color:#f8fafc;margin-bottom:6px;">${esc(p.title || p.url)}</div>
                ${v && liveProductSpec ? `<div style="${S.card}border-left:3px solid ${v.matches ? "#22c55e" : "#ef4444"};cursor:default;">
                        <div style="font-size:11px;color:#94a3b8;margin-bottom:2px;">Last search: <strong>${esc(liveProductSpec.rawQuery)}</strong></div>
                        <div style="font-weight:700;color:${v.matches ? "#4ade80" : "#fca5a5"};">${esc(v.reason)}</div>
                      </div>` : ""}
                ${variantsSorted.length > 0 ? `<div style="font-size:11px;color:#94a3b8;margin:6px 0 4px;">All SKU Options (${variantsSorted.length})</div>
                       ${variantsSorted.map((opt) => {
      const isPicked = v?.matches && v.selectedVariantId === opt.id;
      const rowStyle = `display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 8px;border-bottom:1px solid #1f2937;font-size:12px;${isPicked ? "background:rgba(34,197,94,0.14);border-radius:6px;" : ""}${opt.inStock ? "" : "color:#64748b;text-decoration:line-through;"}`;
      return `<div style="${rowStyle}">
                             <span>${isPicked ? "\u2713 " : ""}${esc(opt.label)}</span>
                             <strong>${formatMoney(opt.price, opt.currency)}${opt.inStock ? "" : " (OOS)"}</strong>
                           </div>`;
    }).join("")}` : `<div style="${S.card}cursor:default;">
                        <div style="display:flex;align-items:center;justify-content:space-between;">
                          <span>Base Price (${esc(conditionLabel(p.condition) || "Listing")})</span>
                          <span style="font-weight:800;font-size:15px;color:#4ade80;">${formatMoney(p.basePrice, p.currency)}</span>
                        </div>
                        <div style="font-size:11px;color:#94a3b8;margin-top:4px;">
                          Shipping: ${p.shippingPrice === 0 ? "Free" : formatMoney(p.shippingPrice, p.currency)} \xB7 Stock: ${p.inStock ? "Available" : "Sold / Out of Stock"}
                        </div>
                      </div>`}
              `}
      </div>
    </div>
  `;
    root.querySelector("#cc-close")?.addEventListener("click", () => {
      drawerOpen = false;
      renderUi();
    });
    root.querySelector("#cc-rescan")?.addEventListener("click", () => {
      void scanCurrentProductPage();
    });
  }
  function renderSearchUi() {
    const isGoogle = window.location.hostname.toLowerCase().includes("google.");
    const isGoogleShopping = isGoogle && /[?&](?:udm=28|tbm=shop)\b/i.test(window.location.search);
    if (scannedCards.length === 0 && isGoogle && !isGoogleShopping) {
      removeRoot();
      return;
    }
    const root = ensureRoot();
    if (scannedCards.length === 0) {
      root.innerHTML = `
      <div style="${S.pill}">
        <span style="${S.dot}background:#f59e0b;"></span>
        <span style="${S.pillText}">CheapCheck \xB7 0 cards</span>
        <button style="${S.btnPrimary}" id="cc-rescan-empty">Rescan</button>
        <button style="${S.btn}" id="cc-min-empty">\u2212</button>
      </div>
    `;
      root.querySelector("#cc-rescan-empty")?.addEventListener("click", () => {
        void initCurrentPage();
      });
      root.querySelector("#cc-min-empty")?.addEventListener("click", () => {
        removeRoot();
      });
      return;
    }
    const all = Array.from(resultsByCanon.values());
    const verifiedAll = all.filter((r) => r.bucket === "verified");
    const unverified = all.filter((r) => r.bucket === "unverified");
    const rejected = all.filter((r) => r.bucket === "rejected");
    const verified = verifiedAll.filter((r) => {
      if (condFilter === "new") return r.condition === "new";
      if (condFilter === "used") return r.condition === "used" || r.condition === "refurbished";
      return true;
    }).sort((a, b) => {
      if (sortMode === "store") return a.store.localeCompare(b.store);
      return (a.verifiedTotalPrice ?? Number.POSITIVE_INFINITY) - (b.verifiedTotalPrice ?? Number.POSITIVE_INFINITY);
    });
    const lowest = verified.map((r) => r.verifiedTotalPrice).filter((p) => p !== null).sort((a, b) => a - b)[0] ?? null;
    const okCount = scannedCards.filter((s) => s.candidate.triageStatus === "ok").length;
    const baitCount = scannedCards.length - okCount;
    const verifyN = Math.min(settings.maxVerifyCount, okCount);
    if (minimized) {
      root.innerHTML = `<div style="${S.pill}"><span style="${S.dot}background:#22c55e;"></span><button style="${S.btn}" id="cc-unmin">CheapCheck (${verified.length})</button></div>`;
      root.querySelector("#cc-unmin")?.addEventListener("click", () => {
        minimized = false;
        renderUi();
      });
      return;
    }
    if (!drawerOpen) {
      const bestTxt = lowest !== null ? ` \xB7 ${formatMoney(lowest)}` : "";
      root.innerHTML = `
      <div style="${S.pill}">
        <span style="${S.dot}background:#22c55e;"></span>
        <span style="${S.pillText}">${scannedCards.length} items${baitCount > 0 ? ` (${baitCount} bait)` : ""}${bestTxt}</span>
        <button style="${S.btnPrimary}" id="cc-verify-top">Verify ${verifyN || scannedCards.length}</button>
        <button style="${S.btn}" id="cc-open">List${verified.length > 0 ? ` (${verified.length})` : ""}</button>
        <button style="${S.btn}" id="cc-min">\u2212</button>
      </div>
    `;
      root.querySelector("#cc-verify-top")?.addEventListener("click", () => {
        const ok = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus === "ok").slice(0, settings.maxVerifyCount);
        const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== "ok");
        void runVerification([...ok, ...bait], false);
      });
      root.querySelector("#cc-open")?.addEventListener("click", () => {
        drawerOpen = true;
        renderUi();
      });
      root.querySelector("#cc-min")?.addEventListener("click", () => {
        minimized = true;
        renderUi();
      });
      return;
    }
    const pct = progressTotal > 0 ? Math.round(progressDone / progressTotal * 100) : 0;
    const verifiedHtml = verified.length === 0 ? `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;">${activeRunToken ? "Checking listings..." : `Tap <strong>Verify ${verifyN || scannedCards.length}</strong> above or <strong>Check</strong> on any card.`}</div>` : verified.map((r) => {
      const isBest = lowest !== null && r.verifiedTotalPrice === lowest;
      const expanded = expandedIds.has(r.canonicalUrl);
      const cond = conditionLabel(r.condition);
      const jumped = r.priceDelta !== null && r.priceDelta > 1;
      return `
              <div style="${isBest ? S.cardBest : S.card}" data-exp="${esc(r.canonicalUrl)}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div style="display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap;">
                    <span style="font-weight:800;font-size:15px;color:${isBest ? "#4ade80" : "#f8fafc"};">${formatMoney(r.verifiedTotalPrice, r.currency)}</span>
                    ${jumped ? `<span style="padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(245,158,11,0.18);color:#fbbf24;">+${formatMoney(r.priceDelta, r.currency)}</span>` : ""}
                    <strong style="font-size:12px;color:#e2e8f0;">${esc(r.store)}</strong>
                    ${cond ? `<span style="padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:#1e293b;color:#94a3b8;">${cond}</span>` : ""}
                  </div>
                  ${r.canonicalUrl.startsWith("fb-tile://") || r.canonicalUrl.startsWith("gshop-card://") ? `<button style="${S.btnPrimary}" data-fb-open="${esc(r.canonicalUrl)}">View</button>` : `<a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open \u2197</a>`}
                </div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(
        r.selectedVariant && r.selectedVariant !== "Standard listing" ? r.selectedVariant : r.title
      )}</div>
                ${expanded ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #1f2937;font-size:11px;color:#94a3b8;">
                        <div style="color:#e2e8f0;font-weight:600;">${esc(r.title)}</div>
                        <div style="display:flex;flex-wrap:wrap;gap:10px;margin:5px 0;">
                          <span>Ad: <strong>${formatMoney(r.advertisedPrice, r.currency)}</strong></span>
                          <span>Item: <strong>${formatMoney(r.verifiedItemPrice, r.currency)}</strong></span>
                          <span>Ship: <strong>${r.shippingPrice === 0 ? "Free" : formatMoney(r.shippingPrice, r.currency)}</strong></span>
                          <span>${esc(r.extractor)}${r.fromCache ? " \xB7 cached" : ""}</span>
                        </div>
                        <div style="color:#cbd5e1;">${esc(r.reason)}</div>
                        <div style="margin-top:6px;text-align:right;">
                          <button style="${S.btn}" data-ref="${esc(r.canonicalUrl)}">Refresh Live</button>
                        </div>
                      </div>` : ""}
              </div>
            `;
    }).join("");
    const unverifiedHtml = unverified.length === 0 ? "" : `
        <div style="margin-top:10px;">
          <div style="font-size:11px;font-weight:700;color:#fbbf24;margin-bottom:5px;">
            Tap to Check Live (${unverified.length})
          </div>
          ${unverified.map(
      (r) => `
            <div style="${S.card}cursor:default;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div><strong>${esc(r.store)}</strong> \xB7 <span style="color:#cbd5e1;">${formatMoney(r.advertisedPrice, r.currency)}</span></div>
                <a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Check \u2197</a>
              </div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.title)}</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${esc(r.reason)}</div>
            </div>`
    ).join("")}
        </div>
      `;
    const rejectedHtml = rejected.length === 0 ? "" : `
        <button style="${S.subToggle}" id="cc-rej-toggle">
          <span>Rejected / Bait <span style="padding:1px 6px;border-radius:999px;font-size:10px;background:rgba(239,68,68,0.2);color:#f87171;">${rejected.length}</span></span>
          <span>${showRejected ? "\u25BE" : "\u25B8"}</span>
        </button>
        ${showRejected ? rejected.map(
      (r) => `
                <div style="${S.card}margin-top:6px;cursor:default;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <span><strong>${esc(r.store)}</strong> \xB7 ${formatMoney(r.advertisedPrice ?? r.verifiedTotalPrice, r.currency)}</span>
                    ${r.canonicalUrl.startsWith("fb-tile://") || r.canonicalUrl.startsWith("gshop-card://") ? `<button style="${S.btnPrimary}" data-fb-open="${esc(r.canonicalUrl)}">View</button>` : `<a style="${S.openLink}" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open \u2197</a>`}
                  </div>
                  <div style="font-size:12px;color:#cbd5e1;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.title)}</div>
                  <div style="font-size:11px;color:#fca5a5;margin-top:2px;">${esc(r.reason)}</div>
                </div>`
    ).join("") : ""}
      `;
    const tabBtn = (active) => `border:none;background:${active ? "#1e293b" : "transparent"};color:${active ? "#f8fafc" : "#94a3b8"};padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;margin:0;`;
    root.innerHTML = `
    <div style="${S.sheet}">
      <div style="${S.sheetHead}">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          <span style="${S.dot}background:#22c55e;"></span>
          <strong style="color:#f8fafc;">CheapCheck</strong>
          <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(currentSpec.rawQuery)}</span>
        </div>
        <div style="display:flex;gap:6px;">
          ${activeRunToken ? `<button style="${S.btnDanger}" id="cc-stop">Stop</button>` : `<button style="${S.btnPrimary}" id="cc-go">Verify ${verifyN || scannedCards.length}</button>`}
          <button style="${S.btn}" id="cc-close">\u2715</button>
        </div>
      </div>

      <div style="${S.sheetBody}">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:7px;">
          <span style="font-size:10px;text-transform:uppercase;color:#94a3b8;font-weight:700;min-width:52px;">Match</span>
          ${currentSpec.mustMatch.map(
      (m) => `<span style="${S.chipMust}">${esc(m)} <button style="border:none;background:none;color:inherit;padding:0;font-size:13px;cursor:pointer;" data-rm-m="${esc(m)}">\xD7</button></span>`
    ).join("")}
          <input style="${S.chipInput}" id="cc-in-m" placeholder="+ spec" />
          <button style="${S.btn}padding:3px 7px;font-size:11px;" id="cc-add-m">+</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin-bottom:7px;">
          <span style="font-size:10px;text-transform:uppercase;color:#94a3b8;font-weight:700;min-width:52px;">Exclude</span>
          ${currentSpec.excludeTerms.slice(0, 8).map(
      (ex) => `<span style="${S.chipEx}">${esc(ex)} <button style="border:none;background:none;color:inherit;padding:0;font-size:13px;cursor:pointer;" data-rm-e="${esc(ex)}">\xD7</button></span>`
    ).join("")}
          <input style="${S.chipInput}" id="cc-in-e" placeholder="+ exclude" />
        </div>

        ${activeRunToken ? `<div style="background:rgba(37,99,235,0.16);border:1px solid rgba(59,130,246,0.35);border-radius:10px;padding:8px 10px;margin-bottom:8px;font-size:12px;">
                <div style="display:flex;justify-content:space-between;">
                  <span>${esc(progressText)}</span>
                  <strong>${progressDone}/${progressTotal}</strong>
                </div>
                <div style="height:5px;background:#1e293b;border-radius:999px;margin-top:5px;overflow:hidden;">
                  <div style="height:100%;background:#3b82f6;width:${Math.max(6, pct)}%;"></div>
                </div>
              </div>` : ""}

        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin:6px 0 8px;flex-wrap:wrap;">
          <strong style="font-size:12px;color:#f8fafc;">Verified <span style="padding:1px 6px;border-radius:999px;font-size:10px;background:rgba(34,197,94,0.18);color:#4ade80;">${verified.length}</span></strong>
          <div style="display:flex;gap:6px;align-items:center;">
            <div style="display:inline-flex;gap:2px;background:#111827;padding:2px;border-radius:8px;border:1px solid #1f2937;">
              <button style="${tabBtn(condFilter === "all")}" data-c="all">All</button>
              <button style="${tabBtn(condFilter === "new")}" data-c="new">New</button>
              <button style="${tabBtn(condFilter === "used")}" data-c="used">Used</button>
            </div>
            <button style="${S.btn}" id="cc-sort">${sortMode === "price" ? "Price \u2191" : "Store"}</button>
          </div>
        </div>

        ${verifiedHtml}
        ${unverifiedHtml}
        ${rejectedHtml}
      </div>

      <div style="${S.sheetFoot}">
        <label style="display:inline-flex;align-items:center;gap:5px;color:#94a3b8;">
          Max verify:
          <input style="width:52px;padding:3px 6px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#f8fafc;font-size:12px;" id="cc-max" type="number" min="1" max="50" value="${settings.maxVerifyCount}" />
        </label>
        <button style="${S.btnDanger}" id="cc-clear-cache">Clear Cache (${cacheCount})</button>
      </div>
    </div>
  `;
    root.querySelector("#cc-close")?.addEventListener("click", () => {
      drawerOpen = false;
      renderUi();
    });
    root.querySelector("#cc-stop")?.addEventListener("click", () => {
      activeRunToken = null;
      progressText = "";
      renderUi();
    });
    root.querySelector("#cc-go")?.addEventListener("click", () => {
      const ok = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus === "ok").slice(0, settings.maxVerifyCount);
      const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== "ok");
      void runVerification([...ok, ...bait], false);
    });
    root.querySelectorAll("[data-rm-m]").forEach((b) => {
      b.addEventListener("click", () => {
        currentSpec = {
          ...currentSpec,
          mustMatch: currentSpec.mustMatch.filter((x) => x !== b.dataset.rmM)
        };
        void refilterWithUpdatedSpec();
      });
    });
    root.querySelectorAll("[data-rm-e]").forEach((b) => {
      b.addEventListener("click", () => {
        currentSpec = {
          ...currentSpec,
          excludeTerms: currentSpec.excludeTerms.filter((x) => x !== b.dataset.rmE)
        };
        void refilterWithUpdatedSpec();
      });
    });
    const inM = root.querySelector("#cc-in-m");
    const submitMustMatch = () => {
      const val = inM?.value.trim() || "";
      if (!val) return;
      if (currentSpec.mustMatch.length === 0) {
        currentQuery = val;
        currentSpec = parseQueryToSpec(val);
        if (window.location.hostname.toLowerCase().includes("facebook.")) {
          saveTypedFacebookQuery(val);
        }
        void refilterWithUpdatedSpec();
        return;
      }
      if (!currentSpec.mustMatch.includes(val)) {
        currentSpec = {
          ...currentSpec,
          rawQuery: currentSpec.rawQuery ? `${currentSpec.rawQuery} ${val}` : val,
          mustMatch: [...currentSpec.mustMatch, val]
        };
        if (window.location.hostname.toLowerCase().includes("facebook.")) {
          saveTypedFacebookQuery(currentSpec.rawQuery);
        }
        void refilterWithUpdatedSpec();
      }
    };
    inM?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitMustMatch();
      }
    });
    root.querySelector("#cc-add-m")?.addEventListener("click", () => {
      submitMustMatch();
    });
    const inE = root.querySelector("#cc-in-e");
    inE?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && inE.value.trim()) {
        e.preventDefault();
        const val = inE.value.trim();
        if (!currentSpec.excludeTerms.includes(val)) {
          currentSpec = { ...currentSpec, excludeTerms: [...currentSpec.excludeTerms, val] };
          void refilterWithUpdatedSpec();
        }
      }
    });
    root.querySelectorAll("[data-c]").forEach((b) => {
      b.addEventListener("click", () => {
        condFilter = b.dataset.c || "all";
        renderUi();
      });
    });
    root.querySelector("#cc-sort")?.addEventListener("click", () => {
      sortMode = sortMode === "price" ? "store" : "price";
      renderUi();
    });
    root.querySelectorAll("[data-exp]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("a, button")) return;
        const canon = card.dataset.exp || "";
        if (expandedIds.has(canon)) expandedIds.delete(canon);
        else expandedIds.add(canon);
        renderUi();
      });
    });
    const openFacebookMarketplaceTile = (canon, initialEl) => {
      const liveTile = (initialEl && initialEl.isConnected ? initialEl : null) || Array.from(document.querySelectorAll("[data-cc-tile-id]")).find(
        (el) => el.getAttribute("data-cc-tile-id") === canon
      );
      if (!liveTile) return;
      const directUrl = extractFacebookListingUrlFromTile(liveTile);
      if (directUrl) {
        drawerOpen = false;
        renderUi();
        window.location.href = directUrl;
        return;
      }
      drawerOpen = false;
      renderUi();
      try {
        liveTile.scrollIntoView({ behavior: "instant", block: "center" });
      } catch {
        liveTile.scrollIntoView({ block: "center" });
      }
      window.setTimeout(() => {
        const target = liveTile.querySelector("a[href], img") || liveTile.querySelector('[role="button"], [data-action-id]') || liveTile;
        const rect = target.getBoundingClientRect();
        const cx = Math.round(rect.left + rect.width / 2);
        const cy = Math.round(rect.top + rect.height / 2);
        const fireTap = (el) => {
          try {
            if (typeof PointerEvent !== "undefined") {
              el.dispatchEvent(
                new PointerEvent("pointerdown", {
                  bubbles: true,
                  cancelable: true,
                  clientX: cx,
                  clientY: cy,
                  pointerType: "touch",
                  isPrimary: true
                })
              );
            }
          } catch {
          }
          el.dispatchEvent(
            new MouseEvent("mousedown", {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              view: window
            })
          );
          try {
            if (typeof PointerEvent !== "undefined") {
              el.dispatchEvent(
                new PointerEvent("pointerup", {
                  bubbles: true,
                  cancelable: true,
                  clientX: cx,
                  clientY: cy,
                  pointerType: "touch",
                  isPrimary: true
                })
              );
            }
          } catch {
          }
          el.dispatchEvent(
            new MouseEvent("mouseup", {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              view: window
            })
          );
          el.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              view: window
            })
          );
        };
        const startHref = window.location.href;
        fireTap(target);
        window.setTimeout(() => {
          if (window.location.href !== startHref) return;
          const reactPropKey = Object.keys(liveTile).find((k) => k.startsWith("__reactProps$"));
          const onClick = reactPropKey ? liveTile[reactPropKey]?.onClick : void 0;
          if (typeof onClick === "function") {
            try {
              onClick({
                preventDefault: () => {
                },
                stopPropagation: () => {
                },
                currentTarget: liveTile,
                target
              });
              return;
            } catch {
            }
          }
          if (target !== liveTile) {
            fireTap(liveTile);
          }
        }, 120);
      }, 120);
    };
    root.querySelectorAll("[data-fb-open]").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const canon = b.dataset.fbOpen || "";
        const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
        openFacebookMarketplaceTile(canon, found?.element);
      });
    });
    root.querySelectorAll("[data-ref]").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const canon = b.dataset.ref || "";
        const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
        if (found) void runVerification([found.candidate], true);
      });
    });
    root.querySelector("#cc-rej-toggle")?.addEventListener("click", () => {
      showRejected = !showRejected;
      renderUi();
    });
    const maxIn = root.querySelector("#cc-max");
    maxIn?.addEventListener("change", async () => {
      const val = Number(maxIn.value);
      if (Number.isFinite(val)) {
        settings = await saveIosSettings({ maxVerifyCount: val });
        renderUi();
      }
    });
    root.querySelector("#cc-clear-cache")?.addEventListener("click", async () => {
      await clearIosCache();
      cacheCount = 0;
      resultsByCanon.clear();
      updateAllInlineBadges();
      renderUi();
    });
  }
  function renderUi() {
    try {
      if (pageMode === "product" || pageMode === "other" && activeQueue) {
        renderProductPageUi();
      } else if (pageMode === "search") {
        renderSearchUi();
      } else {
        removeRoot();
        return;
      }
      const root = document.getElementById(HOST_ROOT_ID);
      if (root) promoteInlineStylesToCssom(root);
    } catch (err) {
      showFatalErrorPill(err);
    }
  }
  async function scanCurrentProductPage() {
    cancelQueueAdvanceTimer();
    queuePauseReason = "";
    productScanning = true;
    renderUi();
    try {
      await sleep(900);
      const extracted = await extractCurrentPageInBrowser();
      liveProductPage = extracted;
      liveProductSpec = activeQueue?.spec ?? await loadLastSearchSpec(60);
      if (extracted.status === "ok") {
        const canon = canonicalizeUrl(extracted.finalUrl || window.location.href);
        await saveIosCachedPage(canon, extracted);
        cacheCount = await getIosCacheCount();
        liveProductVerdict = liveProductSpec ? matchExtractedPage(extracted, liveProductSpec) : null;
      } else {
        liveProductVerdict = null;
      }
    } catch (err) {
      showFatalErrorPill(err);
    } finally {
      productScanning = false;
      if (activeQueue && !activeQueue.paused) {
        if (liveProductPage?.status === "blocked") {
          queuePauseReason = "check required";
          activeQueue = { ...activeQueue, paused: true };
          saveScanQueue(activeQueue);
          renderUi();
          return;
        }
        activeQueue = {
          ...activeQueue,
          completedCount: activeQueue.completedCount + 1,
          matchedCount: activeQueue.matchedCount + (liveProductVerdict?.matches ? 1 : 0)
        };
        saveScanQueue(activeQueue);
        renderUi();
        queueAdvanceTimer = window.setTimeout(() => {
          advanceScanQueueNow();
        }, QUEUE_POST_SCAN_DELAY_MS);
        return;
      }
      renderUi();
    }
  }
  async function hydrateCachedForCards(cards) {
    for (const sc of cards) {
      const cached = await getIosCachedPage(sc.candidate.canonicalUrl, settings.cacheTtlHours);
      if (cached) {
        resultsByCanon.set(
          sc.candidate.canonicalUrl,
          evaluateCandidateWithPage(sc.candidate, cached, currentSpec, true)
        );
      }
    }
  }
  async function initCurrentPage() {
    try {
      pageMode = detectPageMode(window.location.href, document);
      if (pageMode === "product") {
        clearInlineBadges();
        scannedCards = [];
        resultsByCanon.clear();
        liveProductPage = null;
        liveProductVerdict = null;
        const loadedQueue = loadScanQueue();
        if (loadedQueue) {
          const curCanon = canonicalizeUrl(window.location.href);
          const matchIdx = loadedQueue.urls.findIndex((u) => canonicalizeUrl(u) === curCanon);
          if (matchIdx >= 0) {
            activeQueue = { ...loadedQueue, currentIndex: matchIdx };
            saveScanQueue(activeQueue);
          } else {
            activeQueue = null;
          }
        } else {
          activeQueue = null;
        }
        productScanning = true;
        renderUi();
        settings = await loadIosSettings();
        cacheCount = await getIosCacheCount();
        void scanCurrentProductPage();
        return;
      }
      if (pageMode === "search") {
        activeQueue = null;
        cancelQueueAdvanceTimer();
        liveProductPage = null;
        liveProductVerdict = null;
        const isFbHost = window.location.hostname.toLowerCase().includes("facebook.");
        currentQuery = extractMobileSearchQuery(window.location.href, document);
        if (!currentQuery && !isFbHost) {
          scannedCards = [];
          renderUi();
          return;
        }
        if (currentQuery && isFbHost) {
          saveTypedFacebookQuery(currentQuery);
        }
        if (!currentQuery && isFbHost) {
          const lastSpec = await loadLastSearchSpec(30);
          if (lastSpec && lastSpec.rawQuery) {
            currentQuery = lastSpec.rawQuery;
            currentSpec = lastSpec;
          } else {
            currentSpec = parseQueryToSpec("");
          }
        } else {
          currentSpec = parseQueryToSpec(currentQuery);
        }
        if (consumeReturnDrawerFlag(window.location.href)) {
          drawerOpen = true;
          minimized = false;
        }
        scannedCards = scanMobileSearchPage(document, window.location.href, currentSpec);
        if (scannedCards.length > 0) {
          updateAllInlineBadges();
        }
        renderUi();
        settings = await loadIosSettings();
        cacheCount = await getIosCacheCount();
        if (currentQuery) {
          await saveLastSearchSpec(currentSpec);
        }
        if (scannedCards.length > 0) {
          await hydrateCachedForCards(scannedCards);
          updateAllInlineBadges();
        }
        renderUi();
        window.setTimeout(async () => {
          if (pageMode !== "search" || !currentQuery && !isFbHost) return;
          const fresh = scanMobileSearchPage(document, window.location.href, currentSpec);
          if (fresh.length > scannedCards.length) {
            scannedCards = fresh;
            await hydrateCachedForCards(scannedCards);
            updateAllInlineBadges();
            renderUi();
          }
        }, 1200);
        return;
      }
      scannedCards = [];
      resultsByCanon.clear();
      liveProductPage = null;
      clearInlineBadges();
      const strandedQueue = loadScanQueue();
      if (strandedQueue) {
        activeQueue = { ...strandedQueue, paused: true };
        queuePauseReason = "check required";
        saveScanQueue(activeQueue);
        renderUi();
      } else {
        activeQueue = null;
        removeRoot();
      }
    } catch (err) {
      showFatalErrorPill(err);
    }
  }
  async function handleRouteChange(force = false) {
    if (!force && window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    activeRunToken = null;
    progressText = "";
    clearInlineBadges();
    scannedCards = [];
    resultsByCanon.clear();
    expandedIds.clear();
    drawerOpen = false;
    minimized = false;
    await initCurrentPage();
  }
  window.addEventListener("popstate", () => {
    void handleRouteChange();
  });
  window.setInterval(() => {
    if (window.location.href !== lastUrl) {
      void handleRouteChange();
      return;
    }
    if (window.location.hostname.toLowerCase().includes("facebook.")) {
      const liveMode = detectPageMode(window.location.href, document);
      if (liveMode !== pageMode) {
        void handleRouteChange(true);
        return;
      }
      if (pageMode === "search") {
        const liveQuery = extractMobileSearchQuery(window.location.href, document);
        if (liveQuery && liveQuery !== currentQuery) {
          void handleRouteChange(true);
        }
      }
    }
  }, 800);
  var rescanTimer = null;
  var observer = new MutationObserver((mutations) => {
    if (window.location.href !== lastUrl) {
      void handleRouteChange();
      return;
    }
    const isFbHost = window.location.hostname.toLowerCase().includes("facebook.");
    if (pageMode !== "search" || !currentQuery && !isFbHost || rescanTimer !== null) return;
    const hasExternalMutation = mutations.some((m) => {
      const target = m.target;
      if (!target || typeof target.closest !== "function") return true;
      if (target.id === HOST_ROOT_ID || target.closest(`#${HOST_ROOT_ID}`)) return false;
      if (target.hasAttribute(BADGE_ATTR) || target.closest(`[${BADGE_ATTR}]`)) return false;
      const addedOwnOnly = m.addedNodes.length > 0 && Array.from(m.addedNodes).every((n) => {
        const el = n;
        return el.nodeType === 1 && (el.id === HOST_ROOT_ID || el.hasAttribute?.(BADGE_ATTR));
      });
      return !addedOwnOnly;
    });
    if (!hasExternalMutation) return;
    rescanTimer = window.setTimeout(async () => {
      rescanTimer = null;
      if (pageMode !== "search" || !currentQuery && !isFbHost) return;
      const prevSet = new Set(scannedCards.map((s) => s.candidate.canonicalUrl));
      const fresh = scanMobileSearchPage(document, window.location.href, currentSpec);
      const newlyFound = fresh.filter((s) => !prevSet.has(s.candidate.canonicalUrl));
      if (newlyFound.length > 0 || scannedCards.length === 0 && fresh.length > 0) {
        scannedCards = fresh;
        await hydrateCachedForCards(newlyFound);
        updateAllInlineBadges();
        renderUi();
      }
    }, 900);
  });
  function attachFacebookSearchCapture() {
    if (!window.location.hostname.toLowerCase().includes("facebook.")) return;
    const captureFromEl = (target) => {
      if (!target || !(target instanceof HTMLElement)) return;
      if (target.closest(`#${HOST_ROOT_ID}`)) return;
      if (target instanceof HTMLInputElement) {
        const t = (target.type || "text").toLowerCase();
        if (t !== "text" && t !== "search") return;
        if (target.value.trim().length >= 2) {
          saveTypedFacebookQuery(target.value);
        }
      }
    };
    document.addEventListener("input", (e) => captureFromEl(e.target), true);
    document.addEventListener("change", (e) => captureFromEl(e.target), true);
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Enter") {
          captureFromEl(e.target);
          window.setTimeout(() => {
            const liveQuery = extractMobileSearchQuery(window.location.href, document);
            if (liveQuery && liveQuery !== currentQuery) {
              void handleRouteChange(true);
            }
          }, 650);
        }
      },
      true
    );
  }
  function boot() {
    if (window.top !== window.self) return;
    attachFacebookSearchCapture();
    void initCurrentPage().then(() => {
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
      }
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
