import React, { useState } from 'react';
import { Link2, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import type { QuerySpec } from '../../../shared/types.js';

interface SearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  manualUrlsText: string;
  onManualUrlsTextChange: (t: string) => void;
  forceRefresh: boolean;
  onForceRefreshChange: (v: boolean) => void;
  isRunning: boolean;
  onSearch: () => void;
  spec: QuerySpec | null;
  onUpdateSpec: (spec: QuerySpec) => void;
  onRefilter: () => void;
  isRefiltering: boolean;
}

export function SearchBar({
  query,
  onQueryChange,
  manualUrlsText,
  onManualUrlsTextChange,
  forceRefresh,
  onForceRefreshChange,
  isRunning,
  onSearch,
  spec,
  onUpdateSpec,
  onRefilter,
  isRefiltering,
}: SearchBarProps) {
  const [showUrlPaste, setShowUrlPaste] = useState(false);
  const [newMust, setNewMust] = useState('');
  const [newExclude, setNewExclude] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch();
  };

  const addMust = () => {
    if (!spec || !newMust.trim()) return;
    if (!spec.mustMatch.includes(newMust.trim())) {
      onUpdateSpec({ ...spec, mustMatch: [...spec.mustMatch, newMust.trim()] });
    }
    setNewMust('');
  };

  const removeMust = (term: string) => {
    if (!spec) return;
    onUpdateSpec({ ...spec, mustMatch: spec.mustMatch.filter((t) => t !== term) });
  };

  const addExclude = () => {
    if (!spec || !newExclude.trim()) return;
    if (!spec.excludeTerms.includes(newExclude.trim())) {
      onUpdateSpec({ ...spec, excludeTerms: [...spec.excludeTerms, newExclude.trim()] });
    }
    setNewExclude('');
  };

  const removeExclude = (term: string) => {
    if (!spec) return;
    onUpdateSpec({ ...spec, excludeTerms: spec.excludeTerms.filter((t) => t !== term) });
  };

  const pastedCount = manualUrlsText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('http://') || l.startsWith('https://')).length;

  return (
    <div className="card">
      <form onSubmit={handleSubmit}>
        <div className="search-row">
          <input
            className="search-input"
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder='What do you want to buy? e.g. "MI50 32gb" or "RTX 3090 24GB"'
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={isRunning || (!query.trim() && pastedCount === 0)}
          >
            <Search size={15} />
            {isRunning ? 'Checking...' : 'Find Cheapest'}
          </button>
        </div>

        <div className="search-subrow">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowUrlPaste((v) => !v)}
          >
            <Link2 size={14} />
            {showUrlPaste ? 'Hide URL Paste' : 'Paste Product URLs'}
            {pastedCount > 0 ? ` (${pastedCount})` : ''}
          </button>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={forceRefresh}
              onChange={(e) => onForceRefreshChange(e.target.checked)}
            />
            Bypass URL cache (force live fetch)
          </label>
        </div>

        {showUrlPaste && (
          <textarea
            className="url-paste-area"
            value={manualUrlsText}
            onChange={(e) => onManualUrlsTextChange(e.target.value)}
            placeholder={
              'Paste one product URL per line (works even without a search API key):\nhttps://www.aliexpress.us/item/3256812101577738.html'
            }
          />
        )}
      </form>

      {spec && (
        <div
          className="spec-bar"
          style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}
        >
          <div className="spec-group">
            <span className="spec-label">Must match</span>
            {spec.mustMatch.map((term) => (
              <span key={term} className="chip chip-must">
                {term}
                <button
                  type="button"
                  className="chip-remove"
                  onClick={() => removeMust(term)}
                  title={`Remove ${term}`}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="chip-input"
              placeholder="+ add spec"
              value={newMust}
              onChange={(e) => setNewMust(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addMust();
                }
              }}
            />
          </div>

          <div className="spec-group">
            <span className="spec-label">Exclude</span>
            {spec.excludeTerms.map((term) => (
              <span key={term} className="chip chip-exclude">
                {term}
                <button
                  type="button"
                  className="chip-remove"
                  onClick={() => removeExclude(term)}
                  title={`Remove ${term}`}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="chip-input"
              placeholder="+ exclude term"
              value={newExclude}
              onChange={(e) => setNewExclude(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addExclude();
                }
              }}
            />
          </div>

          <div className="spec-group" style={{ justifyContent: 'space-between' }}>
            <div className="spec-group" style={{ flex: 1 }}>
              <span className="spec-label">Notes</span>
              <input
                style={{ flex: 1, minWidth: 220, padding: '5px 10px', fontSize: 12 }}
                value={spec.notes}
                onChange={(e) => onUpdateSpec({ ...spec, notes: e.target.value })}
                placeholder="Extra verification instructions..."
              />
            </div>

            <button
              type="button"
              className="btn btn-sm"
              onClick={onRefilter}
              disabled={isRunning || isRefiltering}
              title="Re-evaluate cached pages with updated chips without re-scraping"
            >
              {isRefiltering ? <RefreshCw size={13} /> : <SlidersHorizontal size={13} />}
              {isRefiltering ? 'Re-filtering...' : 'Re-filter Cached Results'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
