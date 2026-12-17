import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Monitor,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  ListingCondition,
  VerifiedResult,
  VisibleBrowserSessionInfo,
} from '../../../shared/types.js';

interface ResultsTableProps {
  results: VerifiedResult[];
  refreshingId: string | null;
  onRefreshResult: (resultId: string) => void;
  activeBrowserSession: VisibleBrowserSessionInfo | null;
  browserBusy: boolean;
  onOpenVisibleBrowser: (result: VerifiedResult) => void;
  onCaptureVisibleBrowser: () => void;
  onCloseVisibleBrowser: () => void;
}

type SortKey = 'price' | 'store' | 'variant';
type ConditionFilter = 'all' | 'new' | 'used';

function formatMoney(value: number | null, currency = 'USD'): string {
  if (value === null) return '—';
  const symbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${symbol}${value.toFixed(2)}`;
}

function conditionLabel(cond: ListingCondition): string {
  switch (cond) {
    case 'new':
      return 'New';
    case 'used':
      return 'Used';
    case 'refurbished':
      return 'Refurb';
    case 'for_parts':
      return 'For Parts';
    default:
      return '';
  }
}

export function ResultsTable({
  results,
  refreshingId,
  onRefreshResult,
  activeBrowserSession,
  browserBusy,
  onOpenVisibleBrowser,
  onCaptureVisibleBrowser,
  onCloseVisibleBrowser,
}: ResultsTableProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>('price');
  const [sortAsc, setSortAsc] = useState(true);
  const [condFilter, setCondFilter] = useState<ConditionFilter>('all');
  const [showRejected, setShowRejected] = useState(false);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const verifiedAll = useMemo(() => results.filter((r) => r.bucket === 'verified'), [results]);
  const unverified = useMemo(() => results.filter((r) => r.bucket === 'unverified'), [results]);
  const rejected = useMemo(() => results.filter((r) => r.bucket === 'rejected'), [results]);

  const verifiedFiltered = useMemo(() => {
    const filtered = verifiedAll.filter((r) => {
      if (condFilter === 'new') return r.condition === 'new';
      if (condFilter === 'used') return r.condition === 'used' || r.condition === 'refurbished';
      return true;
    });

    return [...filtered].sort((a, b) => {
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
  }, [verifiedAll, condFilter, sortKey, sortAsc]);

  const lowestVerifiedPrice = useMemo(() => {
    const prices = verifiedFiltered
      .map((r) => r.verifiedTotalPrice)
      .filter((p): p is number => p !== null);
    return prices.length > 0 ? Math.min(...prices) : null;
  }, [verifiedFiltered]);

  return (
    <div>
      {/* Visible browser active handoff banner */}
      {activeBrowserSession && (
        <div
          className="card"
          style={{
            borderColor: 'var(--amber)',
            background: 'rgba(245, 158, 11, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Monitor size={15} color="#f59e0b" />
              Visible browser open for manual inspection
            </div>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
              Complete any verification or select the exact variant in the browser window, then
              click <strong>Capture Page Now</strong>.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onCaptureVisibleBrowser}
              disabled={browserBusy}
            >
              <Camera size={14} />
              {browserBusy ? 'Capturing...' : 'Capture Page Now'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onCloseVisibleBrowser}
              disabled={browserBusy}
            >
              <X size={14} />
              Close
            </button>
          </div>
        </div>
      )}

      {/* 1. Verified Matches — Compact Sortable Table */}
      <div className="section-header">
        <h2 className="section-title">
          <CheckCircle2 size={17} color="#22c55e" />
          Verified Matches
          <span className="badge badge-green">{verifiedFiltered.length}</span>
        </h2>

        <div className="pill-tabs">
          <button
            type="button"
            className={`pill-tab ${condFilter === 'all' ? 'active' : ''}`}
            onClick={() => setCondFilter('all')}
          >
            All ({verifiedAll.length})
          </button>
          <button
            type="button"
            className={`pill-tab ${condFilter === 'new' ? 'active' : ''}`}
            onClick={() => setCondFilter('new')}
          >
            New ({verifiedAll.filter((r) => r.condition === 'new').length})
          </button>
          <button
            type="button"
            className={`pill-tab ${condFilter === 'used' ? 'active' : ''}`}
            onClick={() => setCondFilter('used')}
          >
            Used / Refurb (
            {verifiedAll.filter((r) => r.condition === 'used' || r.condition === 'refurbished').length}
            )
          </button>
        </div>
      </div>

      {verifiedFiltered.length === 0 ? (
        <div className="card empty-state" style={{ padding: '24px 16px' }}>
          No verified matches yet
          {condFilter !== 'all' ? ' for the selected condition filter.' : '.'}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="results-table">
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th className="sortable" onClick={() => handleSort('store')}>
                  Store {sortKey === 'store' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="sortable" onClick={() => handleSort('price')}>
                  Verified Total {sortKey === 'price' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="sortable" onClick={() => handleSort('variant')}>
                  Selected Variant {sortKey === 'variant' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th style={{ textAlign: 'right' }}>Link</th>
              </tr>
            </thead>
            <tbody>
              {verifiedFiltered.map((r) => {
                const isExpanded = expandedIds.has(r.id);
                const isBest =
                  lowestVerifiedPrice !== null && r.verifiedTotalPrice === lowestVerifiedPrice;
                const condText = conditionLabel(r.condition);

                return (
                  <React.Fragment key={r.id}>
                    <tr
                      className={`data-row ${isBest ? 'best-row' : ''}`}
                      onClick={() => toggleExpand(r.id)}
                    >
                      <td style={{ color: 'var(--muted)' }}>
                        {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <strong>{r.store}</strong>
                          {condText && <span className="badge badge-neutral">{condText}</span>}
                        </div>
                      </td>
                      <td className={`price-cell ${isBest ? 'price-best' : ''}`}>
                        {formatMoney(r.verifiedTotalPrice, r.currency)}
                        {r.priceDelta !== null && r.priceDelta > 1 && (
                          <span
                            className="badge badge-amber"
                            style={{ marginLeft: 7 }}
                            title={`Advertised as ${formatMoney(r.advertisedPrice, r.currency)}`}
                          >
                            +{formatMoney(r.priceDelta, r.currency)} vs ad
                          </span>
                        )}
                      </td>
                      <td className="variant-cell" title={r.selectedVariant || r.title}>
                        {r.selectedVariant || 'Standard listing'}
                      </td>
                      <td
                        style={{ textAlign: 'right', whiteSpace: 'nowrap' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          Open <ExternalLink size={12} />
                        </a>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="expanded-row">
                        <td colSpan={5}>
                          <div style={{ fontWeight: 600, marginBottom: 6 }}>{r.title}</div>

                          <div className="detail-grid">
                            <div className="detail-item">
                              <div className="detail-label">Advertised Price</div>
                              <div className="detail-value">
                                {formatMoney(r.advertisedPrice, r.currency)}
                              </div>
                            </div>
                            <div className="detail-item">
                              <div className="detail-label">Verified Item Price</div>
                              <div className="detail-value">
                                {formatMoney(r.verifiedItemPrice, r.currency)}
                              </div>
                            </div>
                            <div className="detail-item">
                              <div className="detail-label">Shipping</div>
                              <div className="detail-value">
                                {r.shippingPrice === 0
                                  ? 'Free'
                                  : r.shippingPrice !== null
                                    ? formatMoney(r.shippingPrice, r.currency)
                                    : 'Unknown'}
                              </div>
                            </div>
                            <div className="detail-item">
                              <div className="detail-label">Inspection</div>
                              <div className="detail-value">
                                {r.extractor}
                                {r.availableVariantsCount > 0
                                  ? ` (${r.availableVariantsCount} options)`
                                  : ''}
                                {r.fromCache ? ' · cached' : ''}
                              </div>
                            </div>
                          </div>

                          <div className="rationale-box">
                            <strong>Verification note:</strong> {r.reason}
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'flex-end',
                              gap: 8,
                              marginTop: 10,
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onRefreshResult(r.id)}
                              disabled={refreshingId === r.id}
                            >
                              <RefreshCw size={13} />
                              {refreshingId === r.id ? 'Refreshing...' : 'Refresh Live'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. Unverified / Blocked Bucket */}
      {unverified.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <div className="section-header">
            <h2 className="section-title">
              <ShieldAlert size={17} color="#f59e0b" />
              Unverified / Blocked (CAPTCHA or Login Wall)
              <span className="badge badge-amber">{unverified.length}</span>
            </h2>
          </div>
          <div className="table-wrap">
            <table className="results-table">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Ad Price</th>
                  <th>Reason</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {unverified.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.store}</strong>
                    </td>
                    <td className="price-cell">{formatMoney(r.advertisedPrice, r.currency)}</td>
                    <td style={{ color: 'var(--muted)', maxWidth: 420 }}>
                      <div style={{ color: 'var(--text)', fontWeight: 500, marginBottom: 2 }}>
                        {r.title}
                      </div>
                      <span style={{ fontSize: 12 }}>{r.reason}</span>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenVisibleBrowser(r)}
                          disabled={browserBusy || Boolean(activeBrowserSession)}
                          title="Open in a visible Chromium window so you can complete verification and capture the page"
                        >
                          <Monitor size={12} /> Visible Browser
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onRefreshResult(r.id)}
                          disabled={refreshingId === r.id}
                        >
                          <RefreshCw size={12} />
                        </button>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          Open <ExternalLink size={12} />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Rejected / Bait Bucket (Collapsible) */}
      {rejected.length > 0 && (
        <div>
          <button
            type="button"
            className="collapsible-header"
            onClick={() => setShowRejected((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={16} color="#ef4444" />
              Rejected / Bait Listings
              <span className="badge badge-red">{rejected.length}</span>
            </span>
            {showRejected ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showRejected && (
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="results-table">
                <thead>
                  <tr>
                    <th>Store</th>
                    <th>Ad Price</th>
                    <th>Listing & Why It Was Dropped</th>
                    <th style={{ textAlign: 'right' }}>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {rejected.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.store}</strong>
                      </td>
                      <td className="price-cell" style={{ color: 'var(--muted)' }}>
                        {formatMoney(r.advertisedPrice ?? r.verifiedTotalPrice, r.currency)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 500, marginBottom: 2 }}>{r.title}</div>
                        <div style={{ fontSize: 12, color: '#fca5a5' }}>{r.reason}</div>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          Open <ExternalLink size={12} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
