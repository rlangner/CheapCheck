import { parseQueryToSpec, triageSearchCard } from './matcher.js';
import {
  extractSearchQueryFromUrl,
  scanSearchPage,
  type ScannedCard,
} from './search-parsers.js';
import type {
  BackgroundProgressMessage,
  ExtensionSettings,
  ListingCondition,
  QuerySpec,
  SearchCardCandidate,
  VerifiedListing,
} from './types.js';

const HOST_ROOT_ID = 'cheapcheck-ext-root';
const BADGE_ATTR = 'data-cheapcheck-badge';

let currentSpec: QuerySpec = parseQueryToSpec(
  extractSearchQueryFromUrl(window.location.href, document)
);
let scannedCards: ScannedCard[] = [];
let resultsByCanon = new Map<string, VerifiedListing>();
let settingsCache: ExtensionSettings | null = null;

let activeJobId: string | null = null;
let jobProgressText = '';
let jobCompleted = 0;
let jobTotal = 0;

let drawerOpen = false;
let minimized = false;
let condFilter: 'all' | 'new' | 'used' = 'all';
let sortKey: 'price' | 'store' | 'variant' = 'price';
let sortAsc = true;
let showRejected = false;
const expandedRowIds = new Set<string>();

let shadowRoot: ShadowRoot | null = null;

