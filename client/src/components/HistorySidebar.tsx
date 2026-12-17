import React from 'react';
import { Trash2 } from 'lucide-react';
import type { SearchHistoryItem } from '../../../shared/types.js';

interface HistorySidebarProps {
  items: SearchHistoryItem[];
  activeRunId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

export function HistorySidebar({
  items,
  activeRunId,
  onSelect,
  onDelete,
}: HistorySidebarProps) {
  return (
    <aside className="sidebar">
      <h3 className="sidebar-title">Search History</h3>
      {items.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
          Past searches will appear here for instant reload.
        </div>
      ) : (
        items.map((item) => (
          <div
            key={item.id}
            className={`history-item ${activeRunId === item.id ? 'active' : ''}`}
            onClick={() => onSelect(item.id)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSelect(item.id);
            }}
          >
            <div className="history-item-top">
              <span className="history-query" title={item.query}>
                {item.query}
              </span>
              <button
                type="button"
                className="chip-remove"
                title="Delete search"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(item.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
            <div className="history-meta">
              <span>
                {item.verifiedCount} verified · {item.rejectedCount} bait
              </span>
              <span style={{ color: item.lowestPrice !== null ? 'var(--green)' : 'var(--muted)' }}>
                {item.lowestPrice !== null ? `$${item.lowestPrice.toFixed(2)}` : '—'}
              </span>
            </div>
          </div>
        ))
      )}
    </aside>
  );
}
