import React, { useEffect, useRef, useState } from 'react';
import { Settings, ShieldCheck } from 'lucide-react';
import type {
  PublicAppSettings,
  QuerySpec,
  SearchHistoryItem,
  SearchRun,
  VerifiedResult,
  VisibleBrowserSessionInfo,
} from '../../shared/types.js';
import {
  captureVisibleBrowser,
  clearUrlCache,
  closeVisibleBrowser,
  createSearchRun,
  deleteSearchRun,
  fetchSearchHistory,
  fetchSearchRun,
  fetchSettings,
  openVisibleBrowser,
  refilterRun,
  refreshResult,
  saveSettings,
  subscribeToRunStream,
} from './api.js';
import { HistorySidebar } from './components/HistorySidebar.js';
import { ResultsTable } from './components/ResultsTable.js';
import { SearchBar } from './components/SearchBar.js';
import { SettingsModal } from './components/SettingsModal.js';

export function App() {
  const [settings, setSettings] = useState<PublicAppSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [activeRun, setActiveRun] = useState<SearchRun | null>(null);
  const [editableSpec, setEditableSpec] = useState<QuerySpec | null>(null);

  const [query, setQuery] = useState('');
  const [manualUrlsText, setManualUrlsText] = useState('');
  const [forceRefresh, setForceRefresh] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [isRefiltering, setIsRefiltering] = useState(false);
  const [checkingLabel, setCheckingLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [browserSession, setBrowserSession] = useState<VisibleBrowserSessionInfo | null>(null);
  const [browserBusy, setBrowserBusy] = useState(false);

  const unsubRef = useRef<(() => void) | null>(null);

  const loadInitial = async () => {
    try {
      const [s, hist] = await Promise.all([fetchSettings(), fetchSearchHistory()]);
      setSettings(s);
      setHistory(hist);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  useEffect(() => {
    void loadInitial();
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const refreshHistory = async () => {
    const hist = await fetchSearchHistory().catch(() => []);
    setHistory(hist);
  };

  const handleSelectHistory = async (id: string) => {
    unsubRef.current?.();
    setErrorMsg(null);
    setIsRunning(false);
    try {
      const run = await fetchSearchRun(id);
      setActiveRun(run);
      setEditableSpec(run.spec);
      setQuery(run.query);
      setManualUrlsText(run.manualUrls.join('\n'));
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDeleteHistory = async (id: string) => {
    await deleteSearchRun(id);
    if (activeRun?.id === id) {
      setActiveRun(null);
      setEditableSpec(null);
    }
    await refreshHistory();
  };

  const handleSearch = async () => {
    unsubRef.current?.();
    setErrorMsg(null);
    setIsRunning(true);
    setCheckingLabel('Parsing product specifications...');

    const manualUrls = manualUrlsText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    try {
      const run = await createSearchRun({
        query,
        manualUrls,
        forceRefresh,
      });
      setActiveRun(run);
      setEditableSpec(run.spec);

      unsubRef.current = subscribeToRunStream(
        run.id,
        (event) => {
          if (event.type === 'spec_parsed') {
            setEditableSpec(event.spec);
            setActiveRun((prev) => (prev ? { ...prev, spec: event.spec } : prev));
            setCheckingLabel('Discovering candidate product pages...');
          } else if (event.type === 'candidates_found') {
            setActiveRun((prev) =>
              prev ? { ...prev, totalCandidates: event.totalCandidates } : prev
            );
            setCheckingLabel(`Found ${event.totalCandidates} candidate pages — verifying variants...`);
          } else if (event.type === 'candidate_checking') {
            setCheckingLabel(
              `Checking ${event.store} (${event.index + 1}/${event.total})...`
            );
          } else if (event.type === 'result_ready') {
            setActiveRun((prev) => {
              if (!prev) return prev;
              const exists = prev.results.some((r) => r.id === event.result.id);
              const nextResults = exists
                ? prev.results.map((r) => (r.id === event.result.id ? event.result : r))
                : [...prev.results, event.result];
              return {
                ...prev,
                processedCandidates: event.processedCandidates,
                totalCandidates: event.totalCandidates,
                results: nextResults,
              };
            });
          } else if (event.type === 'run_completed') {
            setActiveRun(event.run);
            setEditableSpec(event.run.spec);
            setIsRunning(false);
            setCheckingLabel('');
            void refreshHistory();
          } else if (event.type === 'run_error') {
            setErrorMsg(event.error);
            setIsRunning(false);
            setCheckingLabel('');
            void refreshHistory();
          }
        },
        () => {
          setIsRunning(false);
          setCheckingLabel('');
        }
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
      setIsRunning(false);
      setCheckingLabel('');
    }
  };

  const handleRefilter = async () => {
    if (!activeRun || !editableSpec) return;
    setIsRefiltering(true);
    setErrorMsg(null);
    try {
      const updated = await refilterRun(activeRun.id, editableSpec);
      setActiveRun(updated);
      setEditableSpec(updated.spec);
      await refreshHistory();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsRefiltering(false);
    }
  };

  const handleRefreshResult = async (resultId: string) => {
    if (!activeRun) return;
    setRefreshingId(resultId);
    setErrorMsg(null);
    try {
      const updated = await refreshResult(activeRun.id, resultId);
      setActiveRun((prev) =>
        prev
          ? {
              ...prev,
              results: prev.results.map((r) => (r.id === resultId ? updated : r)),
            }
          : prev
      );
      await refreshHistory();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setRefreshingId(null);
    }
  };

  const handleOpenVisibleBrowser = async (result: VerifiedResult) => {
    setBrowserBusy(true);
    setErrorMsg(null);
    try {
      const session = await openVisibleBrowser({
        url: result.url,
        runId: activeRun?.id,
        resultId: result.id,
      });
      setBrowserSession(session);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleCaptureVisibleBrowser = async () => {
    if (!browserSession) return;
    setBrowserBusy(true);
    setErrorMsg(null);
    try {
      const { result } = await captureVisibleBrowser(browserSession.sessionId);
      setActiveRun((prev) =>
        prev
          ? {
              ...prev,
              results: prev.results.map((r) => (r.id === result.id ? result : r)),
            }
          : prev
      );
      setBrowserSession(null);
      await refreshHistory();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleCloseVisibleBrowser = async () => {
    if (!browserSession) return;
    setBrowserBusy(true);
    try {
      await closeVisibleBrowser(browserSession.sessionId);
      setBrowserSession(null);
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleSaveSettings = async (payload: Record<string, unknown>) => {
    const updated = await saveSettings(payload);
    setSettings(updated);
  };

  const hasSearchKey =
    settings &&
    ((settings.searchProvider === 'serper' && settings.hasSerperApiKey) ||
      (settings.searchProvider === 'serpapi' && settings.hasSerpapiApiKey));

  const hasLlmKey =
    settings &&
    ((settings.llmProvider === 'gemini' && settings.hasGeminiApiKey) ||
      (settings.llmProvider === 'openai-compatible' &&
        (settings.hasOpenaiApiKey ||
          settings.openaiBaseUrl.includes('localhost') ||
          settings.openaiBaseUrl.includes('127.0.0.1'))));

  const pct =
    activeRun && activeRun.totalCandidates > 0
      ? Math.round((activeRun.processedCandidates / activeRun.totalCandidates) * 100)
      : 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <ShieldCheck size={22} color="#22c55e" />
          <div>
            <div>CheapCheck</div>
            <div className="brand-sub">Variant-Verified Price Finder</div>
          </div>
        </div>

        <div className="topbar-actions">
          {settings && (
            <>
              <span className={`badge ${hasSearchKey ? 'badge-green' : 'badge-amber'}`}>
                Search: {settings.searchProvider} {hasSearchKey ? 'ready' : '(URL-paste only)'}
              </span>
              <span className={`badge ${hasLlmKey ? 'badge-green' : 'badge-neutral'}`}>
                LLM: {hasLlmKey ? settings.llmProvider : 'heuristic mode'}
              </span>
            </>
          )}
          <button type="button" className="btn btn-sm" onClick={() => setShowSettings(true)}>
            <Settings size={14} />
            Settings
          </button>
        </div>
      </header>

      <div className="main-layout">
        <HistorySidebar
          items={history}
          activeRunId={activeRun?.id ?? null}
          onSelect={(id) => void handleSelectHistory(id)}
          onDelete={(id) => void handleDeleteHistory(id)}
        />

        <main className="content">
          {errorMsg && <div className="alert-error">{errorMsg}</div>}

          <SearchBar
            query={query}
            onQueryChange={setQuery}
            manualUrlsText={manualUrlsText}
            onManualUrlsTextChange={setManualUrlsText}
            forceRefresh={forceRefresh}
            onForceRefreshChange={setForceRefresh}
            isRunning={isRunning}
            onSearch={() => void handleSearch()}
            spec={editableSpec}
            onUpdateSpec={setEditableSpec}
            onRefilter={() => void handleRefilter()}
            isRefiltering={isRefiltering}
          />

          {isRunning && activeRun && (
            <div className="progress-banner">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <span>{checkingLabel || 'Verifying listings...'}</span>
                <strong>
                  {activeRun.processedCandidates} / {activeRun.totalCandidates || '?'}
                </strong>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(5, pct)}%` }} />
              </div>
            </div>
          )}

          {activeRun ? (
            <ResultsTable
              results={activeRun.results}
              refreshingId={refreshingId}
              onRefreshResult={(id) => void handleRefreshResult(id)}
              activeBrowserSession={browserSession}
              browserBusy={browserBusy}
              onOpenVisibleBrowser={(r) => void handleOpenVisibleBrowser(r)}
              onCaptureVisibleBrowser={() => void handleCaptureVisibleBrowser()}
              onCloseVisibleBrowser={() => void handleCloseVisibleBrowser()}
            />
          ) : (
            <div className="card empty-state">
              <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
                Stop clicking on bait-and-switch product prices
              </div>
              <p style={{ maxWidth: 520, margin: '0 auto 12px' }}>
                Enter the exact item you want (like <strong>MI50 32gb</strong>) — or click{' '}
                <strong>Paste Product URLs</strong> to inspect specific AliExpress, eBay, or store
                links directly. CheapCheck resolves real variant prices, excludes inferior options
                and accessories, and ranks by total landed cost.
              </p>
            </div>
          )}
        </main>
      </div>

      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
          onClearCache={async () => {
            await clearUrlCache();
          }}
        />
      )}
    </div>
  );
}