function formatMoney(v: number | null, currency = 'USD'): string {
  if (v === null) return '—';
  const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${sym}${v.toFixed(2)}`;
}

function conditionLabel(c: ListingCondition): string {
  if (c === 'new') return 'New';
  if (c === 'used') return 'Used';
  if (c === 'refurbished') return 'Refurb';
  if (c === 'for_parts') return 'For Parts';
  return '';
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sendRuntimeMessage<T>(msg: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response as T);
    });
  });
}

function ensureShadowRoot(): ShadowRoot {
  if (shadowRoot) return shadowRoot;
  const existing = document.getElementById(HOST_ROOT_ID);
  if (existing?.shadowRoot) {
    shadowRoot = existing.shadowRoot;
    return shadowRoot;
  }
  const host = document.createElement('div');
  host.id = HOST_ROOT_ID;
  host.style.position = 'fixed';
  host.style.bottom = '16px';
  host.style.right = '16px';
  host.style.zIndex = '2147483646';
  document.documentElement.appendChild(host);
  shadowRoot = host.attachShadow({ mode: 'open' });
  return shadowRoot;
}

function updateInlineCardBadge(card: ScannedCard): void {
  const { element, candidate } = card;
  const canon = candidate.canonicalUrl;
  const existing = element.querySelector<HTMLElement>(`[${BADGE_ATTR}="${CSS.escape(canon)}"]`);
  const badgeWrap = existing || document.createElement('div');

  if (!existing) {
    badgeWrap.setAttribute(BADGE_ATTR, canon);
    badgeWrap.style.cssText =
      'display:inline-flex;align-items:center;gap:6px;margin:4px 0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;font-size:11px;line-height:1.2;z-index:10;position:relative;';
    element.insertBefore(badgeWrap, element.firstChild);
  }

  const verified = resultsByCanon.get(canon);
  badgeWrap.innerHTML = '';

  const pill = document.createElement('span');
  pill.style.cssText =
    'display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;font-weight:600;border:1px solid transparent;';

  if (verified) {
    if (verified.bucket === 'verified') {
      const jumped = verified.priceDelta !== null && verified.priceDelta > 1;
      pill.style.background = jumped ? '#fef3c7' : '#dcfce7';
      pill.style.color = jumped ? '#92400e' : '#166534';
      pill.style.borderColor = jumped ? '#f59e0b' : '#22c55e';
      const deltaStr = jumped ? ` (+${formatMoney(verified.priceDelta, verified.currency)} vs ad)` : '';
      const variantShort =
        verified.selectedVariant && verified.selectedVariant !== 'Standard listing'
          ? ` · ${verified.selectedVariant.slice(0, 28)}`
          : '';
      const auctionTag = verified.isAuction ? ' · Auction' : '';
      pill.textContent = `${jumped ? '⚠' : '✓'} ${formatMoney(verified.verifiedTotalPrice, verified.currency)}${deltaStr}${auctionTag}${variantShort}`;
      pill.title = verified.reason;
    } else if (verified.bucket === 'rejected') {
      pill.style.background = '#fee2e2';
      pill.style.color = '#991b1b';
      pill.style.borderColor = '#ef4444';
      pill.textContent = `✕ Rejected: ${verified.reason.replace(/^Rejected:\s*/i, '').slice(0, 48)}`;
      pill.title = verified.reason;
    } else {
      pill.style.background = '#ffedd5';
      pill.style.color = '#9a3412';
      pill.style.borderColor = '#fb923c';
      pill.textContent = `⚠ Manual check needed`;
      pill.title = verified.reason;
    }
    badgeWrap.appendChild(pill);
    return;
  }

  if (candidate.triageStatus !== 'ok') {
    pill.style.background = '#fee2e2';
    pill.style.color = '#991b1b';
    pill.style.borderColor = '#f87171';
    pill.textContent =
      candidate.triageStatus === 'auction'
        ? '✕ Auction'
        : `✕ Bait: ${(candidate.triageReason || 'Mismatch').slice(0, 36)}`;
    pill.title = candidate.triageReason || 'Flagged by CheapCheck';
    badgeWrap.appendChild(pill);
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Check Real Price';
  btn.style.cssText =
    'padding:3px 8px;border-radius:999px;border:1px solid #3b82f6;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:600;cursor:pointer;';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void startVerification([candidate], false);
  });
  badgeWrap.appendChild(btn);
}

function updateAllInlineBadges(): void {
  for (const card of scannedCards) {
    updateInlineCardBadge(card);
  }
}

async function startVerification(
  candidates: SearchCardCandidate[],
  forceRefresh: boolean
): Promise<void> {
  if (candidates.length === 0) return;
  if (activeJobId) {
    await sendRuntimeMessage({ type: 'CANCEL_JOB', jobId: activeJobId }).catch(() => {});
  }

  const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  activeJobId = jobId;
  jobCompleted = 0;
  jobTotal = candidates.length;
  jobProgressText = `Starting verification (${candidates.length} item${candidates.length === 1 ? '' : 's'})...`;
  drawerOpen = true;
  minimized = false;
  renderOverlay();

  await sendRuntimeMessage({
    type: 'VERIFY_BATCH',
    jobId,
    spec: currentSpec,
    candidates,
    forceRefresh,
  });
}

async function cancelActiveJob(): Promise<void> {
  if (!activeJobId) return;
  const id = activeJobId;
  activeJobId = null;
  jobProgressText = '';
  await sendRuntimeMessage({ type: 'CANCEL_JOB', jobId: id }).catch(() => {});
  renderOverlay();
}

async function refilterWithUpdatedSpec(): Promise<void> {
  // Re-run instant triage on all scanned cards
  for (const sc of scannedCards) {
    const t = triageSearchCard(sc.candidate, currentSpec);
    sc.candidate.triageStatus = t.status;
    sc.candidate.triageReason = t.reason;
  }

  const res = await sendRuntimeMessage<{ ok: boolean; results?: VerifiedListing[] }>({
    type: 'REFILTER_URLS',
    spec: currentSpec,
    candidates: scannedCards.map((s) => s.candidate),
  }).catch(() => ({ ok: false, results: [] as VerifiedListing[] }));

  if (res.ok && res.results) {
    const nextMap = new Map<string, VerifiedListing>();
    for (const r of res.results) {
      nextMap.set(r.canonicalUrl, r);
    }
    resultsByCanon = nextMap;
  }
  updateAllInlineBadges();
  renderOverlay();
}

function getSortedResults(): {
  verified: VerifiedListing[];
  unverified: VerifiedListing[];
  rejected: VerifiedListing[];
  lowestPrice: number | null;
} {
  const all = Array.from(resultsByCanon.values());
  const verifiedAll = all.filter((r) => r.bucket === 'verified');
  const unverified = all.filter((r) => r.bucket === 'unverified');
  const rejected = all.filter((r) => r.bucket === 'rejected');

  const verified = verifiedAll
    .filter((r) => {
      if (condFilter === 'new') return r.condition === 'new';
      if (condFilter === 'used') return r.condition === 'used' || r.condition === 'refurbished';
      return true;
    })
    .sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'price') {
        cmp =
          (a.verifiedTotalPrice ?? Number.POSITIVE_INFINITY) -
          (b.verifiedTotalPrice ?? Number.POSITIVE_INFINITY);
      } else if (sortKey === 'store') {
        cmp = a.store.localeCompare(b.store);
      } else {
        cmp = (a.selectedVariant || '').localeCompare(b.selectedVariant || '');
      }
      return sortAsc ? cmp : -cmp;
    });

  const prices = verified
    .map((r) => r.verifiedTotalPrice)
    .filter((p): p is number => p !== null);
  const lowestPrice = prices.length > 0 ? Math.min(...prices) : null;

  return { verified, unverified, rejected, lowestPrice };
}

function renderOverlay(): void {
  const isGoogleShopping =
    window.location.hostname.toLowerCase().includes('google.') &&
    /[?&](?:udm=28|tbm=shop)\b/i.test(window.location.search);

  if (scannedCards.length === 0 && !isGoogleShopping) {
    const existing = document.getElementById(HOST_ROOT_ID);
    if (existing) existing.remove();
    shadowRoot = null;
    return;
  }

  const root = ensureShadowRoot();
  if (scannedCards.length === 0) {
    root.innerHTML = `
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif; }
        .bar { display: flex; align-items: center; gap: 8px; background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 999px; padding: 8px 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.45); font-size: 12px; }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; flex-shrink: 0; }
        .btn { border: 1px solid #334155; background: #1e293b; color: #f8fafc; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      </style>
      <div class="bar">
        <span class="dot"></span>
        <span>CheapCheck · 0 cards</span>
        <button class="btn btn-primary" id="cc-rescan-empty">Rescan</button>
      </div>
    `;
    root.getElementById('cc-rescan-empty')?.addEventListener('click', () => {
      void initializeScan();
    });
    return;
  }
  const maxVerify = settingsCache?.maxVerifyCount ?? 20;
  const okCount = scannedCards.filter((s) => s.candidate.triageStatus === 'ok').length;
  const baitCount = scannedCards.length - okCount;
  const { verified, unverified, rejected, lowestPrice } = getSortedResults();

  const css = `
    <style>
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', sans-serif; }
      .bar {
        display: flex; align-items: center; gap: 8px;
        background: #0f172a; color: #e2e8f0; border: 1px solid #334155;
        border-radius: 999px; padding: 8px 12px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.45); font-size: 12px;
      }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex-shrink: 0; }
      .btn {
        border: 1px solid #334155; background: #1e293b; color: #f8fafc;
        padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer;
      }
      .btn:hover:not(:disabled) { background: #334155; }
      .btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
      .btn-primary:hover:not(:disabled) { background: #1d4ed8; }
      .btn-danger { background: #7f1d1d; border-color: #ef4444; color: #fecaca; }
      .panel {
        width: min(680px, calc(100vw - 32px)); max-height: 76vh;
        display: flex; flex-direction: column;
        background: #0b1120; color: #e2e8f0; border: 1px solid #334155;
        border-radius: 12px; box-shadow: 0 16px 48px rgba(0,0,0,0.6); overflow: hidden;
        font-size: 13px;
      }
      .panel-header {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 14px; background: #111827; border-bottom: 1px solid #1f2937;
      }
      .panel-body { padding: 12px 14px; overflow-y: auto; flex: 1; }
      .spec-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-bottom: 8px; font-size: 11px; }
      .spec-lbl { color: #94a3b8; font-weight: 600; text-transform: uppercase; min-width: 68px; }
      .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-weight: 600; }
      .chip-must { background: rgba(59,130,246,0.18); color: #93c5fd; border: 1px solid rgba(59,130,246,0.35); }
      .chip-ex { background: rgba(239,68,68,0.16); color: #fca5a5; border: 1px solid rgba(239,68,68,0.3); }
      .chip button { border: none; background: none; color: inherit; cursor: pointer; padding: 0; font-size: 12px; }
      .chip-input {
        background: #0f172a; color: #e2e8f0; border: 1px solid #334155;
        border-radius: 999px; padding: 2px 8px; font-size: 11px; width: 105px;
      }
      .progress {
        background: rgba(37,99,235,0.15); border: 1px solid rgba(59,130,246,0.35);
        border-radius: 8px; padding: 8px 10px; margin-bottom: 10px; font-size: 12px;
      }
      .track { height: 5px; background: #1e293b; border-radius: 999px; margin-top: 6px; overflow: hidden; }
      .fill { height: 100%; background: #3b82f6; transition: width 0.2s; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 6px; }
      th {
        text-align: left; padding: 7px 8px; color: #94a3b8; font-size: 11px;
        text-transform: uppercase; background: #111827; border-bottom: 1px solid #1f2937;
        cursor: pointer; user-select: none;
      }
      td { padding: 7px 8px; border-bottom: 1px solid #1e293b; vertical-align: middle; }
      tr.row { cursor: pointer; }
      tr.row:hover { background: rgba(255,255,255,0.03); }
      tr.best td:first-child { box-shadow: inset 3px 0 0 #22c55e; }
      .price { font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .price-best { color: #22c55e; }
      .badge { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 600; }
      .b-green { background: rgba(34,197,94,0.16); color: #4ade80; }
      .b-amber { background: rgba(245,158,11,0.18); color: #fbbf24; }
      .b-red { background: rgba(239,68,68,0.16); color: #f87171; }
      .b-gray { background: #1e293b; color: #94a3b8; }
      .desc-title {
        font-weight: 600; color: #f1f5f9; line-height: 1.3;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .desc-meta {
        display: flex; align-items: center; flex-wrap: wrap; gap: 5px;
        margin-top: 3px; font-size: 11px; color: #94a3b8;
      }
      .detail { background: #0f172a; padding: 9px 10px; font-size: 12px; color: #cbd5e1; }
      .detail-meta { display: flex; flex-wrap: wrap; gap: 10px; margin: 6px 0; font-size: 11px; color: #94a3b8; }
      a.link { color: #60a5fa; text-decoration: none; font-weight: 600; }
      a.link:hover { text-decoration: underline; }
      .tabs { display: inline-flex; gap: 4px; background: #111827; padding: 2px; border-radius: 8px; border: 1px solid #1f2937; }
      .tab { border: none; background: transparent; color: #94a3b8; padding: 3px 8px; border-radius: 6px; font-size: 11px; cursor: pointer; }
      .tab.active { background: #1e293b; color: #f8fafc; font-weight: 600; }
      .sub-toggle {
        width: 100%; display: flex; justify-content: space-between; align-items: center;
        background: #111827; border: 1px solid #1f2937; color: #e2e8f0;
        border-radius: 8px; padding: 7px 10px; margin-top: 10px; cursor: pointer; font-size: 12px; font-weight: 600;
      }
    </style>
  `;

  if (minimized) {
    root.innerHTML = `${css}<div class="bar"><span class="dot"></span><button class="btn" id="cc-expand">CheapCheck (${verified.length})</button></div>`;
    root.getElementById('cc-expand')?.addEventListener('click', () => {
      minimized = false;
      renderOverlay();
    });
    return;
  }

  if (!drawerOpen) {
    const isEbay = window.location.hostname.toLowerCase().includes('ebay.');
    const includeAuctions = Boolean(currentSpec.includeAuctions);
    const verifyN = Math.min(maxVerify, okCount || scannedCards.length);
    const bestLabel = lowestPrice !== null ? ` · Best: <strong style="color:#4ade80">${formatMoney(lowestPrice)}</strong>` : '';
    const auctionBtnHtml = isEbay
      ? `<button class="btn" id="cc-toggle-auctions" style="${
          includeAuctions
            ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;color:#fde68a;'
            : ''
        }" title="Include or hide eBay auction listings">Auctions: ${includeAuctions ? 'On' : 'Off'}</button>`
      : '';
    root.innerHTML = `${css}
      <div class="bar">
        <span class="dot"></span>
        <span><strong>CheapCheck</strong> · ${scannedCards.length} items${baitCount > 0 ? ` (${baitCount} bait)` : ''}${bestLabel}</span>
        ${auctionBtnHtml}
        <button class="btn btn-primary" id="cc-verify-top">Verify Top ${verifyN}</button>
        <button class="btn" id="cc-open-table">Table${resultsByCanon.size > 0 ? ` (${verified.length})` : ''}</button>
        <button class="btn" id="cc-min" title="Minimize">−</button>
      </div>
    `;
    root.getElementById('cc-toggle-auctions')?.addEventListener('click', () => {
      const nextVal = !currentSpec.includeAuctions;
      currentSpec = { ...currentSpec, includeAuctions: nextVal };
      if (settingsCache) settingsCache = { ...settingsCache, includeEbayAuctions: nextVal };
      void sendRuntimeMessage({
        type: 'SAVE_SETTINGS',
        settings: { includeEbayAuctions: nextVal },
      }).catch(() => {});
      void refilterWithUpdatedSpec();
    });
    root.getElementById('cc-verify-top')?.addEventListener('click', () => {
      const toCheck = scannedCards
        .map((s) => s.candidate)
        .filter((c) => c.triageStatus === 'ok')
        .slice(0, maxVerify);
      const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== 'ok');
      void startVerification([...toCheck, ...bait], false);
    });
    root.getElementById('cc-open-table')?.addEventListener('click', () => {
      drawerOpen = true;
      renderOverlay();
    });
    root.getElementById('cc-min')?.addEventListener('click', () => {
      minimized = true;
      renderOverlay();
    });
    return;
  }

  const pct = jobTotal > 0 ? Math.round((jobCompleted / jobTotal) * 100) : 0;
  const verifyN = Math.min(maxVerify, okCount || scannedCards.length);

  const verifiedRowsHtml =
    verified.length === 0
      ? `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;">${
          activeJobId
            ? 'Checking listings in a background tab...'
            : 'Click <strong>Verify Top ' + verifyN + '</strong> above (or <strong>Check Real Price</strong> on any listing).'
        }</div>`
      : `
        <table>
          <thead>
            <tr>
              <th data-sort="store">Listing ${sortKey === 'store' ? (sortAsc ? '↑' : '↓') : ''}</th>
              <th data-sort="price">Verified Total ${sortKey === 'price' ? (sortAsc ? '↑' : '↓') : ''}</th>
              <th style="text-align:right">Link</th>
            </tr>
          </thead>
          <tbody>
            ${verified
              .map((r) => {
                const isBest = lowestPrice !== null && r.verifiedTotalPrice === lowestPrice;
                const expanded = expandedRowIds.has(r.canonicalUrl);
                const cond = conditionLabel(r.condition);
                const hasSpecificVariant =
                  Boolean(r.selectedVariant) && r.selectedVariant !== 'Standard listing';
                const deltaHtml =
                  r.priceDelta !== null && r.priceDelta > 1
                    ? ` <span class="badge b-amber">+${formatMoney(r.priceDelta, r.currency)} vs ad</span>`
                    : '';
                return `
                  <tr class="row ${isBest ? 'best' : ''}" data-expand="${escapeHtml(r.canonicalUrl)}">
                    <td style="max-width:390px;">
                      <div class="desc-title" title="${escapeHtml(r.title)}">${escapeHtml(r.title)}</div>
                      <div class="desc-meta">
                        <span>${escapeHtml(r.store)}</span>
                        ${hasSpecificVariant ? `<span class="badge b-green">${escapeHtml((r.selectedVariant || '').slice(0, 42))}</span>` : ''}
                        ${r.isAuction ? '<span class="badge b-amber">Auction</span>' : ''}
                        ${cond ? `<span class="badge b-gray">${cond}</span>` : ''}
                      </div>
                    </td>
                    <td class="price ${isBest ? 'price-best' : ''}">
                      ${formatMoney(r.verifiedTotalPrice, r.currency)}${deltaHtml}
                    </td>
                    <td style="text-align:right;white-space:nowrap;">
                      ${
                        r.url.startsWith('gshop-card://') || r.url.startsWith('fb-tile://')
                          ? `<button class="btn btn-primary" data-card-open="${escapeHtml(r.canonicalUrl)}">View</button>`
                          : `<a class="link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
                      }
                    </td>
                  </tr>
                  ${
                    expanded
                      ? `<tr><td colspan="3" class="detail">
                          <div style="font-weight:600;color:#f8fafc;">${escapeHtml(r.title)}</div>
                          <div class="detail-meta">
                            <span>Ad: <strong>${formatMoney(r.advertisedPrice, r.currency)}</strong></span>
                            <span>Item: <strong>${formatMoney(r.verifiedItemPrice, r.currency)}</strong></span>
                            <span>Shipping: <strong>${r.shippingPrice === 0 ? 'Free' : formatMoney(r.shippingPrice, r.currency)}</strong></span>
                            <span>Source: <strong>${escapeHtml(r.extractor)}${r.availableVariantsCount > 0 ? ` (${r.availableVariantsCount} options)` : ''}${r.fromCache ? ' · cached' : ''}</strong></span>
                          </div>
                          <div>${escapeHtml(r.reason)}</div>
                          <div style="margin-top:6px;text-align:right;">
                            <button class="btn" data-refresh="${escapeHtml(r.canonicalUrl)}">Refresh Live</button>
                          </div>
                        </td></tr>`
                      : ''
                  }
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;

  const unverifiedHtml =
    unverified.length === 0
      ? ''
      : `
        <div style="margin-top:12px;">
          <div style="font-size:12px;font-weight:600;color:#fbbf24;margin-bottom:4px;">
            Unverified / Needs Manual Check (${unverified.length})
          </div>
          <table>
            <tbody>
              ${unverified
                .map(
                  (r) => `
                <tr>
                  <td style="max-width:390px;">
                    <div class="desc-title" title="${escapeHtml(r.title)}">${escapeHtml(r.title)}</div>
                    <div class="desc-meta">
                      <span>${escapeHtml(r.store)}</span>
                      <span>· ${escapeHtml(r.reason)}</span>
                    </div>
                  </td>
                  <td class="price">${formatMoney(r.advertisedPrice, r.currency)}</td>
                  <td style="text-align:right;white-space:nowrap;">
                    ${
                      r.url.startsWith('gshop-card://') || r.url.startsWith('fb-tile://')
                        ? `<button class="btn" data-card-open="${escapeHtml(r.canonicalUrl)}">View</button>`
                        : `<a class="link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
                    }
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

  const rejectedHtml =
    rejected.length === 0
      ? ''
      : `
        <button class="sub-toggle" id="cc-toggle-rejected">
          <span>Rejected / Bait Listings <span class="badge b-red">${rejected.length}</span></span>
          <span>${showRejected ? '▾' : '▸'}</span>
        </button>
        ${
          showRejected
            ? `<table><tbody>${rejected
                .map(
                  (r) => `
                  <tr>
                    <td><strong>${escapeHtml(r.store)}</strong></td>
                    <td class="price" style="color:#94a3b8;">${formatMoney(r.advertisedPrice ?? r.verifiedTotalPrice, r.currency)}</td>
                    <td>
                      <div>${escapeHtml(r.title.slice(0, 80))}</div>
                      <div style="color:#fca5a5;font-size:11px;">${escapeHtml(r.reason)}</div>
                    </td>
                    <td style="text-align:right;">${
                      r.url.startsWith('gshop-card://') || r.url.startsWith('fb-tile://')
                        ? `<button class="btn" data-card-open="${escapeHtml(r.canonicalUrl)}">View</button>`
                        : `<a class="link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
                    }</td>
                  </tr>`
                )
                .join('')}</tbody></table>`
            : ''
        }
      `;

  root.innerHTML = `${css}
    <div class="panel">
      <div class="panel-header">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="dot"></span>
          <strong>CheapCheck</strong>
          <span style="color:#94a3b8;font-size:12px;">${escapeHtml(currentSpec.rawQuery || 'Search')}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          ${
            activeJobId
              ? `<button class="btn btn-danger" id="cc-stop">Stop</button>`
              : `<button class="btn btn-primary" id="cc-verify-all">Verify Top ${verifyN}</button>`
          }
          <button class="btn" id="cc-collapse">Hide</button>
        </div>
      </div>

      <div class="panel-body">
        <div class="spec-row">
          <span class="spec-lbl">Must match</span>
          ${currentSpec.mustMatch
            .map(
              (m) =>
                `<span class="chip chip-must">${escapeHtml(m)} <button data-rm-must="${escapeHtml(m)}">×</button></span>`
            )
            .join('')}
          <input class="chip-input" id="cc-add-must" placeholder="+ spec (Enter)" />
        </div>
        <div class="spec-row">
          <span class="spec-lbl">Exclude</span>
          ${currentSpec.excludeTerms
            .map(
              (ex) =>
                `<span class="chip chip-ex">${escapeHtml(ex)} <button data-rm-ex="${escapeHtml(ex)}">×</button></span>`
            )
            .join('')}
          <input class="chip-input" id="cc-add-ex" placeholder="+ exclude (Enter)" />
        </div>

        ${
          activeJobId
            ? `<div class="progress">
                <div style="display:flex;justify-content:space-between;">
                  <span>${escapeHtml(jobProgressText)}</span>
                  <strong>${jobCompleted}/${jobTotal}</strong>
                </div>
                <div class="track"><div class="fill" style="width:${Math.max(6, pct)}%"></div></div>
              </div>`
            : ''
        }

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:12px;">Verified Matches <span class="badge b-green">${verified.length}</span></strong>
          <div style="display:flex;align-items:center;gap:6px;">
            ${
              window.location.hostname.toLowerCase().includes('ebay.')
                ? `<button class="btn" id="cc-toggle-auctions-drawer" style="padding:3px 9px;font-size:11px;${
                    currentSpec.includeAuctions
                      ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;color:#fde68a;'
                      : ''
                  }" title="Include or hide eBay auction listings">Auctions: ${currentSpec.includeAuctions ? 'On' : 'Off'}</button>`
                : ''
            }
            <div class="tabs">
              <button class="tab ${condFilter === 'all' ? 'active' : ''}" data-cond="all">All</button>
              <button class="tab ${condFilter === 'new' ? 'active' : ''}" data-cond="new">New</button>
              <button class="tab ${condFilter === 'used' ? 'active' : ''}" data-cond="used">Used</button>
            </div>
          </div>
        </div>

        ${verifiedRowsHtml}
        ${unverifiedHtml}
        ${rejectedHtml}
      </div>
    </div>
  `;

  // Wire event handlers inside Shadow DOM
  root.getElementById('cc-collapse')?.addEventListener('click', () => {
    drawerOpen = false;
    renderOverlay();
  });

  root.getElementById('cc-toggle-auctions-drawer')?.addEventListener('click', () => {
    const nextVal = !currentSpec.includeAuctions;
    currentSpec = { ...currentSpec, includeAuctions: nextVal };
    if (settingsCache) settingsCache = { ...settingsCache, includeEbayAuctions: nextVal };
    void sendRuntimeMessage({
      type: 'SAVE_SETTINGS',
      settings: { includeEbayAuctions: nextVal },
    }).catch(() => {});
    void refilterWithUpdatedSpec();
  });

  root.getElementById('cc-stop')?.addEventListener('click', () => {
    void cancelActiveJob();
  });

  root.getElementById('cc-verify-all')?.addEventListener('click', () => {
    const okList = scannedCards
      .map((s) => s.candidate)
      .filter((c) => c.triageStatus === 'ok')
      .slice(0, maxVerify);
    const bait = scannedCards.map((s) => s.candidate).filter((c) => c.triageStatus !== 'ok');
    void startVerification([...okList, ...bait], false);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-rm-must]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.rmMust || '';
      currentSpec = {
        ...currentSpec,
        mustMatch: currentSpec.mustMatch.filter((m) => m !== val),
      };
      void refilterWithUpdatedSpec();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-rm-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.rmEx || '';
      currentSpec = {
        ...currentSpec,
        excludeTerms: currentSpec.excludeTerms.filter((e) => e !== val),
      };
      void refilterWithUpdatedSpec();
    });
  });

  const mustInput = root.getElementById('cc-add-must') as HTMLInputElement | null;
  mustInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && mustInput.value.trim()) {
      e.preventDefault();
      const val = mustInput.value.trim();
      if (!currentSpec.mustMatch.includes(val)) {
        currentSpec = { ...currentSpec, mustMatch: [...currentSpec.mustMatch, val] };
        void refilterWithUpdatedSpec();
      }
    }
  });

  const exInput = root.getElementById('cc-add-ex') as HTMLInputElement | null;
  exInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && exInput.value.trim()) {
      e.preventDefault();
      const val = exInput.value.trim();
      if (!currentSpec.excludeTerms.includes(val)) {
        currentSpec = { ...currentSpec, excludeTerms: [...currentSpec.excludeTerms, val] };
        void refilterWithUpdatedSpec();
      }
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-cond]').forEach((btn) => {
    btn.addEventListener('click', () => {
      condFilter = (btn.dataset.cond as 'all' | 'new' | 'used') || 'all';
      renderOverlay();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort as 'price' | 'store' | 'variant';
      if (sortKey === key) sortAsc = !sortAsc;
      else {
        sortKey = key;
        sortAsc = true;
      }
      renderOverlay();
    });
  });

  root.querySelectorAll<HTMLElement>('[data-expand]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a, button')) return;
      const canon = tr.dataset.expand || '';
      if (expandedRowIds.has(canon)) expandedRowIds.delete(canon);
      else expandedRowIds.add(canon);
      renderOverlay();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-refresh]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const canon = btn.dataset.refresh || '';
      const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
      if (found) {
        void startVerification([found.candidate], true);
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-card-open]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const canon = btn.dataset.cardOpen || '';
      const found = scannedCards.find((s) => s.candidate.canonicalUrl === canon);
      if (found) {
        drawerOpen = false;
        renderOverlay();
        found.element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const clickTarget =
          found.element.querySelector<HTMLElement>('a[href], img, [role="button"]') || found.element;
        window.setTimeout(() => clickTarget.click(), 180);
      }
    });
  });

  root.getElementById('cc-toggle-rejected')?.addEventListener('click', () => {
    showRejected = !showRejected;
    renderOverlay();
  });
}

// Listen for background verification progress messages
chrome.runtime.onMessage.addListener((msg: BackgroundProgressMessage) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'JOB_PROGRESS' && msg.jobId === activeJobId) {
    jobProgressText = `Checking ${msg.currentStore} (${msg.currentIndex + 1}/${msg.total})...`;
    renderOverlay();
  } else if (msg.type === 'JOB_RESULT') {
    resultsByCanon.set(msg.result.canonicalUrl, msg.result);
    if (msg.jobId === activeJobId) {
      jobCompleted = msg.completed;
      jobTotal = msg.total;
    }
    const matchingCard = scannedCards.find(
      (s) => s.candidate.canonicalUrl === msg.result.canonicalUrl
    );
    if (matchingCard) updateInlineCardBadge(matchingCard);
    renderOverlay();
  } else if (msg.type === 'JOB_DONE' && msg.jobId === activeJobId) {
    activeJobId = null;
    jobProgressText = '';
    renderOverlay();
  }
});

let lastTrackedUrl = window.location.href;
let currentSearchQuery = '';

async function hydrateCachedForCards(cards: ScannedCard[]): Promise<void> {
  if (cards.length === 0) return;
  const cachedRes = await sendRuntimeMessage<{
    ok: boolean;
    cachedResults?: Record<string, VerifiedListing>;
  }>({
    type: 'LOOKUP_CACHED',
    canonicalUrls: cards.map((s) => s.candidate.canonicalUrl),
    spec: currentSpec,
  }).catch(() => ({ ok: false, cachedResults: undefined }));

  if (cachedRes.ok && cachedRes.cachedResults) {
    for (const [canon, r] of Object.entries(cachedRes.cachedResults)) {
      const card = cards.find((s) => s.candidate.canonicalUrl === canon);
      if (card && card.candidate.advertisedPrice !== null && r.verifiedTotalPrice !== null) {
        r.advertisedPrice = card.candidate.advertisedPrice;
        r.priceDelta =
          Math.round((r.verifiedTotalPrice - card.candidate.advertisedPrice) * 100) / 100;
      }
      resultsByCanon.set(canon, r);
    }
  }
}

function clearPreviousPageBadges(): void {
  document.querySelectorAll(`[${BADGE_ATTR}]`).forEach((el) => el.remove());
}

async function initializeScan(): Promise<void> {
  const query = extractSearchQueryFromUrl(window.location.href, document);
  currentSearchQuery = query;
  if (!query) {
    scannedCards = [];
    resultsByCanon.clear();
    clearPreviousPageBadges();
    renderOverlay();
    return;
  }

  if (!settingsCache) {
    const settingsRes = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
      type: 'GET_SETTINGS',
    }).catch(() => ({ ok: false, settings: undefined }));
    if (settingsRes.ok && settingsRes.settings) {
      settingsCache = settingsRes.settings;
    }
  }

  const isEbay = window.location.hostname.toLowerCase().includes('ebay.');
  currentSpec = {
    ...parseQueryToSpec(query),
    includeAuctions: Boolean(isEbay && settingsCache?.includeEbayAuctions),
  };

  scannedCards = scanSearchPage(document, window.location.href, currentSpec);
  if (scannedCards.length === 0) {
    renderOverlay();
    return;
  }

  await hydrateCachedForCards(scannedCards);
  updateAllInlineBadges();
  renderOverlay();
}

async function handleSpaUrlChange(): Promise<void> {
  if (window.location.href === lastTrackedUrl) return;
  lastTrackedUrl = window.location.href;
  await cancelActiveJob();
  clearPreviousPageBadges();
  scannedCards = [];
  resultsByCanon.clear();
  expandedRowIds.clear();
  drawerOpen = false;
  minimized = false;
  await initializeScan();
}

// Watch for SPA route changes (Facebook Marketplace & Mercari navigate without full page reloads)
window.addEventListener('popstate', () => {
  void handleSpaUrlChange();
});
window.setInterval(() => {
  if (window.location.href !== lastTrackedUrl) {
    void handleSpaUrlChange();
  }
}, 750);

// Re-scan lazily loaded / infinite-scroll cards (Facebook Marketplace, Mercari, AliExpress, Google)
let rescanTimer: number | null = null;
const observer = new MutationObserver(() => {
  if (window.location.href !== lastTrackedUrl) {
    void handleSpaUrlChange();
    return;
  }
  if (!currentSearchQuery || rescanTimer !== null) return;
  rescanTimer = window.setTimeout(async () => {
    rescanTimer = null;
    if (!currentSearchQuery) return;
    const prevSet = new Set(scannedCards.map((s) => s.candidate.canonicalUrl));
    const fresh = scanSearchPage(document, window.location.href, currentSpec);
    const newlyFound = fresh.filter((s) => !prevSet.has(s.candidate.canonicalUrl));
    if (newlyFound.length > 0 || (scannedCards.length === 0 && fresh.length > 0)) {
      scannedCards = fresh;
      await hydrateCachedForCards(newlyFound);
      updateAllInlineBadges();
      renderOverlay();
    }
  }, 900);
});

void initializeScan().then(() => {
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
});
